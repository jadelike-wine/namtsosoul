# Product FAQ Library

## 本次修改文件

新增：

```text
migrations/0007_product_faqs.sql
scripts/product-faq-seed.mjs
scripts/seed-product-faqs.mjs
src/features/product-faq/model.ts
src/features/product-faq/model.test.ts
src/features/product-faq/db.ts
src/features/product-faq/Faqs.astro
src/features/product-faq/Assignments.astro
src/features/admin/RemoteAssociations.astro
src/features/admin/remoteSearch.ts
src/pages/admin/product-faqs.astro
src/pages/api/admin/faqs.ts
src/pages/api/admin/faq-products.ts
src/pages/api/admin/faq-assignments.ts
test/integration/product-faqs.mjs
docs/product-faqs.md
```

修改：

```text
src/layouts/AdminLayout.astro
src/pages/admin/products/[id]/edit.astro
src/pages/products/[slug].astro
src/design/ProductDetail.astro
src/features/media/db.ts
src/features/media/usage.ts
test/integration/media.mjs
scripts/verify.mjs
```

工作区同时出现的 Footer、Analytics、Layout 与对应测试改动不属于本 FAQ 功能，予以保留。

管理入口：`/admin/product-faqs`（Admin → Product FAQs）。复用原有后台鉴权、
中英文语言机制、Markdown 服务端渲染与 catalog 缓存失效；无新增依赖。

## 管理与关联

- 列表支持名称、问题、中英文及分类关键词搜索，分类/状态筛选，每页 20 条；
  展开关联商品数量可查看商品并进入编辑页。点击名称进入编辑、预览及确认删除。
- 编辑页维护英文和中文问题、答案。中文问题与答案完整时使用中文，否则整对回退英文。
  Preview Markdown 使用与前台相同的 `renderMarkdown(html:false)`。
- FAQ 编辑页的远程搜索用于关联商品；新增关联追加到各商品现有列表末尾，保留其他顺序。
- 商品编辑页的 Product FAQs 区域输入关键词，300ms 后请求后台搜索，最多返回 20 条。
  默认排除禁用及已选择项。支持上下键、Enter、Esc、外部点击关闭，加载、空结果、失败重试。
  请求在输入变化和关闭时立即作废，旧请求不能覆盖当前结果。
- 添加、解除及上下移动后点击 **Save FAQs**。这与商品故事区域相同，使用独立表单原子保存；
  顶部 Save changes 仍保存商品本身。创建新商品后可在编辑页配置 FAQ。
- **Create New FAQ** 打开完整表单，名称、问题、答案及分类通过验证才创建；
  成功后自动添加到待保存列表。FAQ 库内容立即创建，商品关联须点击 Save FAQs。
- 禁用保留关联，启用后恢复；解除不删除内容。删除必须确认影响数量，数据库原子检查数量，
  若确认期间数量变化则拒绝删除并要求刷新。

远程交互参考 [Element Plus Remote Search](https://element-plus.org/zh-CN/component/select)，
未引入 Element Plus。`RemoteAssociations.astro` 接受 endpoint、field name、selected items、
ordering 等参数，已用于两个方向，可供后续故事模块复用。

## 数据结构与部署

`migrations/0007_product_faqs.sql` 为增量迁移，不修改已有表、商品或历史迁移。

| 表 | 用途 |
| --- | --- |
| `product_faqs` | 名称、问题/答案 Markdown、中英内容、稳定分类码、启用状态、时间、唯一 seed_key |
| `product_faq_assignments` | product_id + faq_id 复合主键防重复；position 归属于每个商品的关联 |
| `product_faq_media` | Markdown 媒体使用记录；FK 及原子批处理保护媒体删除竞态 |
| `product_faq_seed_runs` | 首批初始化完成凭据，防止重跑覆盖后续人工解除/删除 |

关联有级联外键与双向索引，商品读取按 position、faq_id 稳定排序。状态与分类有索引；
任意位置的中英文模糊搜索使用参数化 LIKE（转义通配符），不会声称该搜索由 B-tree 加速。
无需在前台加载整库；列表的关联商品一次批量读取，无逐 FAQ 的网络查询。
所有更新使用 D1 batch 或单条带条件 SQL，失败回滚。Markdown 媒体只能引用库中现有资源，
解除或删除 FAQ 只移除使用记录，不删除 R2 文件。

本地（使用隔离目录，先准备与真实商品一致的测试商品；脚本不会创建或修改商品）：

```sh
node node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --local --persist-to .wrangler/faq-preview
node scripts/seed-product-faqs.mjs --local --persist-to .wrangler/faq-preview
```

生产命令须获得明确授权后运行。本功能已于 2026-12-19 获得授权并完成生产发布，结果见文末：

```sh
npm run db:migrate:remote
node scripts/seed-product-faqs.mjs --remote
npm run deploy
```

先迁移，再初始化，再发布，可避免新 Worker 查询尚未创建的表。项目 deploy 命令自身也会检查迁移。
初始化前确认目标 slug 存在；只有指定商品能获得 11 条按需求排序的 FAQ。英文原文与中文翻译在
`scripts/product-faq-seed.mjs`，没有写入前台模板。seed_key 和复合主键防重复，完成凭据保护
后续编辑、解除和删除；再次运行不重置文案、状态或顺序。目标缺失时脚本报错且不写入。

## 前台与 SEO

商品购买区 → 专属故事 → 全店品牌故事及原有 assurance → 商品 FAQ → 推荐商品 → Footer。
只输出关联且启用的 FAQ；没有有效 FAQ 时无标题、容器或间距。服务端输出全部问答 HTML，
原生 details 默认全关且可同时展开多个，无需 JavaScript；Enter/Space 可操作，刷新重置。
使用既有深色与暖金 token、居中衬线标题及细分隔线；支持移动端及 reduced-motion。
本次保留原有 Product/Offer 等 JSON-LD，不额外输出 FAQPage；不承诺富媒体展示。

## Shopify 映射

| D1 字段或关系 | Shopify 目标 |
| --- | --- |
| FAQ id / seed_key | `product_faq` Metaobject 的稳定 handle / 外部 ID 映射 |
| name | 内部名称字段 |
| question | single_line_text_field |
| answer_markdown | multi_line_text_field 保留源文；迁移时转换 rich_text_field（需保留安全渲染规则） |
| category | 稳定枚举值的 single_line_text_field |
| enabled | boolean；发布时仅向前台引用启用项 |
| question_zh / answer_markdown_zh | Translations API 的 zh-CN 翻译；沿用整对回退规则 |
| created_at / updated_at | 自定义审计字段（平台自身时间不可等价覆盖） |
| product_id + faq_id + position | 商品 `custom.product_faqs` 的有序 list.metaobject_reference |
| product_faq_media | Shopify Files 引用及 Markdown URL 重写 |

迁移时保留完整关联（包括禁用项）用于重新启用恢复；主题渲染按 enabled 过滤且不重排。
先建立 FAQ ID → Metaobject GID，再按商品 position 写有序引用，多个商品可引用同一 Metaobject。
本次仅记录方案，未实现 Shopify 导出或导入。

## 验证

2026-12-19 本次完整 `npm run verify`：退出码 0，总耗时 296.26 秒。
132 个单元测试文件、1,535 项测试通过；Astro diagnostics 为 0 errors、0 warnings
（保留现有及同类代码的 hints）。Storefront boundary、生产构建、compiled CSS、全部 D1/HTTP
集成、Stripe countries、MCP typecheck / deployment dry run、scaffold 检查全部通过。
`git diff --check` 通过。该开发验收阶段尚未执行生产迁移、初始化或部署；后续授权发布记录见下文。未提交或推送。

隔离 D1 测试实际创建并验证了目标 slug 的 11 条 FAQ 和顺序，并确认其他商品未关联；
开发阶段生产只读核对确认目标商品及规格存在、历史迁移到 0006；后续已授权完成生产初始化。
临时预览进程已停止；自动审批以“blocked by policy”拒绝删除隔离预览目录，
该测试临时目录暂留（不在仓库中，不影响生产）。未发现本次功能的已知阻断问题。

`npm run verify` 已接入 Product FAQs D1/HTTP 集成测试；覆盖 seed 幂等及人工修改保护、
CRUD、多对多、数据库重复防护、原子回滚、独立排序、搜索分页/限制/过滤、中英搜索、
鉴权、SSR、Markdown 安全、禁用恢复、解除及删除确认。纯逻辑测试验证文案校验、语言回退、
旧请求作废及失败重试；媒体集成测试验证 FAQ 图片使用保护。浏览器人工自动化检查
桌面、390px 移动布局、键盘展开、多项展开、刷新折叠、快速创建自动加入、远程搜索键盘选择。

## 生产发布记录（2026-12-19）

用户明确授权后，从隔离发布目录发布 FAQ 功能。以 `3815d01` 为基础复制上述 24 个功能文件，
保留原工作区的 Footer / Analytics 并行改动。本次发布目录的完整 `npm run verify` 退出码 0，
耗时 328.77 秒；132 个测试文件、1,535 项单元测试及所有集成、构建、MCP、脚手架检查通过。

执行顺序（均成功）：

```sh
node scripts/deploy.mjs --skip-build --preflight-only
node node_modules/wrangler/bin/wrangler.js d1 migrations apply DB --remote
node scripts/seed-product-faqs.mjs --remote
node scripts/deploy.mjs --skip-build
```

- `0007_product_faqs.sql` 已应用到 `kailashorigin-db`；deploy 的再次迁移检查没有新增待应用迁移。
- 首批 11 条 FAQ 全部创建并启用，英文与中文逐字段核对一致。
- 关联仅指向指定 slug 的商品（数据库 id 2），position 为 0–10，无其他商品关联。
- 初始化完成凭据已写入；未通过重复执行生产写入来测试幂等性，相关行为已由隔离测试覆盖。
- 生产版本：`6ce626eb-7cbb-4da8-8e77-bf578cdec89c`，已确认 100% 流量。
- 发布时间：2026-12-19 14:17:24 UTC（北京时间 22:17:24）。
- 发布前版本：`d189d0cb-6265-403b-a466-b815fd29e332`。

线上商品页：
[Sacred Protection](https://kailashorigin.com/products/sacred-protection-six-syllable-mantra-handwoven-bracelet)。
后台入口：[Product FAQs](https://kailashorigin.com/admin/product-faqs)。

线上浏览器验收：11 条问题顺序正确，所有答案均存在于 HTML DOM 中；初始及刷新后全部折叠；
鼠标、Enter、Space 操作正常，可同时打开多个问题。桌面和 390px 移动端已截图检查，
切换简体中文后 11 条问答及标题正常，检查后恢复英文及默认视口。
页面标题、既有 JSON-LD、购买表单 action、商品图片 URL 与发布前基线一致。
生产 products、product_variants、product_story_blocks 及全店 story/assurance 设置的
发布前后数据摘要一致。未执行实际付款或创建生产测试订单。没有发现上线阻断问题。
