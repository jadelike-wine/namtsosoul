> 中文版 · [English](./README.md)

# minshop

[![Verify](https://github.com/ddyy/minshop/actions/workflows/verify.yml/badge.svg)](https://github.com/ddyy/minshop/actions/workflows/verify.yml)
[![npm](https://img.shields.io/npm/v/create-minshop?label=create-minshop)](https://www.npmjs.com/package/create-minshop)
[![npm downloads](https://img.shields.io/npm/dm/create-minshop)](https://www.npmjs.com/package/create-minshop)
[![License: MIT](https://img.shields.io/github/license/ddyy/minshop)](LICENSE)

一个开源的、连 Agent 都能自己完成付款的商店。Agent 读取商品目录，直接支付 Lightning 账单，全程无需人工介入 —— 既可以走纯 JSON，也可以走 MCP；人类买家则照常用 Stripe 结账。商家同样可以通过 MCP 运营这家店。

这是一个小而美的服务端渲染商店，跑在 Cloudflare Workers（D1 + R2）上，自带完整后台、多条支付通道，以及一个可选的 MCP 服务器，起步阶段就能落在免费额度之内。它没有把任何品牌硬编码进去：店铺名称和时区都在引导流程里设置，因此可以干干净净地当模板克隆。

**[在线演示](https://demo.minshop.dev/)**（Agent API 位于 /api/products、/api/checkout）。演示环境使用测试支付，请勿填写真实的个人信息。

![minshop storefront and checkout](docs/media/minshop.gif)

<table>
  <tr>
    <td><a href="docs/media/storefront-desktop.png"><img src="docs/media/storefront-desktop.png" alt="Storefront catalog"></a></td>
    <td><a href="docs/media/cart-payment-rails.png"><img src="docs/media/cart-payment-rails.png" alt="Cart with card, Lightning, and demo payment rails"></a></td>
  </tr>
  <tr>
    <td align="center">店面</td>
    <td align="center">支持三种支付通道的购物车</td>
  </tr>
  <tr>
    <td><a href="docs/media/lightning-invoice.png"><img src="docs/media/lightning-invoice.png" alt="Lightning invoice checkout"></a></td>
    <td><a href="docs/media/admin-dashboard.png"><img src="docs/media/admin-dashboard.png" alt="Admin dashboard"></a></td>
  </tr>
  <tr>
    <td align="center">Lightning 结账</td>
    <td align="center">后台</td>
  </tr>
</table>

它刻意保持轻量、启动成本低。默认部署使用 Cloudflare Workers、D1 和 R2，可以落在各自的免费套餐额度之内；支付服务商和可选服务则按它们自己的价目表收费。

## 用脚手架创建商店

> **需要 Node ≥ 22.12 和 Git。**

```sh
npm create minshop@latest my-store
cd my-store
npm run provision:local -- --seed
npm run dev
```

初始化器会创建一个干净的仓库，并安装店面与 MCP 两套依赖。用 `--no-install` 可以只生成文件而不安装，用 `--ref <branch-or-tag>` 可以从指定版本开始。

## 功能特性

- **店面** — 服务端渲染的商品列表 + 商品详情，客户端 JS 几乎为零
- **购物车** — 基于 HttpOnly cookie，抽屉式交互属渐进增强，并保留禁用 JS 时依然可用的表单兜底
- **搜索** — FTS5 全文检索（bm25 排序、前缀匹配、拼写纠错），零 JS；也可选用 **语义搜索**（Workers AI + Vectorize，见 [搜索](#搜索)）
- **分类** — 支持嵌套（任意深度的树形结构），与商品多对多关联；店面分类页带面包屑和子分类下钻（递归查询全部后代）
- **后台** — 商品、分类、页面、媒体、订单、客户、履约、CSV 导出，以及运行时店铺设置
- **支付** — Stripe Checkout、自托管的比特币 Lightning（phoenixd 或 LNbits）、托管的 OpenNode，或内置的演示通道；在后台配置启用的方式与默认通道（见 [支付](#支付)）
- **运费** — 商家自行管理的区域、**一口价或按重量分段**的费率，以及满额免运费规则，全部在后台编辑、无需重新部署；受支持的结账流程会把收货地址、所选配送服务和运费一并记录到订单上
- **折扣码** — 在后台开启优惠码输入框；折扣码本身在 Stripe Dashboard 中创建和管理，实际使用的折扣会记录到订单上
- **税费** — 通过 Stripe Tax 计算销售税 / VAT（默认关闭 —— **请先在 Dashboard 中启用 Stripe Tax**）；税额按客户地址计算并记录到订单上
- **订单邮件** — 订单确认邮件由一个 `EmailProvider` 接缝隔离实现，提供两个适配器：**Resend**（HTTPS API，Workers 免费套餐即可用）或 **Cloudflare Email**（binding，需付费套餐）；在后台配置，在服务商就绪之前是安全的空操作
- **页面** — 商家自己撰写的 Markdown 页面，位于 `/pages/<slug>`，带分栏编辑器、实时预览和版式预设（见 [页面](#页面)）
- **媒体库** — 所有上传文件都由它统一托管；商品、页面和站点 logo 只记录各自如何使用某个文件（见 [媒体库](#媒体库)）
- **Shopify 迁移** — 对数据打分的就绪度检查、由 Shopify 官方 CSV 加 API 迁移 JSON 组成的导出包，以及一个能把订单、页面、集合和 metafield 回放进新商店的 CLI（见 [Shopify 迁移](#shopify-迁移)）
- **图片** — 上传到 R2，经由应用本身对外提供（不需要公开存储桶）
- **可替换的接缝** — 支付和存储都藏在接口之后（见 [架构](#架构)）

## 工程亮点

下面几处设计值得一读，哪怕你并不打算真的部署一家商店：

- **支付藏在端口之后。** 结账和 webhook 路由依赖的是 `PaymentProvider` 接口，而不是某一家服务商。Stripe、Lightning（phoenixd 或 LNbits）、OpenNode 和演示通道都是适配器，所以新增一条通道只需要一个适配器加上它的 webhook 路由。存储也是同一套思路（`StorageProvider`，R2 是它的适配器）。
- **HTML 优先，JS 只做增强。** 页面在服务端渲染，客户端 JavaScript 几乎为零。购物车、搜索和结账在禁用 JS 时照样能用；购物车抽屉和实时搜索只是叠加在普通表单之上的渐进增强。
- **不依赖搜索服务的搜索。** 全文检索跑在 D1 内部的 SQLite FTS5 上，具备 bm25 排序、前缀匹配和拼写纠错。语义搜索（Workers AI + Vectorize）是一个可选开关，而不是必需依赖。
- **缓存失效跟着「顾客能看到什么」走。** 被缓存的页面带着 `shell`、`catalog` 以及按商品划分的标签。后台写入只清除受影响的标签；库存变化只在跨过「有货 / 少量库存 / 售罄」阈值时才清除对应商品，而不是每次结账预占库存都清。即使是带 cookie 的访客，页面外壳依然共享，因为唯一与个人相关的信息 —— 购物车数量 —— 是从一个很小的私有片段加载的。
- **服务商密钥只写不读。** Stripe、Lightning 和邮件凭据都在后台录入，写入 D1 之前先用 KEK 加密，之后永不再显示。Worker 自身只需要两个 secret。
- **重构由等价性测试把关。** Vitest 测试套件（70 个测试文件）通过 AstroContainer 渲染 `.astro` 组件，并包含契约测试与渲染基线，因此模板抽取必须证明自己没有改变顾客看到的结果。
- **同一家商店同时服务人和 Agent。** 商品目录和结账同时以 HTML、JSON（`/api/products`、`/api/checkout`）以及 MCP 的形式对外暴露 —— 三条路径通往同一套结账逻辑，所以 Agent 可以浏览商品目录并完成 Lightning 账单支付，全程无需人工介入。

## 技术栈

| 组件 | 选型 |
|---|---|
| 框架 | [Astro](https://astro.build)（SSR），通过 `@astrojs/cloudflare` 跑在 Cloudflare Workers 上 |
| 样式 | Tailwind CSS v4（`@tailwindcss/vite`） |
| 数据 | Cloudflare D1（SQLite）—— 商品、订单 |
| 图片 | Cloudflare R2 —— 零出网流量费 |
| 支付 | Stripe Checkout、比特币 Lightning（phoenixd / LNbits）、OpenNode 或演示通道 |

## 快速开始（本地）

> **需要 Node ≥ 22.12** —— 请使用 Node 26，这是 `.nvmrc` 中的项目默认版本。

```sh
npm install

# One shot: build, migrate + seed the local DB, and generate the two local
# secrets (SECRETS_KEK + AUTH_SECRET) into .dev.vars
npm run provision:local -- --seed

npm run dev                        # http://localhost:4321
```

店面在 `/`，后台在 `/admin` —— 首次访问会落在**安装向导**上。没有需要手工填写的服务商密钥：支付 / 邮件 / Turnstile 的密钥都在**后台 → 设置**里粘贴，并加密存储在 D1 中（见 [设置](#设置)）。此外还有更细粒度的脚本（`db:migrate`、`db:seed`）；`npm run preview` 以生产模式运行构建后的 worker（后台鉴权生效）；`npm run destroy:local` 用于重置本地商店。

### 测试

```sh
npm test          # vitest run (unit tests for pure logic)
npm run test:watch
npm run test:d1   # fresh migrations + seed + built Worker against isolated D1
```

覆盖的都是纯函数 —— `slugify`、FTS 搜索输入净化器 + 编辑距离、`parseProductForm`、图片校验、购物车计数、库存预留目标聚合、订单号方案、Access JWT 校验器、分页参数钳制，以及白名单化的 `orderByClause` 排序构造器（可排序表格的 SQL 注入边界）。`npm run test:d1` 在此基础上补上净室 D1 校验，覆盖库存预留的并发 / 释放 / 结算 / 旧数据兼容，然后把生产 Worker 启动在隔离数据库上，跑一遍演示结账，直到已支付订单的结算与确认完成。`npm run verify` 会运行上述两套测试、完整的 Astro 诊断、生产构建，以及 MCP 的类型检查 / 部署 dry run。

### 本地测试支付

把 `sk_test_…` 密钥粘贴到**后台 → 设置 → 支付 → 银行卡（Stripe）**，然后用 [Stripe CLI](https://docs.stripe.com/stripe-cli) 把 Stripe 事件转发到你的开发服务器：

```sh
stripe listen --forward-to localhost:4321/api/webhook
# paste the printed whsec_… into Settings → Payments → Card (Stripe) → webhook signing secret
stripe trigger checkout.session.completed
```

订单会出现在 `/admin` 中（也可以直接查 D1：`npx wrangler d1 execute minshop-db --local --command "SELECT * FROM orders"`）。

## 部署

### 一键部署（Deploy to Cloudflare）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ddyy/minshop)

它会 fork 仓库、创建 D1 以及两个独立的 R2 存储桶（公开图片用 `minshop-images`，私有交付文件用 `minshop-files`）、执行迁移，并按免费套餐的默认配置完成部署。文件桶必须保持私有：永远不要开启 r2.dev 或给它绑定自定义域名。之后到 `/admin/setup` 完成引导（见下文）。Cloudflare Images、语义搜索和 Cloudflare Email 都是可选项，它们的 binding 在 `wrangler.jsonc` 中被注释掉了。

**部署表单会显示的字段：**

- **`SECRETS_KEK`、`AUTH_SECRET`**（脱敏显示，必填）—— 你唯一需要自己提供的两个值。给*每个*字段都粘贴一个新生成的随机值（两者必须不同）：执行两次 `openssl rand -base64 32`。部署按钮无法代你生成，而脱敏字段的提示又是隐藏的，因此在它们上方放了一个名为 **`USE_A_LONG_RANDOM_STRING_FOR_SECRETS_KEK_AND_AUTH_SECRET`** 的标签字段来承载这段说明；该字段的值并不使用。
- **Location hint（区域提示）** —— Cloudflare 自带的字段，决定 D1 数据库放在哪里；选择离你的顾客最近的区域。
- **没有店铺名称 / 时区 / 搜索相关字段** —— 这些属于运行时设置，在安装向导和**后台 → 设置**中配置（存储在 D1），而不是在部署时填写。在此之前默认值是 `My Shop` / `UTC` / 关键词（FTS）搜索。

### CLI（一次性）

**一条命令** —— 创建一套全新的、完全独立的实例（各自的 D1、R2、Vectorize 索引和 Worker），并设置两个 Worker secret：

```sh
npm create minshop@latest my-store
cd my-store
npx wrangler login
npm run provision:cf my-store      # scripts/provision-cf.sh <slug>
```

或者**手动**来做：

```sh
npx wrangler login

# Provision real resources. The committed wrangler.jsonc declares D1/R2 by NAME
# with no ids (so a one-click / Workers Builds deploy auto-provisions them); for a
# manual deploy, add the printed database_id to the "DB" entry — or let
# `wrangler deploy` create it.
npx wrangler d1 create minshop-db
npx wrangler r2 bucket create minshop-images
npx wrangler r2 bucket create minshop-files   # FILES binding; keep private
npm run db:migrate:remote          # applies migrations/ to the production DB

# The only two REQUIRED Worker secrets. The optional cache-purge secret is
# covered under Caching below. Everything else (Stripe, OpenNode, Lightning,
# Resend, Turnstile keys + their config) is entered in Admin → Settings and
# stored encrypted in D1 under SECRETS_KEK.
openssl rand -base64 32 | npx wrangler secret put AUTH_SECRET   # signs sessions
openssl rand -base64 32 | npx wrangler secret put SECRETS_KEK   # encrypts the key vault

npm run deploy                     # migrate, build, deploy, then purge shared cache if enabled
```

然后打开站点 —— 它会把你引导到**安装向导**：设置管理员密码（必须完成；在此之前 `/admin/setup` 是开放的，所以要么立刻设置，要么用 Access 把 `/admin` 挡在前面），再到**设置 → 支付**里粘贴支付密钥。最后把**生产环境的 Stripe webhook** 指向 `https://<your-host>/api/webhook/stripe`（事件：`checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.async_payment_failed`、`checkout.session.expired` 以及 `charge.refunded`；异步成功用于完成延迟到账的支付方式，失败 / 过期会释放被占用的库存，`charge.refunded` 则让在 Stripe Dashboard 里发起的退款 —— 包括部分退款 —— 与你的订单金额保持同步），并把它的 `whsec_…` 签名密钥粘贴到同一张卡片里。用 `npm run destroy:cf <slug>` 销毁实例；用 `npm run reset:remote` 就地重置数据。

## 后台鉴权

`/admin` **和** `/api/admin/*` 都由 [`src/middleware.ts`](src/middleware.ts) 把关。鉴权有两种方式：

- **安装向导密码（内置）。** 全新商店上，**`/admin/setup`** 处的安装向导是可达的，你可以借它创建管理员密码；密码以 PBKDF2 hash 形式存在 D1 里（**不存在 `ADMIN_PASSWORD` 环境变量**）。保存的那一刻鉴权就生效：`/admin` 和 `/api/admin` 都要求在 **`/admin/login`** 登录（表单会下发一个 HMAC 签名、HttpOnly 的 session cookie；`/api/admin` 返回 401 而不是重定向），保存后你立即处于登录态。**首次运行是开放的** —— 在密码存在之前，`/admin/setup` 可被公网访问，所以在公开部署时请尽快设置（或者按下文用 Access 把 `/admin` 挡在前面）。
  - 登录表单上的**可选 Turnstile**：在**后台 → 设置 → 机器人防护**中启用（开关 + sitekey，secret 存入加密保险库），即可在校验密码之前加上 Cloudflare 的机器人挑战。同一个开关也用于客户账户登录。Cloudflare 官方文档里「永远通过」的测试密钥可用于本地试验。
- **Cloudflare Access（生产环境推荐）。** 边缘层 SSO / MFA，不需要应用密码，而且连首次运行的安装也一并保护。在 Zero Trust 控制台里新增一个**自托管应用**，同时覆盖 **两条**路径 `your-host/admin` *和* `your-host/api/admin`（API 是独立路径 —— 只保护 `/admin` 会把写接口暴露在外），再添加一个身份提供商（One-time PIN 就够了），并为你的邮箱配置 Allow 策略。在 `wrangler.jsonc` 的 vars 中同时设置 `CF_ACCESS_TEAM_DOMAIN` 和 `CF_ACCESS_AUD`；这两个变量是 **Access 模式的必需项**，中间件要靠它们逐个校验 JWT 签名（零依赖，基于 Web Crypto —— 见 [`src/features/auth/access.ts`](src/features/auth/access.ts)）。只要设置了其中任一变量，请求就会默认拒绝，除非两个都设好且携带了有效的断言 —— 包括不带任何请求头的 `*.workers.dev` 直连请求。（Access *或* 向导密码，二者择一；如果已设置密码，则密码登录优先。）

**忘了管理员密码？** hash 就在你的 D1 数据库里，所以店主总能把它重置掉 —— 清空后商店会回到开放的安装向导：

```bash
npm run admin:reset:remote   # deployed store  (or: npm run admin:reset for local)
```

然后刷新 `/admin/setup`，设置一个新密码。（效果等同于在 Cloudflare dashboard → D1 控制台执行 `DELETE FROM settings WHERE key='admin_password_hash';`。）这需要 Cloudflare 账户权限，所以它不是一个人人可用的重置入口 —— 而如果你启用了 Cloudflare Access，本来也不会被锁在门外。

本地开发（`astro dev`）会绕过鉴权，以免把自己锁在外面。不要把 `/admin` 做成「秘密路径」—— 那是靠隐匿求安全；真正的保护来自鉴权本身。

Worker 还对匿名登录 POST（每商店、每路由、每连接客户端 10 次/分钟）、结账 / 账单 POST（20 次/分钟），以及未命中缓存的公开搜索（60 次/分钟）施加原生边缘限流。搜索输入会先归一化并截断到 200 字符，才会交给 FTS 或 Workers AI；启用了 Workers Caching 的实例会把公开的商品目录 / 搜索响应缓存最长 10 分钟。Webhook 和已鉴权的后台 API 被刻意排除在外 —— 服务商签名和后台鉴权已经能保护这些路径，加限流反而会干扰正常的重试和批量管理操作。这些限流在 provisioning 模板中以 `AUTH_RATE_LIMITER`、`CHECKOUT_RATE_LIMITER` 和 `SEARCH_RATE_LIMITER` binding 的形式声明；已有的手工维护的 Wrangler 配置需要补上同样的 `ratelimits` 块。

## 缓存

Workers Caching 使用自带的 entrypoint + 路径 / 查询字符串作为缓存键，因此跟踪参数会产生独立的缓存条目；请保持站内链接为规范形式，并且在仅仅为了归一化缓存键就引入网关之前，先量化这种碎片化程度。即使访客带着 cookie，页面外壳依然共享。其中唯一与具体客户相关的头信息 —— 购物车数量 —— 由一个极小的私有片段加载；完整的购物车始终留在私有、`no-store` 的路由上，只在打开时才拉取。

缓存由部署期控制，并在通用配置中关闭。它不是一个后台设置，因为缓存查找发生在 Worker 运行之前。只有在实例只有一个公开主机名时才启用它：把实例迁到自定义域名，把 `CANONICAL_ORIGIN` 设为它精确的 HTTPS origin，关闭 `workers.dev` 入口，并在最终渲染出的 `wrangler.jsonc` 中启用 Workers Caching：

```jsonc
{
  "workers_dev": false,
  "vars": {
    "CANONICAL_ORIGIN": "https://shop.example.com"
  },
  "cache": {
    "enabled": true
  }
}
```

`CANONICAL_ORIGIN` 用于固定共享 HTML、商品目录 JSON、sitemap、robots 和 `llms.txt` 中的绝对 URL；店面内部的链接仍然是根相对路径。

### 缓存失效

可缓存的响应会带上 `shell`、`catalog` 以及公开的 `product:prod_…` 标签。后台的低频变更会在写完 D1 之后清除受影响的标签；标签清除失败时退化为清除 entrypoint 缓存。结账时的库存预占与释放，只有在客户可见的库存状态发生变化时才清缓存：商品跨过 `In stock` / `Low stock` / `Sold out` 阈值，或某个变体跨过有货 / 售罄阈值。精确的库存数字只出现在私有的购物车与结账页上。库存相关的清除只针对受影响的 `product:prod_…` 标签，属尽力而为，且绝不退化为清空整个缓存；10 分钟的共享 TTL 上限仍是应对限流或瞬时清除失败的最后防线。

### 跨版本缓存

默认情况下，一次部署从冷的、按版本划分的缓存开始。部署频繁的实例可以在 `cache.enabled` 旁边加上 `"cross_version_cache": true`，但前提是先在 Worker 和它的部署环境里设置相同的 `CACHE_PURGE_SECRET`（支持不提交的 `.dev.vars`）。请使用一个专用的随机值，这样部署权限就不会牵扯到分发或轮换 `AUTH_SECRET`；后者仍作为兼容性兜底。`npm run deploy` 会先校验该 secret 和唯一规范主机名，再部署，然后调用一个短时效、HMAC 鉴权的 Worker 接口来清除共享缓存。它会重试瞬时的清除失败。如果所有尝试都失败，新的 Worker 已经上线了：重新执行一次部署，然后临时把 `cross_version_cache` 设为 `false` 再部署一次，以冷的按版本缓存恢复。

生成一个随机值，在 Wrangler 的安全提示处输入，并把同一个值写进部署机器上不提交的 `.dev.vars`：

```bash
openssl rand -base64 32
npx wrangler secret put CACHE_PURGE_SECRET
```

```dotenv
# .dev.vars — do not commit
CACHE_PURGE_SECRET=<the same random value>
```

然后启用共享缓存：

```jsonc
"cache": {
  "enabled": true,
  "cross_version_cache": true
}
```

### Smart Placement（可选）

[Smart Placement](https://developers.cloudflare.com/workers/configuration/placement/) 可以在 Cloudflare 判定值得多一跳网络时，把 Worker 调度到离 D1 和其他后端更近的位置，从而降低缓存未命中和私有路由的延迟。缓存命中和直接提供的静态资源仍然留在边缘节点。建议按实例逐一开启，并先对比 Workers 的请求耗时分析数据，再决定是否把它设为默认：

```jsonc
"placement": {
  "mode": "smart"
}
```

Cloudflare 可能需要最长 15 分钟、并且需要来自多个地理位置的流量才能完成对 Worker 的分析。`cf-placement` 的取值如 `local-LAX` 表示执行留在了靠近入站请求的位置；`remote-LHR` 表示 Cloudflare 把执行转发到了另一个数据中心。请只把这个响应头当作诊断信息，因为它目前还是 beta 接口。

## 支付

结账和 webhook 都依赖 `PaymentProvider` 端口（`src/features/payments`）。每条通道都在**后台 → 设置 → 支付**里配置 —— 密钥进加密保险库，配置项（默认通道、节点 URL）进 D1 设置；某条通道的密钥一旦设置好，它的结账按钮就会自动出现，而始终可用的 **Demo** 结账不需要任何密钥。Demo 与真实结账一样会预占并扣减库存，但从不向买家收费。「默认通道」选择器决定哪一条通道被优先提供：

| 通道 | 是什么 | 配置方式（均在 设置 → 支付 中） |
|---|---|---|
| `stripe` *（默认）* | 托管的银行卡结账 | 粘贴 secret key + webhook 签名密钥 |
| `lightning` | 通过**自托管**节点接入比特币 Lightning —— minshop 自己生成 BOLT11 账单并渲染自己的 `/pay` 页面（二维码 + `lightning:` 链接），随后确认结算 | 运行 **phoenixd** 或 **LNbits**（见下文）；填入其 URL + 密钥 |
| `opennode` | **托管式** Lightning 结账（托管处理方）—— 与 Stripe 一样走重定向 + webhook | 粘贴 OpenNode API key |

两个端口，互相嵌套：外层的 `PaymentProvider`（stripe / lightning / opennode）和内层的 `LightningBackend`（phoenixd / lnbits），后者由自渲染流程共用。新增一个节点只需要一个适配器文件。

**结算为什么可信。** Lightning webhook 只被当作不可信的*提醒* —— 收到之后 minshop 会**再次向节点轮询**该笔支付（这才是权威来源），所以伪造的 webhook 骗不出销量。`/pay` 页面在加载时也会通过轮询完成结算，因此即使没有公开的 webhook（例如本地开发）也能工作。订单始终是「只记已支付」的：未支付的账单留在 `pending_payments` 表里，绝不会写进 `orders`。

**运费（应用内通道）。** 启用运费后，Lightning、OpenNode 和 Demo 的购物车会走 minshop 自己的 `/checkout` 页面 —— 一个服务端渲染的收货地址 + 配送选项步骤，价格来自后台管理的区域（见 [运费与订单邮件](#运费与订单邮件)）—— 因此账单总额里包含运费，地址和邮箱也像 Stripe 那样落到订单上。Demo 通道会预填一个示例地址（它并不真的发货；这一步存在的意义是验证真实的费率配置）。程序化结账接受同样的地址，形式为 `ship_to` 对象。（Stripe 仍使用它自己的托管地址 / 运费收集，行为不变。）

**限制（Lightning）。** **税费**和促销码仍然属于 Stripe Checkout 的能力，在 Lightning 路径上会被跳过 —— 要在非 Stripe 通道上收税，你得自行计算（例如用 Stripe 的 Tax *Calculation* API）再加进总额。不支持自动退款（Lightning 无法就地反向操作）。账单以 sats 计价，汇率取自结账时拉取的 BTC 现货价格（`payments.lightning.rateUrl`，默认 Coinbase —— 无需密钥）。

### 运行 phoenixd（推荐的自托管后端）

[phoenixd](https://phoenix.acinq.co/server) 是 ACINQ 提供的自托管无界面守护进程 —— 不需要完整比特币节点，不需要手工管理通道（ACINQ 充当 LSP），运行在 mainnet（真实 sats）。

1. 在一台常开的主机（小 VPS / 树莓派）上运行 `phoenixd`。首次启动会把 **seed** 写到 `~/.phoenix/` —— 务必做好备份。
2. 通过 HTTPS 把它的 API（`127.0.0.1:9740`）暴露给 Worker —— 最干净的方式是用 **Cloudflare Tunnel**（`cloudflared`），无需开放端口。
3. 在**设置 → 支付 → Lightning** 中选择 phoenixd 节点，填入它的公网 URL，并粘贴密码 —— 请使用 **`http-password-limited-access`** 对应的值（`~/.phoenix/phoenix.conf`）：只收不付，无法动用资金。
4. 把 phoenixd 的 `webhook-url` 指向 `https://<your-host>/api/webhook/lightning`。

改用 **LNbits**：在同一张卡片里选择 LNbits，填入其 URL 以及钱包的 *Invoice/read key*。**OpenNode**：在它的卡片里粘贴 API key，并把默认通道设为 OpenNode。

## 架构

代码按**特性目录**（垂直切片）组织 —— 每个目录自己拥有数据访问、类型和组件。

```
src/
  config.ts                  build-time defaults and feature toggles
  store.config.ts            per-store build-time overrides
  layouts/Layout.astro
  features/
    auth/       admin, customer sessions, Access, Turnstile
    media/      the shared file library — the only feature that deletes objects
    pages/      Markdown pages: rendering, slugs, layout presets, save/media sync
    products/   catalog data, forms, inventory, image handling
    orders/     order data, reservations, tracking
    payments/   provider port + Stripe, Lightning, OpenNode, demo adapters
    settings/   runtime D1 settings
    storage/    provider port + R2 adapter
  pages/
    index.astro               storefront
    products/index.astro       catalog list (also rendered at /)
    products/[slug].astro
    categories/[slug].astro
    pages/[slug].astro        merchant-authored Markdown pages
    product/[slug].astro      301 → /products/[slug] (retired URL)
    category/[slug].astro     301 → /categories/[slug] (retired URL)
    admin/                    products, categories, pages, media, orders, customers, settings
    images/[...key].ts        serves private R2 objects
    api/                      catalog, checkout, webhooks, admin mutations
```

两处**端口与适配器接缝**把厂商代码推到边缘：

- **`PaymentProvider`** —— 结账与 webhook 路由依赖接口，而不是某一家服务商。新增一条通道意味着实现一个适配器，并把它的设置和 webhook 路由接上。
- **`StorageProvider`** —— 应用以 key 为单位存储和提供图片；R2 是其中一个适配器。

刻意**不做运行时插件系统** —— Workers 在构建期打包，所以组合方式就是 import 加一个工厂。

## 数据库迁移

表结构放在 `migrations/` 目录下，是一批带编号的增量 SQL 文件（D1 会记录哪些已执行，因此部署时只会应用新的文件）。要演进表结构就新增文件 —— 永远不要修改已经执行过的迁移：

```sh
npx wrangler d1 migrations create minshop-db add_product_sku   # writes migrations/0002_…
# edit it (ALTER TABLE / CREATE TABLE — additive, no destructive DROP)
npm run db:migrate            # local
npm run db:migrate:remote     # production
```

`seed.sql` 是仅用于开发的示例数据（可重复执行），与表结构分开存放。

## 设置

大多数设置都是**运行时**的 —— 在 **`/admin/settings`** 中修改，存进 D1 的 `settings` 表，立即生效，无需重新部署。密钥同样存在这张表里，**以 AES-256-GCM 加密**，加密用的密钥来自 `SECRETS_KEK` 这个 Worker secret（在界面上只写不读，永远不会回显），正是这一点让一个实例可以完全在后台里配置 —— 也就可以被克隆：

- **通用** —— 店铺名称。
- **功能** —— 购物车 / 结账、「立即购买」、折扣、税费、客户账户、运费，以及上传优化。
- **图片** —— 直接交付原图，或使用 Cloudflare 按需变换生成响应式图片。
- **支付** —— 每条通道一张卡片（Stripe / Lightning / OpenNode / Demo）：开关、配置（节点 URL、默认通道）和密钥。
- **邮件** —— 开关、服务商（Resend / Cloudflare）、发件地址、密钥、发送测试按钮。
- **机器人防护** —— Turnstile 开关 + sitekey + secret。
- **搜索** —— 关键词（FTS5）与语义（Workers AI + Vectorize）切换 + 重建索引。

少数与**数据结构耦合**的设置仍然留在构建期（改完要 `npm run deploy`）：

| 设置 | 位置 | 作用 |
|---|---|---|
| 货币 | `src/store.config.ts` 中的 `currency` | 全店统一的一种货币 —— 价格以绑定该货币的整数最小单位存储，因此不能在运行时安全切换 |
| 图片宽度 | `src/store.config.ts` 中的 `images.maxWidth` | 在后台启用图片优化时使用的最大宽度 |
| 订单号 | `src/store.config.ts` 中的 `orderNumber.{offset,step,randomStep}` | 由内部 id 派生的、面向顾客的友好编号（例如 `#1000`）。`step` 用于拉开间距；`randomStep` 加入抖动以模糊真实单量（保持 `step > randomStep`）。URL 与安全性使用的是随机的 `public_id`，不是这个编号 |
| 站点图标 | 替换 `public/favicon.svg` 并重新生成 `public/favicon.ico` | 浏览器标签页图标，并为老旧客户端保留回退 |

改完值后执行 `npm run deploy`。货币使用 `Intl.NumberFormat`，因此 `usd → $`、`eur → €`、`gbp → £`、`jpy → ¥`（小数位数按币种处理）。

### 可选的上传优化

默认部署把原始上传文件存进 R2，并经 Worker 对外提供。Astro 使用它的 `passthrough` 图片服务，因此部署 minshop **不会**自动创建 `IMAGES` binding。

要优化新上传的图片：

1. 取消 `wrangler.jsonc` 中 `"images": { "binding": "IMAGES" }` 的注释（或把同样的 binding 加到已创建实例的配置里）。
2. 执行 `npm run deploy`。
3. 在 后台 → 设置 中启用**上传时优化图片**。可选地在 `src/store.config.ts` 中覆盖 `images.maxWidth`。

[Cloudflare Images 变换](https://developers.cloudflare.com/images/pricing/)在免费和付费套餐中都可用。免费套餐目前每月包含 5,000 次独一无二的变换；当 binding 缺失或变换失败时，minshop 会改为存储原始上传文件。这个「上传时优化」选项不会回溯处理已存在的 R2 对象。

### 绕开 Worker 提供图片（R2 自定义域名）

默认情况下所有上传文件 —— 商品图、页面图和站点 logo —— 都经 Worker 的 `/images/<key>` 路由提供。这是零配置的，但每次图片请求仍然会调用 Worker（`caches.default` 边缘缓存省掉的是对 R2 的读取，而不是这次调用）。流量较大时，可以直接从 R2 提供图片，让它们完全绕过 Worker —— Cloudflare 会对它们做 CDN 缓存，你的 Worker 请求量就只剩页面 + API 流量。

1. 给存储桶绑定一个[公开的自定义域名](https://developers.cloudflare.com/r2/buckets/public-buckets/)：Cloudflare dashboard → **R2 → 你的存储桶 → Settings → Public access → Connect a custom domain**（例如 `images.example.com`，需位于你账户下的某个 zone）。把 **Minimum TLS** 设为 1.2。这会让你存储桶里的对象可以通过该域名**公开读取** —— 对商品图来说没问题，但不要把它指向存放私有内容的存储桶。
2. 把该变量加到 `wrangler.jsonc`（使用绝对地址，结尾不带斜杠）并重新部署：
   ```jsonc
   "vars": { "IMAGE_BASE_URL": "https://images.example.com" }
   ```

之后所有图片 URL —— 店面、商品图库、`/api/products`、订单邮件、Stripe 订单行项目、页面正文，以及页头 logo —— 都会指向该域名。页面正文里存的仍是根相对的 `/images/<key>` 形式，origin 在渲染时拼接，因此修改 `IMAGE_BASE_URL` 永远不需要重写内容。若未设置，图片继续走 Worker 路由提供（其它一切不变）。

**缓存：** 上传时会写入 1 年期的 `immutable` `Cache-Control`（每个文件的 key 都是唯一的），因此 R2 域名会按这个 TTL 提供它们。在此改动之前上传的对象 —— 或用 `wrangler r2 object put` 上传时没带 `--cache-control` 的对象 —— 会沿用 R2 较短的默认 TTL，直到重新上传（例如 `--cache-control 'public, max-age=31536000, immutable'`）或被某个 [Cache Rule](https://developers.cloudflare.com/cache/how-to/cache-rules/) 覆盖。

### 按需生成的响应式图片

配置好 R2 自定义域名之后，店面可以通过 Cloudflare Image Transformations 提供 128/384/768/1024 这套响应式宽度阶梯。浏览器会根据它的 `Accept` 头拿到 AVIF、WebP 或标准格式；订单邮件则使用一个固定的 96px JPEG 缩略图 URL。原图仍留在 R2 中，并在变换失败时作为兜底。

1. 在 Cloudflare dashboard 打开 **Images → Transformations**，选择店面所在的 zone，并启用变换。
2. 在 **Sources** 下，把 `IMAGE_BASE_URL` 配置的 R2 图片主机名（例如 `images.example.com`）加入允许列表。请保持来源受限，不要放开任意 origin。
3. 在 **后台 → 设置 → 图片** 中选择 **Cloudflare on-demand**。

URL 接口本身不需要 `IMAGES` Worker binding，那个 binding 只用于独立的**上传时优化图片**功能。已有的商品图无需回填即可立即生效，包括旧的以 slug 命名的对象。新的上传和替换总会获得唯一的对象 key，因此同一个图片 URL 永远不会返回不同的字节，也就不需要任何缓存失效参数。

每一个「源 + 参数」组合都是一次独立的变换。应用只会输出它那套固定的宽度阶梯并使用 `onerror=redirect`，但 `/cdn-cgi/image/` 的参数本身仍是公开的。在开启付费用量之前请先看 [Cloudflare Images 定价](https://developers.cloudflare.com/images/pricing/)；对高流量的付费部署来说，只允许预设参数集的 Worker 路由或 WAF 规则都是合理的加固手段。

### 运费与订单邮件

- **运费** —— 在 **后台 → 运费** 中管理（区域、费率、满额免运费阈值、包装重量）。每个区域有 `countries`（ISO alpha-2，或「其他国家 / 地区」，自上而下匹配）、一条或多条费率，以及一个可选的免运费阈值。费率可以按**一口价**、**按订单重量**（有序区间：包裹总重只会命中一个区间，区间之间不累加），或**到店自提**（免费或收取固定费用；永远不会因重量而被排除 —— 商品由顾客自己带走）来定价。`src/store.config.ts` 为新商店提供默认值，一旦在后台保存过运费配置就会被忽略。

  每个区域最多提供 **五个**选项（包含一个自动生成的「免运费」）—— 这是 Stripe Checkout 的上限，所有通道统一适用，以保证各通道报价完全一致。

- **商品描述** —— 纯文本或 Markdown，用与「页面」相同的净化渲染器（原始 HTML 被转义、危险 URL scheme 被过滤）结合各主题的正文样式渲染。Meta/OpenGraph 描述、JSON-LD、`llms.txt` 和搜索向量都使用剥离后的纯文本；商品目录 API 则返回原始 Markdown 源码。

- **面单（Shippo）** —— 可选：在 **后台 → 设置** 中添加 Shippo API token 后，未履约的已支付配送订单上（自提订单一概没有）会出现一张**购买面单**卡片，并预填订单记录的地址和包裹重量。购买面单会记录运单号、把订单标记为已履约、在订单有邮箱时通知客户（演示订单不发邮件），并把面单 PDF 链接保留在订单上。每张订单只允许购买一次：并发点击不会重复购买，购买进行中会锁定手动履约（反之亦然），已提交的购买也不会在本地被重新打开 —— 结果不明时会把这次尝试挂起，直到你点 **Reconcile with Shippo** 向服务商查询实际发生了什么，要么把查到的面单持久记录（并完成履约），要么在确认未购买时重新开放费率查询。交易会带上订单 id 作为 metadata。目前**仅支持国内面单** —— 国际运输需要报关单，这个流程并不收集。`shippo_test_…` token 可以购买假面单来试跑整个流程。结账时的费率仍来自你配置的区域 —— 承运商只在履约环节介入。

- **包裹重量** —— 在商品表单中设置打包重量（也可按变体覆盖；留空则继承）。重量以克存储，按店铺设定的单位录入，单位在 **后台 → 设置** 的运费卡片里设置 —— 默认为根据店铺时区推导（美国店铺用 lb，其它地区用 g），修改它只会改变显示：存储的克数会换算后重新渲染。数字商品请取消勾选**需要运输**，这样它们会从包裹重量中排除，而不是让结账无法进行。未知重量永远不会被当作零：按重量计费的服务会被暂不提供，如果再也没有别的方式承运这张订单，结账就会被阻止并指名相关商品。
- **数字交付** —— 在商品表单上附加 PDF、ZIP、EPUB、MP3、M4A 或文本文件（最大 25 MB）。结账会对该对象做快照，因此替换或删除商品文件永远不会改变已支付或交易进行中买家的权益。已支付订单页会提供受 token 保护的下载；全额退款的订单则不会。交付物存放在独立的私有 `FILES` 存储桶中，绝不会进入公开的图片桶或媒体库。v1 会保留旧对象；替换文件和删除商品都不会删除它们。
- **邮件** —— 在 **后台 → 设置 → 邮件** 中配置（开关、服务商、发件地址；密钥在加密保险库里）。未配置时是一个安全的空操作 —— 结账照常成功。**发送测试邮件**按钮可以验证真实投递。两个服务商：
  - **Resend**（默认，**Workers 免费套餐即可用** —— 一次普通的 HTTPS 调用）：在 [resend.com](https://resend.com) 获取免费密钥，粘贴到 设置 → 邮件，并设置发件地址（Resend 已验证的域名，或 `onboarding@resend.dev` 以便向你自己的邮箱做测试）。
  - **Cloudflare（Workers 付费套餐）**：先接入一个发件域名，取消 `wrangler.jsonc` 中 `send_email` binding 的注释，重新部署，然后在 设置 → 邮件 中选择 Cloudflare 并填写该域名下的发件地址。该区块会提示 binding 是否已经接好。

## 媒体库

每一次上传都会落到 **后台 → 媒体**，无论它来自哪个界面 —— 商品表单、商品图库、页面编辑器还是 logo 选择器。同一个文件之后可以在任何地方复用，无需重复上传。

媒体库**拥有这些文件**。商品、页面和 logo 只记录文件的*使用方式*：

- 从商品图库中移除图片、删除商品、替换照片或删除页面，都只移除**关联**。文件本身还在。
- **只有 后台 → 媒体 会删除对象**，而且只要有东西仍在引用它，它就会拒绝删除 —— 网格会直接链接到占用该文件的那个商品、页面或设置。
- 这就是文件被从某个商品上移除后依然存在的原因：它可能是 logo，可能在某个页面里，也可能用在另一个商品上。

上传支持 JPEG、PNG、WebP 和 GIF，单个最大 5 MB。**不接受 SVG** —— 上传文件是从商店自己的 origin 提供的，在那里 SVG 会成为脚本执行的入口。

已有的商品图片由迁移 `0026` 纳入媒体库，**没有移动或重命名任何一个 R2 对象**。这些记录早于媒体库存在，因此不带文件类型和大小，网格中显示为*历史图片*；其它方面一切正常。

删除文件是唯一没有撤销的操作。从商品上移除图片会清除受影响的店面缓存；如果那次清除恰好暂时不可用，而你又立刻在媒体库里删掉了文件，那么旧的页面可能仍会引用它，直到 10 分钟的 TTL 上限到期。

## 页面

商家自行撰写的内容 —— 关于我们、配送、退换货、隐私政策 —— 在 **后台 → 页面** 里用 Markdown 编写，并在 `/pages/<slug>` 提供。这个前缀让页面 slug 拥有自己的命名空间，因此页面永远不会和店面路由撞车。

无需任何启用操作：表为空就表示这个功能没被用到，任何地方都不会出现页面链接。

**编辑。** 编辑器有三种视图 —— *Markdown*、*分栏*、*预览* —— 会在页面之间记住上次的选择。分栏把源码和实时预览并排显示，预览走的是**店面所用的同一个服务端渲染器**，所以你看到的就是最终上线的样子，而不是近似效果。在预览里点击任意位置，会选中源码中产生该处文字的那个词；点击图片会选中整段 `![alt](src)`。工具栏可以插入标题、加粗、斜体、链接、列表、引用、代码，以及从媒体库挑选的图片。

**安全。** 页面正文中的原始 HTML 是**被转义而不是被解析**的（`html: false`）。页面无法注入 `<script>`、iframe 或事件处理器 —— 即使后台会话被攻破也做不到 —— 同时 markdown-it 会拒绝 `javascript:` 和 `vbscript:` 形式的链接目标。这是解析器自身的性质，而不是一个还需要人去维护正确的过滤器。

**版式预设。** 每个页面可选 *标准*（窄栏、标题左对齐）、*编辑*（窄栏、标题居中）或 *宽幅*（通栏，适合尺码表和图片网格）。新增一个预设只需在 `src/features/pages/layouts.ts` 里加一条记录 —— 下拉框、校验、店面和预览都从它派生，不需要写任何 CSS。

**草稿与发布。** 页面在发布之前都是草稿。草稿在店面上返回 404。已发布的页面会出现在页脚（最多 50 条，按标题排序）、sitemap 和 `llms.txt` 中。

**缺失的图片。** 你的文字永远能保存。被拦住的是*带着会渲染失败的图片让草稿上线* —— 保存会保留，发布会被拒绝，并给出指明数量的警告。已发布的页面绝不会因为图片缺失被悄悄下线；它保持在线，警告会提示你去修复。

**作为首页。** `/` 默认展示商品列表；**后台 → 设置 → 首页** 可以把它改为某个已发布页面或某个在售商品。商品目录保留自己的 URL `/products`，并且只要 `/` 被占用，页头就会多出一个指向它的 **Shop** 链接 —— 否则商品列表就只能通过搜索或分类到达。所选目标按 id 存储，因此改名不会破坏设置；任何无法解析的目标 —— 未发布、已下架、已删除 —— 都会回退到商品列表，而不是让首页返回 404。内容仍然只有一个规范 URL（`/pages/<slug>` 或 `/products/<slug>`），所以在 `/` 提供它不会产生第二份可被索引的副本。

**缓存。** 启用了 Workers Caching 的实例会把店面 HTML 保留最长 10 分钟。发布或编辑页面会立刻清除受影响的缓存；如果清除被限流或瞬时失败，这个 TTL 就是陈旧内容的上限。草稿和不存在的页面会发送 `no-store`，因此发布对之前访问过该 URL 的人同样立即可见。

## Shopify 迁移

开源商店不该是一扇单向门。**后台 → Shopify 迁移**会按 Shopify 的导入规则给现有数据打分，并导出一个可用于搭建新商店的包。

**就绪度检查**由你的真实数据算出来，而不是一个常量：十四项检查（handle、标题、价格、变体数量与选项组标签、标签数量上限、图片、alt 文本、SKU、客户邮箱、订单金额、国家 / 地区、货币、重定向），分别以 `error` / `warning` / `info` 报告，并各自给出修复建议。任何 `error` 都会让评级不通过，因为这些正是 Shopify 会拒绝或悄悄截断的问题。

**迁移包**沿着 Shopify 自己的接缝切分 —— 它能够导入的格式，以及没有导入路径的数据：

| 官方导入 CSV | 通过 API 迁移的 JSON |
| --- | --- |
| `products.csv`、`customers.csv`、`inventory.csv`、`redirects.csv` —— 列名与列顺序与 Shopify 官方模板一致 | `orders.jsonl`、`collections.json`、`pages.json`、`metafields.json`、`discounts.json`，另有 `media-manifest.json` 作为参考清单 |

每个中间文件都会在自身内容里写明需要哪个 Admin GraphQL mutation 来重建它，因此不会被误当成可以手动导入的文件。

**导出是无损的。** 迁移 `0040` 只新增可空列和新表，店面里没有任何代码读取它们 —— 因此一家商店可以被导出、继续卖货，之后再导一次。归档包本身会落到一个**私有**的 R2 key 上，只能通过后台鉴权之后签发的 15 分钟签名链接访问；审计记录会保留它的 SHA-256，一个定时清理任务会在 30 天后删除这些字节。

**CLI** 会把中间文件回放进去，支持 dry-run、mock、分阶段以及 `--since` 增量等模式，并为每个源 id → Shopify GID 做检查点，这样重跑会接着上次继续而不是产生重复：

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
export SHOPIFY_ADMIN_TOKEN=shpat_…
node --experimental-strip-types tools/shopify-migrate/index.ts \
  --dir ./migration-package --dry-run
```

历史订单会以**已支付、不带交易也不带履约**的方式创建，因此不会有任何东西重新扣卡、重新分配库存或给客户发邮件。完全不会迁移的内容 —— 卡数据、支付处理方 token、折扣码定义、评论、博客文章 —— 都会在文档里如实列出。

完整细节：[docs/shopify-migration.md](docs/shopify-migration.md)（工作原理与无法迁移的内容）、[docs/shopify-data-mapping.md](docs/shopify-data-mapping.md)（逐字段对照）、[docs/shopify-migration-checklist.md](docs/shopify-migration-checklist.md)（操作手册）。

## 主题定制

> **定制店面：** 完整的「店铺自有改动面」见 [CUSTOMIZING.md](CUSTOMIZING.md) —— 你的主题、它的模板与 token、应当保留的控件，以及需要执行的检查。


Minshop 提供可选的**主题** —— 和其它平台一样可选，区别在于这里的主题是构建期选定的编译源码，而不是运行时安装的包。品牌色、强调色、字体和圆角半径都是主题 `tokens.css` 里的**设计 token**（`src/themes/<your-theme>/tokens.css`，一个 Tailwind v4 的 `@theme` 块）—— 换品牌只需改几个值，不用碰组件：

```css
@theme {
  --color-brand: #111827;        /* solid buttons, focus ring */
  --color-brand-hover: #374151;  /* its hover shade */
  --color-accent: #2563eb;       /* text links */
  --font-sans: ...;
}
```

它们会生成全站使用的 `bg-brand`、`border-brand`、`text-accent` 工具类，所以改一个值就能一次性换掉所有按钮和链接的外观。（`src/styles/overrides.css` 是更靠后的覆盖层，通常在主题 token 之后应用，默认为空。）这里没有运行时模板或主题引擎：组件就是模板，token 就是旋钮。

## 踩坑记录

构建过程中踩出来的（那种一踩就搭进去一下午的坑）：

- **要求 Node ≥ 22.12** —— 请使用 Node 26，这是 `.nvmrc` 中的项目默认版本。
- **通过 `import { env } from 'cloudflare:workers'` 访问 binding** —— `Astro.locals.runtime.env` 在 Astro v6 中已被移除。
- **`wrangler.jsonc` 里不要写 `main` / `assets`** —— Cloudflare 适配器自己会提供 worker 入口，设置 `main` 会破坏干净构建。
- **CSRF 默认开启** —— Astro 会拒绝跨源表单 POST（403）。真实浏览器会自动带上 `Origin` 从而通过；只有脚本发起的请求需要手动设置。
- **webhook 需要用 `constructEventAsync`** —— 同步校验器使用 Node 的 crypto，而 Workers 上没有。
- **本地同时只跑一个开发服务器** —— 两个 `astro dev` 实例会共用同一份 `.wrangler` 本地 D1 状态并互相竞争，表现为时隐时现的 `no such table` 错误。用一个服务器，或者为它们指定不同的 persist 目录。
- **`wrangler d1 export` 遇到 FTS5 虚拟表会失败** —— D1 无法导出含虚拟表的数据库。要备份：先 drop `products_fts`，导出，再重建它（重跑迁移 `0003`）。
- **FTS5 的 `MATCH` 对原始输入会抛异常** —— 特殊字符（`-`、`"`、`:`、`*`）会引发 `fts5: syntax error`。查询前先净化成字母数字前缀 token（见 `features/products/search.ts`）。

## 搜索

商品搜索藏在一个 `SearchProvider` 接缝之后（`features/search`）。在 **后台 → 设置 → 搜索** 中选择当前使用的后端（或使用构建期的 `SEARCH_PROVIDER` 兜底）：

- **`fts`** *（默认）* —— SQLite **FTS5** 关键词搜索：零成本、完全本地、精确匹配 + 拼写纠错（「您是不是要找」）。无需任何配置。
- **`vector`** —— 通过 **Workers AI** 向量化 + **Vectorize** 实现的**语义**搜索：按*含义*匹配（「装咖啡喝的东西」→ 马克杯），并驱动相似度推荐。需要 AI + Vectorize binding，因此：

```sh
# 1. Create the index (dimensions must match the model — bge-base = 768)
wrangler vectorize create minshop-products --dimensions=768 --metric=cosine
# 2. Uncomment the "ai" + "vectorize" bindings in wrangler.jsonc
# 3. Select semantic search in Admin → Settings → Search
# 4. Use the Reindex button there to backfill existing products
```

同一批向量也驱动商品页上的**「你可能还喜欢」** —— 基于语义相似度（该商品在 Vectorize 中的最近邻），向量搜索关闭时则退化为按分类关联。启用之后，商品在创建 / 更新时会自动向量化（删除时移除）。如果选择了 `vector` 却缺少 binding，它会**回退到 FTS** 而不是直接崩掉。无论哪种情况 FTS 都始终可用 —— 精确查找 / SKU 查找继续用它。成本：Workers AI 按推理计费（向量化很便宜，且每日有免费额度），Vectorize 超出免费层后按用量计费 —— 也就是说，语义搜索用「严格的零成本」换来了基于含义的匹配能力。

## 客户账户（免密码登录）

可选的客户账户，采用**魔法链接**登录 —— 没有密码，也就没有 hash、重置和泄露的责任。在 **后台 → 设置** 中启用；访客结账不受影响（登录只用于查看订单历史）。开启后需要 `AUTH_SECRET` secret（用于签名登录 token 和 session cookie），并配置好邮件（用于发送链接）。

工作原理：`/account/login` 发出一个一次性、15 分钟有效的链接 → `/account/verify` 设置一个 30 天有效的签名 session cookie → `/account` 列出该客户的订单（按已验证的邮箱查询 —— 订单本来就存了邮箱，所以几乎不需要新增表结构）。它复用了 Web Crypto 的 HMAC token 原语和 `EmailProvider` 接缝；换成 OAuth 就等于替换 `features/auth/customer.ts`。

```sh
# needs: the AUTH_SECRET worker secret (provision scripts set it automatically)
#        + email configured in Admin → Settings → Email
# enable: Admin → Settings → Customer accounts
```

本地开发时，魔法链接还会打印到服务器控制台，因此不依赖邮件投递也能测试。

## MCP 服务器（在助手里购物，或在助手里运营）

`mcp/` 是一个**独立的 Cloudflare Worker**，把商店以 MCP 工具的形式暴露出来，分为**两个层级，由是否携带 token 决定**：

| 层级 | 鉴权 | 能做什么 |
|---|---|---|
| **买家** | 无 | 浏览商品目录并完成购买 |
| **运营者** | `Authorization: Bearer <MCP_TOKEN>` | 买家全部工具，外加订单、营收和写操作 |

**接入。** 两个层级用的是同一个 URL；层级由请求头决定。

```json
{
  "mcpServers": {
    "shop":  { "url": "https://your-mcp-host/mcp" },
    "store": { "url": "https://your-mcp-host/mcp",
               "headers": { "Authorization": "Bearer <MCP_TOKEN>" } }
  }
}
```

线上演示是 `https://demo-mcp.minshop.dev/mcp` —— 买家层级是开放的，因此 MCP 客户端只要知道这个 URL 就能浏览和购买，无需任何额外配置。

**买家工具：** `browse_products`、`get_product_details`、`payment_methods`、`create_checkout`、`check_order_status`。`create_checkout` 会返回 `order_status_url`，在 Lightning 通道上还会返回一份可支付的 BOLT11 账单 —— 因此一个有钱包的 Agent 就能完成购买并轮询下载链接，全程无需人工介入。

**运营者工具**（携带有效 token 时追加）：`list_products`、`get_product`、`list_orders`、`get_order`、`order_stats`、`daily_totals`（读）+ `create_product`、`update_product`、`fulfill_order`（写）。

层级在会话建立时就固定下来，并作为 props 带进 Durable Object，因此会话无法在中途提权。未注册的工具不只是被拒绝 —— 它们根本不会出现在 `tools/list` 中，也无法按名字调用。

**为什么单独一个 Worker**（自带 `mcp/package.json`、自带 `node_modules`）：Astro 适配器占着店面 Worker 的入口，而 Agents SDK 会引入 workerd / miniflare 相关依赖，一旦被提升到根依赖树里就会干扰 Astro 的构建。把它保持为一个同级 Worker 可以把两者隔离开。

**为什么买家工具代理公开的 JSON API** 而不是直接查 D1：结账需要库存预留、服务商适配器和密钥保险库，这些这个 Worker 一样都没有。让所有买家工具都走公开 API，也在结构上为这个层级划定了边界 —— 它只能访问公开 URL，因此即便出错也不会暴露后台数据。把 `STOREFRONT_URL` 设为店面的 origin。

**限流放在这里，而不是下游。** 买家层级不做鉴权，而这个 Worker 是唯一能看到真实调用方的组件 —— 买家工具通过公开 HTTPS 访问店面，并不会转发 `cf-connecting-ip`，于是店面基于 IP 的限流器会把所有 MCP 买家都塌缩进同一个桶：既没有按调用方的限流，一个忙碌的客户端还会让其他所有客户端一起 429。`MCP_RATE_LIMITER` binding（默认 60 秒 30 次请求）以这个 Worker 实际看到的地址作为 key。运营者会话持有密钥，因此不限流。

**发现机制：** 在*店面*一侧把 `MCP_URL` 设为这个接口地址，它就会被写进 `llms.txt` 的公告里，于是找到商店的 Agent 也能找到 MCP 服务器。不设置就什么都不公布 —— 店面无法推导出另一个独立 Worker 的主机名，而且很多实例根本不部署它。

**标识符是带前缀的公开 ID**（服务器版本 2.0.0，相对 1.x 是破坏性变更）：每个工具收发的都是公开 ID，绝不使用数据库行 ID。`get_product` / `update_product` 接收 `prod_…` ID（为方便起见，slug 也可用）；`get_order` / `fulfill_order` 接收 `ord_…` ID（旧的十六进制 / UUID 形式的订单公开 ID 仍被接受）。数字 ID 会以明确的错误被拒绝。返回结果是投影后的 DTO：`id` 是公开 ID（退款保留其原有的 legacy UUID），订单带有面向客户的 `reference`（即 `ord_<token>` 中的 token 部分），`create_product` / `update_product` 返回 `{ id, slug }`。

两个列表工具都接受 `limit` 和 `offset`，并在返回当页数据的同时返回 `total`、`limit` 和 `offset`，这样客户端可以分页遍历庞大的商品目录和订单历史，而不必依赖一个超大响应。

**鉴权：** bearer token 只把关*运营者*层级。设置 `MCP_TOKEN`；运营者客户端发送 `Authorization: Bearer <token>`。无效 token 会得到 401，绝不会被静默降级为买家工具。未设置 `MCP_TOKEN` 时运营者层级不可用（若仍带了请求头则返回 503），而买家层级照常工作 —— 没有 token 的商店依然可以把东西卖给 Agent。（需要按权限范围控制的多用户运营者访问时，升级方案是 Cloudflare 的 Workers OAuth Provider。）

```sh
cd mcp && npm install && cd ..
cp mcp/.dev.vars.example mcp/.dev.vars      # set MCP_TOKEN
npm run mcp:dev                              # local, shares the storefront's local D1
npm run mcp:check                            # dry-run build
# deploy: wrangler secret put MCP_TOKEN --config mcp/wrangler.jsonc ; npm run mcp:deploy
```

生产环境中两个 Worker 绑定同一个 D1（通过 `database_id`），因此 MCP 服务器会自动操作**真实的**商店。把任意 MCP 客户端连到 `https://<your-mcp-host>/mcp`（streamable HTTP），并带上 bearer 请求头。注意：写工具（create / fulfill）会改动线上数据 —— 请像保管密码一样保管 token。

## Agent API（商品目录 + 结账）

一个小巧的、**公开的**、机器可读的 API，让 AI Agent 无需抓取 HTML 或驱动浏览器就能**浏览并购买** —— 如果说 MCP 服务器是「Agent *运营*商店」，那这个 API 就是「Agent *逛*商店」的对应物。干净的 JSON、绝对 URL、开放的 CORS。

| 方法与路径 | 用途 |
|---|---|
| `GET /api/products` | 在售商品目录。`?q=`（走当前启用的**搜索**后端 —— 开启语义搜索时即语义搜索）、`?limit=`（1–100，默认 24）、`?offset=` |
| `GET /api/products/:slug` | 单个商品的 JSON（不存在 / 未上架返回 404） |
| `GET /api/checkout` | 可用的支付方式以及当前的默认方式 |
| `POST /api/checkout` | 程序化结账。请求体 `{ "items": [{ "product_id", "quantity" }] }` → `{ checkout_url, order_status_url, … }` |
| `GET /order/:token/status` | 轮询结账状态（`confirming`、`expired`、`paid` 或 `refunded`），并获取已支付商品的下载 URL |

每个商品都是自描述的 —— `id` 是带前缀的公开 ID（`prod_…`；详情路由上的变体 / 附加项分别带 `var_…` / `xtra_…` ID），价格同时给出主单位与最小单位：

```json
{ "id": "prod_k7m2qx8vn6",
  "slug": "merino-wool-beanie", "name": "Merino Wool Beanie",
  "price": { "amount": 32, "cents": 3200, "currency": "USD" },
  "in_stock": true, "categories": ["Apparel"],
  "image": "https://…/images/products/merino-wool-beanie.webp",
  "url": "https://…/products/merino-wool-beanie" }
```

`POST /api/checkout` 会依据 D1 重新计算价格与库存。条目选择器使用的是商品目录的公开 ID：`product_id`（`prod_…`）是规范形式，`slug` 作为有文档说明的便利写法也被接受；`variant_id`（`var_…`）和 `extra_ids`（`["xtra_…"]`）来自商品详情路由。**数字 ID 会被 400 拒绝**（包括遗留的数字 `extras` 数组）。把 `method` 设为 `GET /api/checkout` 返回的某个值；省略则使用默认方式。Stripe 和 OpenNode 返回 `flow: "redirect"` 以及托管的 `checkout_url`。Lightning 返回 `flow: "invoice"`、`checkout_url` 中的浏览器 / 二维码兜底链接，以及一份可直接支付的 BOLT11 账单：

```json
{
  "method": "lightning",
  "items": [
    { "product_id": "prod_k7m2qx8vn6", "quantity": 1,
      "variant_id": "var_n9fx2km7qc", "extra_ids": ["xtra_q3vr8jm2np"] }
  ],
  "ship_to": {
    "email": "buyer@example.com",
    "name": "Example Buyer",
    "line1": "123 Main Street",
    "line2": null,
    "city": "Portland",
    "state": "OR",
    "postal": "97205",
    "country": "US"
  },
  "shipping_label": "Standard"
}
```

启用运费时，凡是自己收集地址的通道（Lightning、OpenNode、Demo）都必须提供 `ship_to`；`shipping_label` 可选，默认取 `ship_to.country` 对应的第一条费率。对 **Stripe** 则改为传可选的 `ship_country`（ISO alpha-2）—— 会话按该国家 / 地区定价，Stripe 也只在该范围内收集地址；不传则使用配置中第一个被 Stripe 支持的国家 / 地区。运费关闭时请省略这些字段。一次成功的 Lightning 响应包含：

```json
{
  "flow": "invoice",
  "checkout_url": "https://shop.example/pay/…",
  "order_status_url": "https://shop.example/order/…/status",
  "lightning": {
    "invoice": "lnbc…",
    "amount_sat": 12345,
    "payment_hash": "…",
    "expires_at": "2026-07-23T20:30:00.000Z"
  },
  "shipping_cents": 500,
  "total_cents": 3700
}
```

只有在既有的结算校验器确认收款之后，订单才会被记录。轮询 `order_status_url` 时不要带 `Accept` 请求头。已支付的响应会包含稳定的 `itm_…` 条目 ID，以及每个已购交付物的 `download_url`；拉取该 URL 即可保存产物。如果款项已经提交，请一直轮询到 `expired` 之后，因为一次延迟的已验证结算仍可能变成 `paid`；只有在 `410 Gone` 时才停止。如果款项从未提交，`expired` 对调用方就是终态。状态与下载响应都是私有 / `no-store`，并且支持跨源 GET / OPTIONS。浏览器表单结账保持不变；JSON 路径只在 `Content-Type: application/json` 时触发。

### 演示 —— 一个 Agent 在商店里购物

```sh
node scripts/agent-demo.mjs https://<your-host> "warm hat" 40
# Search "warm hat" under 40: 3 in-stock candidate(s)
#   USD 32  Merino Wool Beanie  [merino-wool-beanie]   ← picked (most relevant in budget)
# → prints the full Stripe checkout URL
```

或者直接问任何一个会使用工具的 LLM：

> “使用 `<host>/api/products`，找一顶 40 美元以内的保暖帽子，然后用 `{items:[{product_id,quantity}]}`（商品目录里的 `prod_…` id）调用 `POST /api/checkout`，把结账 URL 给我。”

用 Stripe **测试**卡 `4242 4242 4242 4242` 完成支付（有效期 / CVC / 邮编随便填未来值）—— 生产环境跑的是 Stripe 测试密钥，因此**不会产生任何扣款**；订单随后会出现在 `/admin → Orders`。

> **注意：** 结账 URL 的 `#` 片段携带了会话 token —— 请**完整**复制 / 打印。链接被截断会得到 Stripe 的「出了点问题」。

## 成本

对一家小店来说，默认的 Worker、D1 数据库和 R2 存储桶都可以落在 Cloudflare 的免费套餐额度内。超出额度部分按 Cloudflare 当前的定价计费。支付处理方、邮件服务商、语义搜索以及可选的图片变换可能有各自的免费额度或费用，所以上线之前请先看清楚你要启用的那些服务。
