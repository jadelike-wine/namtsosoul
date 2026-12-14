> 中文版 · [English](./shopify-migration-checklist.md)

# Shopify 迁移检查清单

把 minshop 店铺迁移到 Shopify 的操作手册。请自上而下逐条执行；每一步都说明了如何判断它已经完成。

配套文档：[shopify-migration.md](shopify-migration.md)（该功能如何工作）和
[shopify-data-mapping.md](shopify-data-mapping.md)（每个字段及其来源）。

---

## 0. 确定迁移的形式

- [ ] **单程迁移还是先试跑？** 店铺可以在不停业的情况下导出：迁移 `0040` 只新增可空列和新表，
      店面端没有任何代码读取它们。尽早导出一次用于演练。
- [ ] **冻结窗口。** 导入期间继续销售，对商品和客户没有影响。但在导出*之后*产生的订单
      只会存在于 minshop 中，而 CLI 完全不迁移订单（见第 5 步），所以无论如何每一笔订单
      都要手工带过去：请记录导出时间戳，或者在这个时间窗内直接关店。
- [ ] **支付通道。** 使用 Shopify Payments 或一个新的 Stripe 账户。旧支付通道的扣款记录
      不会迁移过来。

## 1. 在 minshop 中做预检

Admin → **Shopify Migration**。

- [ ] **评分与等级。** 目标是 `excellent`。`good`（仅含 info 级问题）通常可以继续推进；
      `risky` 表示其中存在你已经阅读并接受的 warning。
- [ ] **零 `error` 级问题。** 这类问题会被 Shopify 直接拒绝或截断：
      - [ ] 重复或非法的 URL handle
      - [ ] 商品标题为空
      - [ ] 非法（负数或非数字）的价格
      - [ ] 变体数超过 2 000 或标签数超过 250 的商品
      - [ ] 重复的 SKU
      - [ ] 非法或重复的客户邮箱
      - [ ] 明细行 + 运费 − 折扣 + 税不等于所存总额的订单，或退款金额超过订单总额的订单
      - [ ] 重定向环路，以及源路径落在 Shopify 保留路径上的重定向
            (`/cart`, `/orders`, `/shop`, `/services`, `/apps`, `/application`,
            `/carts`)
- [ ] **warning 级问题已逐条审阅**（每一条要么是已接受的取舍，要么已经修复）：
      - [ ] 没有图片的商品
      - [ ] 有库存但没有 SKU 的变体 —— **这类变体无法在 Shopify 上做库存管理**，
            因为库存是按 SKU 匹配的
      - [ ] 有变体但没有变体组标签的商品（该选项导入后会得到一个毫无意义的名字）
      - [ ] 超过 512 个字符的图片 alt 文本
      - [ ] 不支持的订单币种代码
      - [ ] 收货地址上非法的 ISO 国家代码
- [ ] **info 级问题已做出决定：**
      - [ ] 没有对应变体的勾选框附加项 —— 丢弃、合并进某个变体选项，或作为 metafield 保留
      - [ ] 可发货但没有重量的商品 —— 承运商运费需要重量
      - [ ] metafields，每一项都需要先在目标店铺创建定义，之后才能写入其值
      - [ ] 没有客户邮箱的订单（访客订单）
- [ ] **图片可访问。** `products.csv` 中写的是图片的绝对 URL：设置了 `IMAGE_BASE_URL` 时
      以它为准，否则使用店铺的规范域名加上 `/images/`。无论哪种方式，Shopify 都必须能够
      抓取到该主机：确认它是公网可访问的（不是 `localhost`，也不在 Cloudflare Access 之后），
      并确认 `CANONICAL_ORIGIN` 指向真实域名，然后重新导出。

## 2. 导出

- [ ] 点击 **Export migration package (ZIP)**。该链接带签名，会在 **15 分钟**后过期 ——
      请立即下载。
- [ ] 解压到一个私密位置。压缩包中包含客户和订单数据。
- [ ] 阅读 `migration-report.json` 和 `manifest.json`，确认其中的计数与 Migration Center
      显示的一致。
- [ ] 查看压缩包里的 `README.md`，了解导入顺序。
- [ ] **如果打算长期归档，请校验压缩包**：
      `shasum -a 256 export.zip` 的结果必须等于 Export history 中的 `zip_sha256`。

> 导出文件超过 **30 天**后，会被 worker 的定时清扫任务从 R2 中删除（审计记录仍保留）。
> 请重新导出，不要依赖旧链接。

## 3. 清点压缩包内容

- [ ] `products.csv` —— 单个文件，61 列，官方表头
- [ ] `customers.csv` —— 20 列，官方表头
- [ ] `inventory.csv` —— 5 列，官方表头
- [ ] `redirects.csv` —— 2 列，官方表头
- [ ] `orders.jsonl` —— 每个订单一行的 JSON
- [ ] `collections.json`、`pages.json`、`metafields.json`、`discounts.json`、
      `reviews.json`、`blogs.json`、`media-manifest.json`
- [ ] 可选：用内置的 mock 演练 CLI 自身的流程。它不需要商店、token 和网络，
      也只能说明 CLI 能跑通 —— 不能说明 Shopify 会接受这些请求：

      ```sh
      node --experimental-strip-types tools/shopify-migrate/index.ts \
        --dir ./migration-package --mock
      ```

## 4. 按以下顺序导入 Shopify

跳过步骤是最常见的失败原因：针对尚不存在的 SKU 的库存行会被接受，然后被静默忽略。

- [ ] **Products** —— admin → Products → Import → `products.csv`。
      先确认预览中的商品数量符合预期，再执行导入。
      导入提示成功后，图片下载仍会继续进行，这是正常现象。
- [ ] **Customers** —— admin → Customers → Import → `customers.csv`。
- [ ] **Inventory** —— admin → Inventory → Import → `inventory.csv`，并选择导出时所指定的
      库存位置。
- [ ] **URL redirects** —— admin → Content → URL redirects → Import →
      `redirects.csv`。这是常规路径；**不要同时再跑 `--phase redirects`**（见下），
      否则每个 URL 都会被创建两次。

## 5. API 迁移（CLI）

```sh
export SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
export SHOPIFY_ADMIN_TOKEN=shpat_…   # 所需权限见下
```

除了商品和客户权限之外，自定义应用的 token 还需要：`write_customers`（营销订阅）、
`read_publications` 和 `write_publications`（把集合发布到线上商店）。

CLI 的请求对照过 Admin API 官方参考文档，但**没有在真实商店上验证过**。
请先在开发商店上做完 5.1 和 5.2，再对正式商店操作。

- [ ] **5.1.** 先跑 `--dry-run`，并读一遍它打印出的每一条请求。试运行一条都不发送，
      也不记录任何进度，所以之后的正式运行会把它列出的内容全部迁移。
- [ ] **5.2.** 依次执行 `--phase collections`（在 products 之后），然后是 `customers`，然后是 `pages`，
      然后是 `metafields`。
      - `customers` 通过 `customerEmailMarketingConsentUpdate` 和
        `customerSmsMarketingConsentUpdate` 记录营销订阅状态 —— Shopify 的客户 CSV 在导入之后
        无法再设置订阅状态，所以这个阶段是**对 CSV 的补充**而不是替代。要在第 4 步之后执行。
      - `collections` 创建每个集合及其商品，并**把它发布到线上商店**；只有读回确认为已发布之后，
        这个集合才算完成。如果该阶段以 “cannot tell which publication is the Online Store” 停下，
        那一行会列出候选：用 `--publication <gid>` 指定线上商店后重跑。
      - `redirects` 是导入 `redirects.csv` 的**替代方案**：它通过 API 创建同样的这些行，
        适用于超过 Shopify 10 万条重定向导入上限的商店。只有在你跳过 CSV 导入时才执行它。
      - `orders` 不会运行：它会打印原因、不创建任何内容，并让运行以非零状态退出。
        历史订单需要根据 `orders.jsonl` 手工重建
        （见 [shopify-migration.zh-CN.md](shopify-migration.zh-CN.md) → “历史订单”）。
- [ ] 观察 checkpoint 文件 `<dir>/.shopify-migration-checkpoint.json` 不断增长；
      每一条落地的请求之后它都会写盘。所以如果某次运行中断 —— 崩溃、连接断开 ——
      重新执行同一个 phase 即可，它会从中断处续跑，而不会重复创建。
- [ ] **看退出码，不要只看日志。** `0` 表示每个阶段都以“没有失败、没有未完成项”结束。
      每条汇总行的格式是 `N total (A applied, F failed, P pending, S skipped)`：
      - `failed` —— Shopify 拒绝了这次写入。原因在 checkpoint 里，记为 `ERROR: …`。
      - `pending` —— 没有发送，所以没有迁移：商品或客户还没导入，或者商店上的商品数
        少于 `products.csv` 的行数。

      修复原因后重跑该阶段：只有这些项目会被再次发送。
- [ ] 把每个阶段再跑一遍：每条汇总行都必须是 `0 applied, 0 failed, 0 pending`，
      并且运行必须以 `0` 退出。
- [ ] **集合是平级创建的。** 请在 Shopify 后台手工设置层级
      （`collections.json` 里带有 `parent_id`）。
- [ ] **之前对这个商店运行过旧版 CLI？** 旧版写的 checkpoint 会被拒绝：那个版本可能把失败的
      写入记为 done。把文件移走，到商店里查看那次运行创建的页面、重定向和集合，然后再运行。

## 6. 在 Shopify 上验证

- [ ] **计数** —— 商品、变体和客户数量与 `manifest.json` 一致。
      订单只有在手工重建之后才需要对得上。
- [ ] **抽查十个商品**：标题、描述格式、价格、对比价（compare-at price）、成本、
      重量、标签、SEO 标题/描述。
- [ ] **图片** —— 每个商品都能显示其图库，首图排在最前；没有加载失败的占位图。
- [ ] **变体** —— 一个多规格商品显示出正确的选项值，以及按变体区分的价格。
- [ ] **库存** —— 某个低库存变体的数量与 minshop 中一致。
- [ ] **Collections** —— 每个分类都存在，且包含它的全部商品（没有只填了一半的），
      并且**在店面上看得到**：只存在于后台的集合说明没有发布。
      层级以第 5 步中手工设置的为准。
- [ ] **客户订阅状态** —— 一个原本已订阅的客户，在 Shopify 后台显示为邮件营销“已订阅”
      （订阅过短信的，短信营销同样如此）。
- [ ] **重定向** —— `redirects.csv` 中某个已下线的 URL 会 301 跳转到正确的页面。
- [ ] **订单** —— 如果已手工重建：打开一笔，状态为已支付，总额与明细行正确，
      退款记录存在，且**没有**发出新的确认邮件。
- [ ] **页面** —— `/pages/<slug>` 的内容能正常渲染，没有原始 HTML 泄漏出来，
      图片从新的 CDN 加载。
- [ ] **Metafields** —— 每个 namespace+key 都存在对应定义，且值已写入。
- [ ] **客户登录能力** —— 测试客户可以重置密码，或能收到登录链接。

## 7. 切换上线

- [ ] 将 DNS / 域名指向 Shopify。
- [ ] 在切换前再跑一次就绪检查，并在切换前一刻**做最后一次导出**，以捕获期间发生的任何
      变化 —— 或者先关店。
- [ ] 在确认所有图片都已复制到 Shopify CDN 之前（参见 `media-manifest.json`），
      保持 R2 存储桶和旧 Worker 在线。Shopify 在导入时下载图片；在下载完成之前，
      `products.csv` 中的 URL 是原始图片的唯一指向。
- [ ] 将导出的 ZIP（及其 SHA-256）保留到记录保存期结束。

## 常见失败

| 现象 | 原因 | 处理办法 |
| --- | --- | --- |
| Shopify 导入提示成功，但库存为零 | 在导入商品之前就导入了库存，或数据行没有 SKU | 在商品存在后重新导入 `inventory.csv`；补上 SKU 后重新导出 |
| 导入后图片显示为失效 | CSV 里的图片主机不可公网访问 —— `CANONICAL_ORIGIN` 指向了错误的主机、该来源被 Access 挡住，或设置了一个并不在根路径提供媒体 key 的 CDN 基址 | 修正该来源（或 `IMAGE_BASE_URL`），重新导出并重新导入 |
| 客户导入跳过部分行 | 邮箱重复或非法 | 按 `customer.duplicate-email` 这条 finding 修复 |
| 重定向导入拒绝了某一行 | 源路径是 Shopify 保留路径，或存在环路 | 就绪检查会把这两种情况都列为 error |
| CLI 报 `customer … not on Shopify yet` | 在导入 `customers.csv` 之前就跑了 customers 阶段 | 先导入客户，再重跑该阶段（它可断点续跑） |
| 运行以非零状态退出，提示 `N phase(s) are NOT complete` | 有项目失败（被 Shopify 拒绝：checkpoint 里记为 `ERROR: <原因>`）或处于 pending（没有发送：商品或客户还没导入，或者商店上的商品数少于 `products.csv` 的行数） | 看该阶段的汇总行确认是哪一种；修复原因 —— 通常是缺 metafield 定义，或某个 CSV 还没导入 —— 然后重跑该阶段：只有这些项目会被再次发送 |
| `collections: cannot tell which publication is the Online Store` | 商店有多个 publication，且没有一个能明确对应线上商店 | 那一行会列出候选：用 `--publication <gid>` 指定线上商店后重跑 `collections`。什么都没有创建 |
| `collection "…": not published: …` | 集合已创建，但 `publishablePublish` 被拒绝 —— 常见原因是 token 缺少 `write_publications` | 给自定义应用加上该权限后重跑 `collections`：已有的集合会被发布，而不会重新创建 |
| 集合在后台存在，店面上却看不到 | 集合创建了但没有发布（新建的集合默认未发布） | 重跑 `collections` —— 它会发布尚未发布的集合 —— 并检查 `write_publications` |
| `This checkpoint file was written by an older version of the migration CLI` | 旧版 CLI 可能把失败的写入记为 done，所以不信任它写的文件 | 把文件移走，到商店里查看那次运行创建的页面、重定向和集合，然后再运行 |
| `collection …: product(s) not on Shopify yet` | 该集合的某个商品还没有导入 | 导入 `products.csv`，再重跑 `collections`；这个集合没有被建成只填了一半的状态 |
| 运行以 `Shopify served Admin API version …` 停止 | 固定的 API 版本已退役，Shopify 回退到了另一个版本 | 更新 CLI：针对新版本重新核对每一条请求后再运行 |
| 运行在阶段中途停止（`could not reach …`、`Shopify API 5xx`、某个 GraphQL 错误） | 某个请求失败而没有得到应答 | 什么都不会丢：重跑同一个 phase，它会从最后一条写入处续跑 |
| 运行以非零状态退出，提示 `1 phase(s) could not run: orders` | 订单阶段不运行（它不创建任何内容） | 属于预期：根据 `orders.jsonl` 手工重建历史订单 |
| 重跑时 CLI 把一切重新创建了一遍 | checkpoint 文件被删除，或运行时用了不同的 `--dir` | 把 checkpoint 与压缩包放在一起保留 |
| 下载链接返回 404 | token 已过期（15 分钟） | 重新导出 —— 审计记录可以证明之前确实导出过 |

## 迁移之后仍然缺失的内容

卡数据与支付通道 token、折扣**码定义**、商品评价、博客文章、客户密码、主题、历史订单，
以及集合的层级关系。每一项的替代方案见
[shopify-migration.md](shopify-migration.md) → "What cannot be fully migrated"。
