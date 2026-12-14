> 中文版 · [English](./shopify-data-mapping.md)

# Shopify 数据映射 —— 逐字段对照

本文逐项说明迁移会写入的每一个列与字段：它们在 minshop 中的来源，以及源值缺失时的处理方式。

目标格式的依据来源（均在 2025-06 实施前抓取 —— 其中 header 字符串是 Shopify 导入器真正会匹配的内容，与帮助文档表格里那些便于人阅读的名称并不相同）：

- products — `help.shopify.com/cdn/shopifycloud/product-knowledge/production/csv/product_template.csv`
- customers — `help.shopify.com/en/manual/customers/import-export-customers`
- redirects — `…/production/csv/sample-redirect-template.csv`
- inventory — `help.shopify.com/en/manual/inventory-and-locations/setup/inventory-csv`
- orders — `shopify.dev/docs/api/admin-graphql` → `orderCreate`
- 客户营销订阅 —— `shopify.dev` → mutation `customerEmailMarketingConsentUpdate` 与 `customerSmsMarketingConsentUpdate`（`customerUpdate` 的页面把订阅状态指向这两个接口）

## 适用于所有 CSV 的格式规则

| Rule | Why |
| --- | --- |
| 带 BOM 的 UTF-8（products、customers、inventory） | Excel 会把没有 BOM 的 UTF-8 CSV 当成 Latin-1 打开，把非 ASCII 名称搞成乱码。redirects 不加 BOM：该文件体积小、纯 ASCII，而且有些工具会逐字节比对它。 |
| CRLF 换行 | RFC 4180 的规定，也是 Shopify 自家模板使用的换行方式。 |
| 金额用**主单位**（major units），不带货币符号（`19.99`） | Shopify 的导入会把它解析成十进制数。若写整数分单位，1999 会被导入成一千九百九十九。零小数货币（JPY）写 `1000`，三小数货币（BHD）写 `1.000` —— 精度取自 `money.ts`，而不是硬编码的 `100`。 |
| 取值在导出时由已存储的分单位换算得出 | 搬迁过程中不做任何舍入。 |
| 公式注入防护 | 以 `=`、`+`、`@` 或 `-` 开头、且紧跟非数字的字段会加前缀 `'`，这样商家写的 `=SUM(...)` 备注就不会在 Excel 里变成活的公式。数值列（价格、数量、URL）不在此列 —— 给价格加引号会被当成文本导入。 |

## products.csv —— 61 列

商品级字段**只出现在该商品的第一行**。变体字段在每一行重复出现。`URL handle` 每行都重复，导入器才据此把行归到同一商品。额外的图片各占一行，且只有 handle。

| Shopify column | minshop source | Notes |
| --- | --- | --- |
| Title | `products.name` | |
| URL handle | `products.slug` | 由就绪检查校验（`[a-z0-9-]+`），且必须唯一。 |
| Description | `products.description` | 纯文本 → HTML：先转义，每个空行分隔的段落包一层 `<p>`，单个换行转 `<br>`。任何 script 都无法存活。 |
| Vendor | `products.vendor` | 为空时回退到店铺名，导入后不会出现供应商空着的情况。 |
| Product category | first `categories[].name` | Shopify 的分类体系要求完整路径；只给叶子类目名也能导入（会成为自定义类型）。 |
| Type | `products.product_type` | |
| Tags | `products.tags` | 逗号分隔，最多 250 个（超出记为 `error` 级 finding）。 |
| Published on online store | `products.active` | `TRUE` / `FALSE`。 |
| Status | `products.active` | `active` / `draft`。 |
| SKU | `product_variants.sku` | 变体没有 SKU 时为空（若该变体有库存，就绪检查会告警）。**没有任何变体**的商品导出为 `prod-<id>` —— 与 `inventory.csv` 使用的合成键相同，这样导入后库存能对上，而不是被丢掉。 |
| Variant Barcodes | `product_variants.barcode` ?? `products.barcode` | Shopify 允许每个变体带多个条码（`ean:…; upc:…`）；minshop 只存主条码。 |
| Option1 name / value | `products.variant_label` / `product_variants.label` | 无变体的商品写 `Default Title`。有变体、但没有分组标签的商品回退成 `Option`，并记为 warning —— 这种情况下写 `Default Title` 会真的创建一个同名的选项。Option 2 和 Option 3 保持为空：minshop 只有一条选项轴。 |
| Option1/2/3 Linked To | — | 空；只有 metafield 或 catalog 关联的选项才用得上。 |
| Price | `variants.price_cents` ?? `products.price_cents` | 主单位。 |
| Compare-at price | `variants.compare_at_cents` ?? `products.compare_at_cents` | NULL ⇒ 空单元格（不显示划线价）。 |
| Cost per item | `variants.cost_cents` ?? `products.cost_cents` | 未知时留空 —— 不要写 `0.00`，那会被当成真实的零毛利。 |
| Charge tax | — | 恒为 `TRUE`；税务配置反正要在目标店铺重做一遍。 |
| Inventory tracker | — | 恒为 `shopify`。 |
| Inventory quantity | `variants.stock` ?? `products.stock` | |
| Continue selling when out of stock | — | 恒为 `DENY`，与 minshop 硬性库存上限保持一致。 |
| Weight value (grams) / Weight unit | `variants.weight_grams` ?? `products.weight_grams` | 克 + `g`。为 NULL 时整个字段省略 —— 缺少重量记为 `info`，绝不以 0 导出。 |
| Requires shipping | `products.requires_shipping` | `TRUE` / `FALSE`；数字商品导出为 `FALSE`。 |
| Fulfillment service | — | 恒为 `manual`。 |
| Product image URL | 第一张图片；之后每多一张图片就多一行 | 绝对地址：配置了 `IMAGE_BASE_URL` 就用它（一个在根路径直接提供 key 的 R2 自定义域名 / CDN），否则用 `<store origin>/images/<key>`。Shopify 会从这个 URL 下载图片，因此它必须能从公网访问。 |
| Image position | `product_images.position + 1` | Shopify 从 1 开始计数。 |
| Image alt text | `product_images.alt` | 最多 512 字符（更长时记 `warning`）。 |
| Variant image URL | — | 空：minshop 里变体到图片的关联已被商品图库位置用尽，所以宁可不提供变体专属图片，也不提供错的。 |
| Gift card | — | 恒为 `FALSE`。 |
| SEO title / description | `products.seo_title` / `seo_description`，截断到 70 / 320 | 是截断而非丢弃，超长的值仍能落进去。 |
| Tax code, unit-price measures, Packed dimensions, Google Shopping columns, Color metafield | — | 空。这些 minshop 一个都不存；就绪报告也不会假装存了。 |

## inventory.csv —— 5 列

| Column | Source | Notes |
| --- | --- | --- |
| SKU | `product_variants.sku` | **必填。** 没有 SKU 的变体会被跳过：Shopify 按 SKU 匹配库存，所以 SKU 为空的行是个看起来成功的静默空操作。这类变体改由就绪检查报告出来。 |
| Location | 导出选项，默认 `Shopify` | |
| Bin name | — | 空；minshop 没有库位跟踪。 |
| On hand (current) | — | 恒为空：目标店铺没有可供校验的历史库存（这是文档记载的全新导入做法）。 |
| On hand (new) | `variants.stock` | 对于没有变体的商品，由一行 `prod-<id>` 承载商品级的库存。 |

## customers.csv —— 20 列

| Column | Source | Notes |
| --- | --- | --- |
| First Name / Last Name | `customers.first_name` / `last_name` | |
| Email | `customers.email` | 必填，且唯一。 |
| Accepts Email Marketing / SMS Marketing | `customers.accepts_email_marketing` / `accepts_sms_marketing` | `yes`/`no` 原样透传；其他取值（包括 NULL）一律留空，Shopify 会把空读作「未同意」—— 隐私上最安全的默认。随后 CLI 的 `customers` 阶段会通过专门的订阅接口，把选择过订阅的客户记录为已订阅，因此订阅状态不取决于导入器如何处理这一列。 |
| Accepts WhatsApp Marketing | — | 空；minshop 不收集该项。 |
| Default Address Company / Address1 / Address2 / City / Province Code / Country Code / Zip / Phone | `customers.*` | 直接映射。 |
| Phone | `customers.phone` | 与地址里的电话同值 —— Shopify 只有一个客户电话，所以两列都写，导入器保留非空的那个。 |
| Total Spent | 该邮箱下已支付订单的 `orders.amount_total_cents - refunded_cents` 之和 | 主单位。仅用于导出：Shopify 导入时会忽略它，但填上能让这份文件成为忠实的备份。 |
| Total Orders | 该邮箱下已支付订单的数量 | 同样仅用于导出，理由同上。 |
| Note / Tags | `customers.note` / `tags` | 经过公式防护（商家可能往这里粘贴任何内容）。 |
| Tax Exempt | — | 空；minshop 没有免税标记。 |

只以订单邮箱形式存在的客户**不在**这个文件里 —— 根本没有可导出的客户记录。报告会说明这类客户有多少（`order.missing-customer` 是逐订单视角）；他们的购买记录仍会随 `orders.jsonl` 一起过去，Shopify 会从订单中把他们创建出来。

## redirects.csv —— 2 列

| Column | Source | Notes |
| --- | --- | --- |
| Redirect from | `url_aliases.old_url` | 只写路径（相对）。Shopify 的重定向按域名生效，文档也明确主域名要用相对来源。 |
| Redirect to | `url_aliases.new_url` | 同店目标写相对路径，跨域名目标写绝对路径。 |

两个 error 级 finding 为导入把关：来源与其目标相同（死循环），以及来源落在 Shopify 的保留前缀下（`/cart`、`/orders`、`/shop`、`/services`、`/apps`、`/application`、`/carts`）—— 这些路径归平台所有，无法重定向。

`url_aliases` 是随店铺运营逐步积累的，来自 products、categories、pages 的 slug 变更，所以隔几年才导出的店铺，依然带着第一年就退役的那些 URL。

## orders.jsonl —— 中间产物，`orderCreate`（CLI 目前不执行）

每行一个 JSON 对象，金额用**分单位**（minor units），源数据与 API 映射说明并排放置。这是每一笔订单的完整记录，但 **CLI 不会创建它们**：订单阶段会拒绝运行，因为它过去构造的负载在它所固定的 Admin API 版本里已不存在（见 [shopify-migration.zh-CN.md](shopify-migration.zh-CN.md) → “历史订单”）。下表是导出设计时所设想的映射，**没有**对照该版本核对过 —— `OrderCreateOrderInput` 有 `currency`、`shippingLines`、`taxLines` 以及带 `priceSet` 的行项目，但没有任何总价字段 —— 因此它只是日后重建该阶段的起点，而不是已验证的方案：

| JSON field | maps to |
| --- | --- |
| `email` | `order.email`（为 null 时按游客订单处理） |
| `currency` | `order.currency`（店铺货币） |
| `amount_total_cents`, `tax_cents`, `discount_cents`, `shipping_cents` | `order.*PriceSet`（发送时按货币精度折算） |
| `items[]` (`name`, `sku`, `quantity`, `price_cents`) | `order.lineItems[]`，`sku` 作为变体的 SKU 键 |
| `refunds[]` | 退款历史，只做记录、不重新发起 —— 不涉及资金流动 |
| `ship_address` | `order.shippingAddress`（子级 JSON 在导出时解析） |
| `fulfillment_status`, tracking fields | `order.fulfillmentStatus` / 履约记录 |
| `api_migration` | 仅作说明：目标为 `shopify-admin-graphql`，mutation 为 `orderCreate`，并注明订单应以已支付状态创建、不带 transaction、也不做履约 |

订单的设想是新建出来的，而不是重放：不会重新扣款、不会变动库存，也不会给客户发邮件。在该阶段重建并在开发商店上验证之前，请根据这个文件手工重建订单。

## collections.json、pages.json、metafields.json、discounts.json、media-manifest.json

| File | Source | Target mutation |
| --- | --- | --- |
| `collections.json` | `categories` + 商品与类目的关联 | 每个集合一次 `collectionCreate`，并把它的商品作为显式选择项一并发送，因此集合和它的成员在一次写入中一起落地。只要有一个商品还不在商店里，就什么都不会创建，下一个运行会整体重试这个集合。随后用 `publishablePublish` 发布到线上商店，并通过 `publishedOnPublication` 读回核实：新建的集合默认未发布，只有读回确认为已发布才算迁移完成。层级关系**不会**被创建：`parent_id` 只是带过去作参考，层级需要手工设置（CSV 同样表达不了父子关系）。 |
| `pages.json` | `pages`（仅已发布） | 每个页面一次 `pageCreate`。`body_markdown` 由店铺前台所用的**同一个** `renderMarkdown()` 渲染 —— `html: false`，所以任何 script 都进不了迁移后的页面 —— 图片 URL 通过 `IMAGE_BASE_URL` 转成绝对地址。 |
| `metafields.json` | `product_metafields`，以及商品页内容（`minshop.short_description`、`minshop.specs`、`minshop.design_story`） | `metafieldsSet`，每次调用一个 metafield。只有**商品**上的 metafield 会被迁移：其他资源（变体、类目、页面、客户）上的 metafield 无法从导出包定位，CLI 会为每一个打印警告，需要手工设置。每个 namespace+key 的定义必须先存在于目标店铺：CLI 不创建定义，针对缺失定义的写入会记为 `ERROR`，并在下一次运行时重试。解析不了的 `value_json` 会以原始字符串带过去，而不是被丢弃。 |
| `discounts.json` | `discount_cents > 0` 的订单 | 没有需要 mutation 的东西：优惠码定义不在 minshop 里。已抵扣金额的历史本身就是记录。 |
| `media-manifest.json` | 商品引用到的图片 | 仅供参考：列出每个 R2 key 及其公开 URL 和尺寸，运维据此确认哪些对象必须保持在线，直到 Shopify 完成复制。 |

## 就绪检查强制执行的限制

| Limit | Value | Source |
| --- | --- | --- |
| 每个商品的变体数 | 2 000 | Shopify |
| 每个商品的选项数 | 3 | Shopify（minshop 只用 1 个） |
| 每个商品的标签数 | 250 | Shopify |
| 图片 alt 文本 | 512 字符 | Shopify |
| SEO 标题 / 描述 | 70 / 320 字符 | SEO 惯例，导出时截断 |
| URL 重定向数 | 100 000（非 Plus），20 000 000（Plus） | Shopify |

这些限制全部集中在 `SHOPIFY_LIMITS`（`src/features/shopify/types.ts`）；检查器直接读取这个对象，而不是把数字再抄一遍。
