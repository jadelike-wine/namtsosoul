> 中文版 · [English](./shopify-migration.md)

# 将 minshop 商店迁移到 Shopify

minshop 可以把自身数据交给 Shopify。本文是面向运维人员的指南：导出哪些数据、以什么格式导出、每一部分如何迁移，以及哪些东西在迁移中无法保留。

这个功能之所以存在，是因为对一家开源商店而言，「我们能不能走？」是一个正当的问题。答案是一份你可以在做出承诺之前先检查的包，而不是一句承诺。

## 两类输出

Shopify 接受数据的方式有两种，导出也沿着这条界线拆分，而不是自创一套专属格式：

| 类型 | 文件 | 落地方式 |
| --- | --- | --- |
| **官方导入格式** | `products.csv`、`customers.csv`、`inventory.csv`、`redirects.csv` | 通过 Shopify 后台 → Import 上传。列名与列顺序与 Shopify 官方模板逐字节一致。 |
| **中间格式** | `orders.jsonl`、`collections.json`、`pages.json`、`metafields.json`、`discounts.json`、`reviews.json`、`blogs.json`、`media-manifest.json` | 由 `tools/shopify-migrate` 通过 Admin GraphQL API 重建 —— 订单除外，CLI 目前无法迁移订单（见“历史订单”）。Shopify 没有针对这些数据的 CSV 导入入口，所以在这里放一个 CSV 只会是自欺欺人。 |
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

CLI 只依赖 Node，且**不需要任何依赖包**：它是通过 Node 的类型剥离功能直接运行的 TypeScript，并且只从应用中导入一个模块（`features/shopify/csv.ts`，用于 CSV 解析）。

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
# 自定义应用的 Admin API token。除了商品和客户权限之外，各阶段还需要
# write_customers（营销订阅）以及 read_publications + write_publications（把集合发布到线上商店）。
export SHOPIFY_ADMIN_TOKEN=shpat_…

# 1. 跑一遍 CLI 自身的流程。不需要商店、token 和网络 ——
#    但这不能证明 Shopify 会接受这些请求（见下文“已验证什么，未验证什么”）。
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --mock

# 2. 查看它将要发送的每一条请求。一条都不发送，也不记录任何进度。
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --dry-run

# 3. 正式执行，一次一个阶段。正式运行的第一个请求会检查商店提供的 API 版本；
#    版本不一致就立即停止。只有没有任何失败、也没有任何未完成项时，退出码才是 0。
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --phase metafields
```

| 参数 | 含义 |
| --- | --- |
| `--dir <path>` | 解压后的包目录。检查点文件也写在这里。 |
| `--phase <list>` | 可取 `products, collections, customers, orders, pages, metafields, redirects` 中的任意项。 |
| `--dry-run` | 打印它将要发送的每一条请求。一条都不发送，并且**不记录任何进度** —— 之后的正式运行会把它列出的内容全部迁移。 |
| `--mock` | 使用内置响应作答；不需要商店、不需要 token、不需要网络。任何不属于已审阅文档的请求都会被拒绝。 |
| `--log <path>` | 追加机器可读的 JSONL 日志。凭证永远不会被写入日志。 |
| `--publication <gid>` | 集合要发布到的 publication（销售渠道）。没有歧义时自动识别；见下文“集合”一段。 |
| `--since <iso>` | 接受该参数，但没有任何效果：它只对订单阶段起过滤作用，而订单阶段无法运行。 |
| `--batch <n>` | 接受该参数，但未被使用：没有阶段会对请求分批。 |

**API 版本是固定的。** CLI 发送的每一条请求都对照过 **2026-10** 版本的 Admin GraphQL 官方参考文档（`tools/shopify-migrate/client.ts` 里的 `API_VERSION`）。Shopify 对已退役的版本不会报错：它会用仍然支持的最旧版本作答，并且只在响应头里说明。因此正式运行的第一个请求会读取这个响应头，版本不一致时在写入任何数据之前停止。升级版本意味着修改这个常量，并对照新版文档重新核对 `operations.ts` 里的每一条文档。

**退出码说明迁移是否完成。** 只有当每个请求的阶段都以“没有失败、没有未完成项”结束时，退出码才是 `0`。阶段摘要的格式是 `N total (A applied, F failed, P pending, S skipped)`：

- **applied** —— 本次运行写入的。
- **failed** —— Shopify 拒绝了这次写入。原因在检查点里，记为 `ERROR: <消息>`。
- **pending** —— 没有发送，所以没有迁移：商品或客户还不在商店里、商店上的商品少于 `products.csv` 的行数，或者该项位于 CLI 无法定位的资源上。
- **skipped** —— 已经完成，或者无事可做。

只要有失败或未完成项，运行就以 `1` 退出并点名这些阶段。修复原因后重跑：只有这些项目会被再次发送。

**可续跑性。** 进度会被写入检查点 `<dir>/.shopify-migration-checkpoint.json`，把每个源 id/handle 映射到它在新 Shopify 中的 GID，并且**每一条落地的请求之后都会写盘**。重跑某个阶段会跳过真正落地的部分，所以 4 000 个产品跑到一半时运行中断 —— 崩溃、连接断开、限速重试耗尽 —— 会从最后一条写入处继续，而不是重复创建。它覆盖不了的一种情况是：Shopify 已经提交了某个写入、而文件还没写盘时运行死掉 —— 这一条请求会在重跑时再发一次，Shopify 的应答会被原样记录（Shopify 对重复的创建请求如何应答，这里没有验证过）。请把这个文件排除在版本控制之外；它不是机密，但在另一个商店上毫无意义。

**旧版 CLI 写的检查点会被拒绝。** 旧版 CLI 记录 `done` 时并不读取 `userErrors`，所以它写出的文件里的 `done` 可能对应一次失败的写入。这样的文件无法说明还有哪些没迁移，因此 CLI 会在发出第一个请求之前就停下，而不是信任它。请把文件移出包目录后重跑（保留它：它记录了那次运行创建了什么）。在重跑 pages、redirects、collections 阶段之前，先在商店里查看旧运行已经创建了什么 —— 同一个创建请求发两次可能产生重复。Metafield 和客户订阅状态可以放心重发。

**失败会重试，不会被跳过。** 每个变更请求的 `userErrors` 都会被检查。失败的项目（例如目标商店还没创建对应的 metafield 定义）会记录为 `ERROR: <消息>` —— 绝不会记为完成 —— 运行摘要会把它计入失败数，修复原因后下次运行会重新发送。

**客户的营销订阅走专门的接口。** 该阶段发送的是 `customerEmailMarketingConsentUpdate` 和 `customerSmsMarketingConsentUpdate`。它过去通过 `customerUpdate` 设置订阅状态，而 `customerUpdate` 自己的页面上写着：“To set marketing consent, use the `customerEmailMarketingConsentUpdate` or `customerSmsMarketingConsentUpdate` mutations instead” —— 也就是说，客户看起来已导入，订阅状态却可能从未被记录。只有选择订阅的客户会被处理。Shopify 会把订阅时间记为发送时刻（迁移日期），因为导出包里没有原始的订阅时间。还不在商店里的客户计入未完成。

**集合是整体创建的，然后发布。** “The created collection is unpublished by default”：只是创建出来的集合存在于后台，顾客看不到。所以对每个集合，CLI 会：

1. 先解析每一个商品 handle —— 只要有商品还不在商店里，这个集合就**完全不会创建**，并记录为 `ERROR: product not found: …` 留待下次运行（不会出现“建好了但商品不全”的集合）；
2. 把它和它的全部商品在一次写入中一起创建；
3. 用 `publishablePublish` 把它发布到线上商店；
4. 读回并检查 `publishedOnPublication`。到这一步才记为完成。

如果发布失败，检查点会把这个集合保留为 `CREATED_UNPUBLISHED <gid>` 并计入失败；下次运行会去发布**这个**集合，而不是再创建一个。

Admin API 里没有任何字段能标识“线上商店”，而 `Publication.name` 已被弃用。所以 CLI 只在没有选择余地时才选定 publication：`--publication` 指定的那一个、商店上唯一的那一个，或者唯一一个名为 “Online Store” 的那一个。其他任何情况下它都不会创建任何东西，而是列出它能看到的 publication 并以 `1` 退出 —— 用 `--publication <gid>` 来指定。（它只读取商店的前 50 个 publication；超过这个数的商店需要用 `--publication`。）

嵌套关系（`parent_id`）记录在 `collections.json` 里，但不会被创建。

**已验证什么，未验证什么。** 请求文档及其输入结构对照过 2026-10 的官方参考文档，并由测试固定下来。这属于“文档核对 + 结构检查”：`--mock` 和测试套件能说明 CLI 发送的就是这些文档并能处理其响应，但无法说明真实商店会接受它们。具体来说，这些都没有在真实商店上跑过：商店是否会接受这些请求、客户最终是否真的处于已订阅状态、发布后的集合在店面上是否可见，都没有验证。在操作真实商店之前，请先对一个开发商店运行 `--dry-run`，再运行单个阶段（例如 `metafields`），并检查这三件只有商店本身才能告诉你的事：一个已订阅客户的邮件营销状态、店面上的一个集合、以及一次有项目失败的运行的退出码。

## 导入顺序（Shopify 官方文档给出的顺序）

1. **Products** —— 放在最前，因为其他一切都要引用它。
2. **Customers。**
3. **Inventory** —— 在产品存在之后，因为它按 SKU 匹配。
4. **URL redirects。**
5. **API 阶段** —— collections、客户营销同意、pages、metafields。历史订单目前不由 CLI 迁移（见下文）。

把第 1 步和第 3 步颠倒是最常见的错误：为尚不存在的 SKU 准备的 inventory 行会被导入器接受，然后被静默忽略。

## 历史订单

**CLI 目前不迁移订单。** `orders.jsonl` 保存了每一笔订单的行项目、总额、折扣、税费和退款历史，数据没有任何丢失 —— 但 CLI 的订单阶段会拒绝运行。

原因：它过去构造的订单负载在固定的 API 版本里已不存在。`OrderCreateOrderInput` 没有 `totalShipping`、`totalDiscount`、`currencyCode`（它有 `currency`、`shippingLines`、`taxLines`，行项目价格是 `priceSet`），`OrderCreateOptionsInput` 也没有 `updateInventoryStrategy` 和 `sendShippingConfirmation`。重建这套负载是一次涉及金额的重新设计，应当对照当前文档编写并在开发商店上验证，而不是靠猜。

你会看到什么：该阶段打印原因，不创建任何内容，运行以非零状态退出并提示 “the migration is NOT complete”。其余每个阶段照常运行并写入检查点，所以在订单处理完之前反复运行也是安全的。

对将来做这项工作的人来说，预期的形态没有变：订单被创建为**已支付、无交易记录、无履约**的状态，因此导入不会重复扣款、不会重新分配库存，也不会给客户发送订单确认邮件。导入期间请关闭 Shopify 的员工订单通知。迁移过来的订单只是一份*记录*，不是一笔可支付的订单；原始支付交易不会带过去 —— 也没什么可带的，那笔扣款属于旧的支付服务商。

## 商品页内容（短简介、规格、设计故事）

商品页有四类商家填写的内容，迁移时走两条不同路线：

| 字段 | 落点 | 说明 |
| --- | --- | --- |
| 长描述 | `products.csv` → `Description` 列 | 与之前完全一致：原始描述转义为 HTML。不与其他内容合并，同一段文字不会写两次。 |
| 材质标签 | `products.csv` → `Tags` 列 | 原样导出（逗号分隔）——这本身就是 Shopify 的标签格式。 |
| 短简介 | `metafields.json` → `minshop.short_description` | 纯文本（≤350 字符）。 |
| 规格 Specs | `metafields.json` → `minshop.specs` | 存储的 JSON 数组（`{name, value}` 行）。 |
| 设计故事 | `metafields.json` → `minshop.design_story` | Markdown 源码。 |

这些结构化内容无法无损地塞进官方 CSV（只有一个 Description 列，也没有规格列表列），因此随迁移包的 **metafields.json** 走 —— 和迁移中心已有的中间文件是同一条管线，用 CLI 的 `metafieldsSet` 步骤应用。导入之后仍需人工处理：

1. 在目标商店创建三个 metafield 定义（单行文本 / JSON / 多行文本）。
2. Shopify 默认主题不会自动展示这些 metafield —— 需要加一个主题区块或 metafield 组件，或者手动把内容粘贴进商品描述。

空字段不会导出任何条目（绝不产生空 metafield）；三个字段都没有的商品，导出结果和老商品完全一样。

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
| 历史订单 | CLI 的订单阶段无法在固定的 API 版本上运行（见上文） | `orders.jsonl` 是完整的。手工重建订单，或对照当前文档重建该阶段并在开发商店上验证。 |
| 嵌套集合 | `parent_id` 已导出，但 CLI 创建的集合都是平级的 | 在集合阶段完成后于 Shopify 后台手工设置层级。 |
| 非商品资源上的 metafield | 导出包只能按 handle 定位商品，其他资源只有行 id | CLI 会为每一个打印警告；根据 `metafields.json` 手工设置。 |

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
migrations/0001_init.sql
src/pages/admin/shopify.astro
src/pages/api/admin/shopify/{readiness,export,download,jobs}.ts

tools/shopify-migrate/
  index.ts       入口：参数、读取导出包、运行循环
  operations.ts  发送的全部 GraphQL 文档，以及结构校验        (pure, tested)
  client.ts      固定的 API 版本、版本回退检查、限速
  checkpoint.ts  什么算完成；试运行不记录任何内容；旧版 CLI 的文件会被拒绝   (pure, tested)
  phases.ts      products、customers、pages、redirects；orders 不可用
  collections.ts 集合及其商品一次写入，然后发布并读回核实              (pure, tested)
  metafields.ts  商品内容与已存储的 metafield                   (pure, tested)
  mock.ts        --mock 传输层：只回应已审阅的文档
```

这种拆分是刻意的：所有决定*字节内容*的逻辑都是纯函数并有单元测试；只有 `db.ts` 和 `export.ts` 会触碰运行时。CLI 也按同样的方式拆分 —— `index.ts` 只负责把文件和客户端接到各阶段上，而各阶段本身两者都不触碰 —— 因此每个阶段发送什么、在各种结果下记录什么，都可以直接测试。

用 `npx vitest run src/features/shopify` 跑这套测试 —— 或者用 `npm run verify` 跑完整门禁。
