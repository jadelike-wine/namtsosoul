> 中文版 · [English](./shopify-migration.md)

# 将 minshop 商店迁移到 Shopify

minshop 可以把自身数据交给 Shopify。本文是面向运维人员的指南：导出哪些数据、以什么格式导出、每一部分如何迁移，以及哪些东西在迁移中无法保留。

这个功能之所以存在，是因为对一家开源商店而言，「我们能不能走？」是一个正当的问题。答案是一份你可以在做出承诺之前先检查的包，而不是一句承诺。

## 两类输出

Shopify 接受数据的方式有两种，导出也沿着这条界线拆分，而不是自创一套专属格式：

| 类型 | 文件 | 落地方式 |
| --- | --- | --- |
| **官方导入格式** | `products.csv`、`customers.csv`、`inventory.csv`、`redirects.csv` | 通过 Shopify 后台 → Import 上传。列名与列顺序与 Shopify 官方模板逐字节一致。 |
| **中间格式** | `orders.jsonl`、`collections.json`、`pages.json`、`metafields.json`、`discounts.json`、`reviews.json`、`blogs.json`、`media-manifest.json` | 由 `tools/shopify-migrate` 通过 Admin GraphQL API 重建。Shopify 没有针对这些数据的 CSV 导入入口，所以在这里放一个 CSV 只会是自欺欺人。 |
| **包元数据** | `manifest.json`、`README.md`、`migration-report.json` | 仅供参考。 |

每个中间文件都在自身内容里说明了由哪条 mutation 重建它，以及它不得被手工导入，因此文件一旦离开本仓库，也不会被误当成官方格式。

## 迁移中心

`/admin/shopify`（后台导航 → **Shopify Migration**）就是全部 UI：

- **兼容性评分** —— 0-100，基于实时数据计算，不是写死的常数。它等于通过的单项检查所占的比例，再减去按问题严重程度加权的罚分。
- **每项检查的通过/失败** —— 十四项具名检查（handles、titles、prices、变体数量、变体组标签、标签数量上限、图片、alt text、SKU、客户邮箱、订单金额、国家、币种、重定向）。
- **Findings**，按三种严重级别分组：
  - `error` —— Shopify 会拒绝或静默截断。会阻断迁移，评级变为 **blocked**。
  - `warning` —— 能导入，但某些地方看起来会不对。评级 **risky**。
  - `info` —— 需要人来决定（一个在 Shopify 中没有变体对应物的复选框附加项、一个必须先创建定义的 metafield）。
- **Export migration package（ZIP）** —— 构建全部内容，存到私有的 R2 key，并返回一个带签名的下载链接。
- **导出历史（Export history）** —— 审计轨迹：谁在什么时候导出了什么，以及归档文件是否仍然存在。

位于后台鉴权之后的只读端点：

```sh
GET  /api/admin/shopify/readiness   # the same report as JSON
GET  /api/admin/shopify/jobs        # last 20 exports (id=… for one)
POST /api/admin/shopify/export      # build + store + return the signed URL
GET  /api/admin/shopify/download?token=…
```

## 导出的安全模型

客户与订单的导出数据是商店最敏感的数据，所以归档文件永远不会放在公开 URL 上：

- ZIP 写入**私有** R2 前缀（`shopify-exports/`）。它从不由 `/images/*` 提供，桶上也没有 `r2.dev` 路由。
- 下载需要**经 HMAC 签名的、有效期 15 分钟的 token**（`AUTH_SECRET`）*并且*要通过后台鉴权。泄露的链接会在窗口期过后安静地失效，返回 404 而不是 403，因此探测得不到任何信息。
- 每次导出都会向 `shopify_export_jobs` 写入一行审计记录（操作者、包含的部件、计数、字节大小、SHA-256）。有了 SHA-256，运维可以用 `shasum -a 256` 离线校验下载内容。
- `src/worker.ts` 中的定时清理会删除超过 **30 天**的归档，并把对应记录标记为 `cleaned`。审计记录保留，只有字节被删除。先删除对象再更新记录，意味着中途崩溃会重试，而不会留下孤儿对象。
- 任何文件中都不含客户密码、卡片数据或支付服务商 token —— minshop 根本不存这些东西（magic-link 认证、托管支付页面）。

## 运行 CLI

CLI 只依赖 Node，且**不需要任何依赖包**：它是通过 Node 22 的类型剥离功能直接运行的 TypeScript，并且只从应用中导入一个模块（`features/shopify/csv.ts`，用于 CSV 解析）。

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
export SHOPIFY_ADMIN_TOKEN=shpat_…      # custom app, Admin API access

# 1. Prove the whole pipeline without touching a store.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --mock

# 2. See every mutation it would send.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --dry-run

# 3. Do it, one phase at a time.
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --phase products,collections
```

| 参数 | 含义 |
| --- | --- |
| `--dir <path>` | 解压后的包目录。检查点文件也写在这里。 |
| `--phase <list>` | 可取 `products, collections, customers, orders, pages, metafields, redirects` 中的任意项。 |
| `--since <iso>` | 只处理比该时间更新的记录（用于增量重新迁移）。 |
| `--dry-run` | 打印每一条 mutation，但一条都不发送。 |
| `--mock` | 使用内置的 mock 响应作答；不需要商店、不需要 token、不需要网络。 |
| `--batch <n>` | 每个 API 批次的条目数（默认 50）。 |
| `--log <path>` | 追加机器可读的 JSONL 日志。凭证永远不会被写入日志。 |

**可续跑性。** 进度会被写入检查点 `<dir>/.shopify-migration-checkpoint.json`，把每个源 id/handle 映射到它在新 Shopify 中的 GID。重跑某个阶段会跳过已经落地的部分，所以 4 000 个产品跑到一半时崩溃，会从中断处继续而不是重复创建。请把这个文件排除在版本控制之外；它不是机密，但在另一个商店上毫无意义。

## 导入顺序（Shopify 官方文档给出的顺序）

1. **Products** —— 放在最前，因为其他一切都要引用它。
2. **Customers。**
3. **Inventory** —— 在产品存在之后，因为它按 SKU 匹配。
4. **URL redirects。**
5. **API 阶段** —— orders、collections、pages、metafields。

把第 1 步和第 3 步颠倒是最常见的错误：为尚不存在的 SKU 准备的 inventory 行会被导入器接受，然后被静默忽略。

## 历史订单

订单通过 `orderCreate` 迁移，而不是 CSV。它们被创建为**已支付、无交易记录、无履约**的状态，因此导入不会重复扣款、不会重新分配库存，也不会给客户发送订单确认邮件。请在导入期间关闭 Shopify 的员工订单通知。

后果说直白一点：迁移过来的订单只是一份*记录*，不是一笔可支付的订单。它的行项目、总额、折扣、税费和退款历史都会带过去，但原始支付交易不会 —— 也没什么可带的，那笔扣款属于旧的支付服务商。

## 无法完整迁移的内容

| 数据 | 原因 | 处理办法 |
| --- | --- | --- |
| 支付卡数据、支付服务商 token | minshop 从不存储（使用托管页面） | 接入 Shopify Payments 或一个新的 Stripe 账号。 |
| 折扣**码定义** | 它们存放在 Stripe 后台 / OpenNode 配置里，不在 minshop 中 | 重新创建为 Shopify 折扣码。`discounts.json` 记录了实际发生过的每一次折扣。 |
| 商品评价 | minshop 不存储任何评价 | `reviews.json` 诚实地为空。 |
| 博客文章 | minshop 没有博客子系统 | `blogs.json` 诚实地为空。 |
| 复选框附加项（extras） | Shopify 没有等价的变体 | 标记为 `info`；逐个商品决定：丢弃、折进某个变体选项，或保留为 metafield。 |
| 客户密码 | magic-link / 游客结账 | 客户会收到 Shopify 的密码重置邮件，或一条新的 magic link。 |
| 主题与店面代码 | 会被 Shopify 主题取代 | 用导出的图片和文案重新搭建。 |
| 第三级及更高级别的变体 | minshop 的单一变体组只映射到 Option1 | 就绪检查会把这些 extras 标记出来；多选项商品需要手工定义。 |

## 迁移之后，旧商店依然照常工作

在 minshop 这一侧，迁移同样是增量的：迁移 `0040` 只新增可空列和新表。店面里没有任何代码读取它们，所以一家商店可以一年导出两次，其间照常销售。`url_aliases` 会随时记录 slug 的变更，因此后续导出仍然知道你几个月前已经下线的那些 URL。

## 代码在哪里

```
src/features/shopify/
  types.ts      official headers, limits, status strings
  csv.ts        RFC 4180 codec + formula-injection guard      (pure, tested)
  zip.ts        STORE-method ZIP writer with CRC-32           (pure, tested)
  products.ts   product snapshot → products.csv rows          (pure, tested)
  customers.ts  customer rows → customers.csv                 (pure, tested)
  redirects.ts  url_aliases → redirects.csv, inventory rows   (pure, tested)
  orders.ts     order snapshot → orders.jsonl                 (pure, tested)
  mapping.ts    whole package assembly                        (pure, tested)
  checks.ts     readiness check + score                       (pure, tested)
  db.ts         keyset-paged snapshots from D1                (Workers only)
  export.ts     D1 + R2 + crypto service, expiry sweep        (Workers only)
migrations/0040_shopify_compat.sql
src/pages/admin/shopify.astro
src/pages/api/admin/shopify/{readiness,export,download,jobs}.ts
tools/shopify-migrate/index.ts
```

这种拆分是刻意的：所有决定*字节内容*的逻辑都是纯函数并有单元测试；只有 `db.ts` 和 `export.ts` 会触碰运行时。

用 `npx vitest run src/features/shopify` 跑这套测试 —— 或者用 `npm run verify` 跑完整门禁。
