/**
 * Supported interface languages — the single list the selector renders and the
 * locale cookie validates against. Content entered by merchants is not translated.
 *
 * `nativeName` is written in the language itself so a speaker can find their
 * language without reading the current interface. Adding an entry here makes the
 * option appear and the cookie accepted; it does NOT translate the interface,
 * merchant content, or pages. The `translate` table below and the `zh-CN`
 * ternaries across templates still need their own entries.
 */
export const LANGUAGES = [
  { code: 'en', nativeName: 'English' },
  { code: 'zh-CN', nativeName: '简体中文' },
] as const satisfies readonly { code: string; nativeName: string }[];

export type Locale = (typeof LANGUAGES)[number]['code'];
export type Language = (typeof LANGUAGES)[number];

export const DEFAULT_LOCALE: Locale = 'en';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && LANGUAGES.some((language) => language.code === value);
}

export function localeFromCookie(value: string | undefined): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** The option for a supported locale — always present because the list is the source of truth. */
export function languageFor(locale: Locale): Language {
  return LANGUAGES.find((language) => language.code === locale) ?? LANGUAGES[0];
}

const chinese = {
  Dashboard: '仪表盘',
  Products: '商品',
  Orders: '订单',
  Customers: '客户',
  Categories: '分类',
  Pages: '页面',
  Navigation: '导航',
  Shipping: '配送',
  'Product story': '商品故事',
  'Product assurance & FAQ': 'WHY KAILASH ORIGIN',
  Media: '媒体',
  Settings: '设置',
  'Shopify Migration': 'Shopify 迁移',
} as const;

export function translate(locale: Locale, label: keyof typeof chinese): string {
  return locale === 'zh-CN' ? chinese[label] : label;
}

/**
 * Pick a message for the request's language.
 *
 * Used where the string is composed on the server — API redirects carrying
 * `?error=`, form validation — rather than written in a template, so there is no
 * JSX position to hold both variants. Templates inline a ternary instead; this
 * exists for the code paths that have no markup to branch in.
 */
export function localized(locale: Locale, en: string, zh: string): string {
  return locale === 'zh-CN' ? zh : en;
}

/** Redirect only within this origin, including after URL parser normalization. */
export function safeReturnPath(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  try {
    const url = new URL(value, 'https://local.invalid');
    return url.origin === 'https://local.invalid' ? `${url.pathname}${url.search}${url.hash}` : '/';
  } catch {
    return '/';
  }
}

/** Translate the fixed simulated-payment errors; preserve unfamiliar provider text. */
export function paymentError(locale: Locale, message: string): string {
  const messages: Record<string, string> = {
    'This demo checkout has expired.': '此次演示结账已过期。',
    'A valid email is required.': '请输入有效的电子邮箱。',
    'Payment declined — insufficient funds. (Simulated)': '付款被拒绝：余额不足。（模拟）',
    'Payment declined — your card was declined. (Simulated)': '付款被拒绝：银行卡被拒。（模拟）',
  };
  return locale === 'zh-CN' && Object.hasOwn(messages, message) ? messages[message]! : message;
}

/** Translate known validation messages without altering arbitrary server errors. */
export function formError(locale: Locale, message: string): string {
  const messages: Record<string, string> = {
    'Name is required.': '请输入名称。',
    'Invalid parent category.': '父分类无效。',
    'Invalid category image.': '分类头图无效。',
    'Category description must be 500 characters or fewer.': '分类描述不能超过 500 个字符。',
    'That image is already in this product’s gallery.': '该图片已在此商品的图片库中。',
    'That image is no longer in the media library.': '该图片已不在媒体库中。',
    'Price must be a non-negative number.': '价格必须是非负数。',
    'Stock must be a non-negative whole number.': '库存必须是非负整数。',
    'Weight cannot be negative.': '重量不能为负数。',
    'Weight is too heavy for parcel shipping.': '重量超过包裹配送限制。',
    'Weight must be a number.': '重量必须是数字。',
    'Title is required.': '请输入标题。',
    'Image must be JPEG, PNG, WebP, or GIF.': '图片格式必须为 JPEG、PNG、WebP 或 GIF。',
    'Image must be 5 MB or smaller.': '图片大小不能超过 5 MB。',
    'That file is not a valid image of its declared type.': '该文件内容与其声明的图片类型不符。',
    'Video must be 25 MB or smaller.': '视频大小不能超过 25 MB。',
    'Choose a valid MP4 video.': '请选择有效的 MP4 视频。',
    'Choose a non-empty deliverable file.': '请选择非空的交付文件。',
    'Deliverable files must be 25 MB or smaller.': '交付文件不能超过 25 MB。',
    'Use a PDF, ZIP, EPUB, MP3, M4A, or plain-text file.': '请使用 PDF、ZIP、EPUB、MP3、M4A 或纯文本文件。',
    'This product needs a shipping weight: every shipping zone prices by weight, so without one it cannot be purchased.': '此商品需要填写配送重量：所有配送区域均按重量计费，未填写时无法购买。',
    'Short description must be 350 characters or fewer.': '短简介不能超过 350 个字符。',
    'Each tag must be 60 characters or fewer.': '单个标签不能超过 60 个字符。',
    'Use 24 material tags or fewer.': '材质标签不能超过 24 个。',
    'The spec rows are inconsistent — reload the page and try again.': '规格行数据不一致，请刷新页面后重试。',
    'Spec name is required.': '请输入规格名称。',
    'Spec value is required.': '请输入规格内容。',
    'Spec names must be 60 characters or fewer.': '规格名称不能超过 60 个字符。',
    'Spec values must be 300 characters or fewer.': '规格内容不能超过 300 个字符。',
    'Use 20 specs or fewer.': '规格条数不能超过 20 条。',
    'Spec item type is required.': '请填写商品类型（Item Type）。',
    'Spec material is required.': '请填写材质（Material）。',
    'Spec the package includes is required.': '请填写包装内容（The Package Includes）。',
    // Store-wide product-story editor.
    'Choose an image from the media library.': '请从媒体库中选择图片。',
    'Image alt text is required with an image.': '有图片时必须填写图片替代文本。',
    'Add a title or body so the image has something to sit beside.': '请为图片添加标题或正文。',
    'Enter both link text and a link, or leave both blank.': '链接文字与链接地址要么都填写，要么都留空。',
    'Link must be a path like /pages/care or an http(s) URL.': '链接必须是 /pages/care 这类站内路径或 http(s) 网址。',
    'At most 2 story blocks are supported.': '最多支持 2 个故事区块。',
    'Enabled must be true or false.': '启用状态必须为 true 或 false。',
    'Blocks must be a list.': '区块必须是列表。',
    'Malformed story block.': '故事区块格式错误。',
    // Product FAQ library and its association editor.
    'FAQ not found.': '未找到该 FAQ。',
    'Name, question and answer are required.': '名称、问题及答案必填。',
    'Text is too long.': '文案过长。',
    'Invalid category.': '分类无效。',
    'Invalid or duplicate associations.': '关联无效或重复。',
    'Invalid FAQs. Reload and try again.': 'FAQ 无效，请重新加载后重试。',
    'Invalid action.': '无效操作。',
    'Confirm deletion.': '请确认删除。',
    'Assignments changed. Reload and confirm again.': '关联已变化，请刷新后重新确认。',
    'Use up to 12 media images per FAQ.': '每个 FAQ 最多引用 12 张图片。',
    'Unable to save. A product may have been removed. Reload and try again.': '保存失败，商品可能已被移除，请刷新后重试。',
    // Product story library and its association editor.
    'Story not found.': '未找到该故事。',
    'Invalid products.': '商品无效。',
    'Name and title are required.': '名称和标题必填。',
    'Use up to 24 complete cards.': '最多 24 张卡片，标题必填。',
    'Invalid layout.': '布局无效。',
    'Image alt is required.': '图片替代文本（alt）必填。',
    'Use up to 12 media images per story.': '每个故事最多引用 12 张图片。',
    'Invalid or duplicate stories.': '故事无效或重复。',
    'Unable to save: an image or product may have been removed. Reload and try again.': '保存失败：图片或商品可能已被移除，请刷新后重试。',
    // Store-wide brand-values editor (the WHY KAILASH ORIGIN module).
    'Exactly 4 brand value items are required.': '需要填写 4 个品牌价值条目。',
    'Malformed brand value item.': '品牌价值条目格式错误。',
    'Choose a valid brand value icon.': '请选择有效的品牌价值图标。',
    'Brand value title is required.': '请输入品牌价值标题。',
    'Brand value description is required.': '请输入品牌价值描述。',
    'The stored brand values configuration is too large.': '保存的品牌价值配置过大。',
    'The stored brand values configuration is not valid JSON.': '保存的品牌价值配置不是有效的 JSON。',
    'The stored brand values configuration is malformed.': '保存的品牌价值配置格式错误。',
    'The brand values configuration is too large.': '品牌价值配置过大。',
    'Unable to save brand values.': '无法保存品牌价值模块。',
  };
  if (locale !== 'zh-CN') return message;
  const variant = /^Variant (\d+): (weight cannot be negative\.|weight is too heavy for parcel shipping\.|weight must be a number\.|weight has too many decimal places for (g|kg|oz|lb)\.)$/.exec(message);
  if (variant) {
    const details: Record<string, string> = {
      'weight cannot be negative.': '重量不能为负数。',
      'weight is too heavy for parcel shipping.': '重量超过包裹配送限制。',
      'weight must be a number.': '重量必须是数字。',
    };
    const detail = variant[3] ? `重量的小数位数超过 ${variant[3]} 的允许精度。` : details[variant[2]!]!;
    return `规格 ${variant[1]}：${detail}`;
  }
  const precision = /^Weight has too many decimal places for (g|kg|oz|lb)\.$/.exec(message);
  if (precision) return `重量的小数位数超过 ${precision[1]} 的允许精度。`;
  const title = /^Title must be (\d+) characters or fewer\.$/.exec(message);
  if (title) return `标题不能超过 ${title[1]} 个字符。`;
  const titleZh = /^Chinese title must be (\d+) characters or fewer\.$/.exec(message);
  if (titleZh) return `中文标题不能超过 ${titleZh[1]} 个字符。`;
  const brandTitle = /^Brand value title must be (\d+) characters or fewer\.$/.exec(message);
  if (brandTitle) return `品牌价值标题不能超过 ${brandTitle[1]} 个字符。`;
  const brandBody = /^Brand value description must be (\d+) characters or fewer\.$/.exec(message);
  if (brandBody) return `品牌价值描述不能超过 ${brandBody[1]} 个字符。`;
  const brandCount = /^Exactly (\d+) brand value items are required\.$/.exec(message);
  if (brandCount) return `需要填写 ${brandCount[1]} 个品牌价值条目。`;
  const brandSchema = /^Unsupported brand values schema version (.+)\.$/.exec(message);
  if (brandSchema) return `不支持的品牌价值配置架构版本：${brandSchema[1]}。`;
  const body = /^Page content must be ([\d,]+) characters or fewer\.$/.exec(message);
  if (body) return `页面内容不能超过 ${body[1]} 个字符。`;
  const bodyZh = /^Chinese page content must be ([\d,]+) characters or fewer\.$/.exec(message);
  if (bodyZh) return `中文页面内容不能超过 ${bodyZh[1]} 个字符。`;
  const storyField = /^(Eyebrow|Body|Image alt text|Link text|Link) must be (\d+) characters or fewer\.$/.exec(message);
  if (storyField) {
    const labels: Record<string, string> = {
      Eyebrow: '小标题',
      Body: '正文',
      'Image alt text': '图片替代文本',
      'Link text': '链接文字',
      Link: '链接地址',
    };
    return `${labels[storyField[1]!]!}不能超过 ${storyField[2]} 个字符。`;
  }
  if (Object.hasOwn(messages, message)) return messages[message]!;
  // Multi-file upload failures carry the offending file's name as a prefix
  // ("photo.png: Image must be 5 MB or smaller.") so the merchant knows which
  // file to fix; translate the known suffix and keep the name verbatim.
  const prefixed = /^(.+): (.+)$/.exec(message);
  if (prefixed && Object.hasOwn(messages, prefixed[2]!)) {
    return `${prefixed[1]}：${messages[prefixed[2]!]!}`;
  }
  return message;
}

/** Translate known order status values; keep unknown values visible. */
export function orderStatus(locale: Locale, status: string): string {
  const labels: Record<string, string> = {
    paid: '已支付',
    refunded: '已退款',
    unpaid: '未支付',
    partially_refunded: '部分退款',
    fulfilled: '已履约',
    unfulfilled: '未履约',
  };
  return locale === 'zh-CN' && Object.hasOwn(labels, status) ? labels[status]! : status;
}

/** Known shipping adapter messages; arbitrary carrier responses remain intact. */
export function shippingError(locale: Locale, message: string): string {
  const messages: Record<string, string> = {
    'Enter the parcel’s length, width, and height as positive numbers.': '请输入大于零的包裹长、宽和高。',
    'Enter the packed parcel weight as a positive number.': '请输入大于零的打包后重量。',
    'Shippo is unreachable right now.': '目前无法连接 Shippo。',
    'Shippo rejected the API token.': 'Shippo 拒绝了 API 令牌。',
    'No carrier offered a rate for this parcel and address.': '没有承运商为此包裹和地址提供报价。',
    'That rate list has expired. Fetch rates again.': '运费列表已过期，请重新获取。',
    'Shippo could not purchase that label.': 'Shippo 无法购买该运单。',
    'Shippo answered with an unexpected shape; reconciliation is inconclusive.': 'Shippo 返回的数据格式异常，无法确定核对结果。',
    'Shippo reports a purchased label but its record is incomplete; reconcile in the dashboard.': 'Shippo 报告运单已购买，但记录不完整；请在其后台核对。',
    'Shippo returned conflicting transaction states; reconciliation is inconclusive.': 'Shippo 返回了相互矛盾的交易状态，无法确定核对结果。',
    'Shippo reports a refunded label but its record is incomplete; reconcile in the dashboard.': 'Shippo 报告运单已退款，但记录不完整；请在其后台核对。',
    'Shippo reported a transaction status this version does not recognize; reconcile in the dashboard.': 'Shippo 报告了此版本无法识别的交易状态，请在其后台核对。',
    'Check the parcel fields.': '请检查包裹字段。',
  };
  if (locale !== 'zh-CN') return message;
  const unreadable = /^Shippo answered (\d+) with an unreadable body\.$/.exec(message);
  if (unreadable) return `Shippo 返回 ${unreadable[1]}，响应内容无法读取。`;
  const status = /^Shippo answered (\d+)\.$/.exec(message);
  if (status) return `Shippo 返回状态 ${status[1]}。`;
  return Object.hasOwn(messages, message) ? messages[message]! : message;
}

/** Translate shipping configuration validation without changing stored codes or input. */
export function shippingConfigError(locale: Locale, message: string): string {
  if (locale !== 'zh-CN') return message;
  const messages: Record<string, string> = {
    'Add at least one weight band.': '请至少添加一个重量区间。',
    'Enter a price.': '请输入价格。',
    'Only the last band can have no maximum.': '只有最后一个区间可以不设上限。',
    'Enter a weight above zero.': '请输入大于零的重量。',
    'Enter a maximum weight.': '请输入最大重量。',
    'Weight cannot be negative.': '重量不能为负数。',
    'That weight is too heavy for parcel shipping.': '重量超过包裹配送限制。',
    'Enter a weight as a number.': '请输入数字形式的重量。',
    'Each band must be heavier than the one above it.': '每个区间的重量必须大于上一个区间。',
    'Enabled must be true or false.': '启用状态必须为 true 或 false。',
    'Enter a package weight of zero or more.': '请输入不小于零的包装重量。',
    'Zones must be a list.': '配送区域必须是列表。',
    'Add at least one zone with one rate before turning shipping on.': '启用配送前，请至少添加一个包含费率的区域。',
    'Name this zone.': '请填写区域名称。',
    'Another zone already uses this name.': '另一个区域已使用此名称。',
    'Choose at least one destination.': '请至少选择一个配送目的地。',
    'Rest of world cannot be combined with specific countries.': '“其他国家和地区”不能与具体国家同时选择。',
    'Only one zone can be Rest of world.': '只有一个区域可以选择“其他国家和地区”。',
    'Add at least one shipping rate.': '请至少添加一个配送费率。',
    'Enter an amount above zero.': '请输入大于零的金额。',
    'Name this rate.': '请填写费率名称。',
    'Another rate in this zone uses this label.': '此区域的另一项费率已使用该名称。',
    'Choose a pricing mode.': '请选择计费方式。',
    'Rest of world must be the last zone.': '“其他国家和地区”必须是最后一个区域。',
    'The stored shipping configuration is not valid JSON.': '保存的配送配置不是有效的 JSON。',
    'The stored shipping configuration is not an object.': '保存的配送配置不是对象。',
    'The shipping configuration has no valid revision.': '配送配置没有有效的版本号。',
    'The shipping configuration has no valid on/off value.': '配送配置没有有效的开关值。',
    'The shipping configuration has an invalid packaging weight.': '配送配置的包装重量无效。',
    'The shipping configuration has no zone list.': '配送配置缺少区域列表。',
    'The shipping configuration has a malformed zone.': '配送配置中存在格式错误的区域。',
    'The shipping configuration has a malformed rate.': '配送配置中存在格式错误的费率。',
  };
  if (Object.hasOwn(messages, message)) return messages[message]!;
  const patterns: Array<[RegExp, (match: RegExpExecArray) => string]> = [
    [/^At most (\d+) zones\.$/, m => `最多允许 ${m[1]} 个配送区域。`],
    [/^Too many decimal places for (g|kg|oz|lb)\.$/, m => `${m[1]} 的小数位数过多。`],
    [/^At most (\d+) bands per service\.$/, m => `每项服务最多允许 ${m[1]} 个重量区间。`],
    [/^At most (\d+) countries per zone\.$/, m => `每个区域最多允许 ${m[1]} 个国家或地区。`],
    [/^Keep the name under (\d+) characters\.$/, m => `名称不得超过 ${m[1]} 个字符。`],
    [/^Keep the label under (\d+) characters\.$/, m => `费率名称不得超过 ${m[1]} 个字符。`],
    [/^(.+) is not a country code\.$/, m => `${m[1]} 不是有效的国家代码。`],
    [/^(.+) is already in another zone\.$/, m => `${m[1]} 已存在于另一个区域。`],
    [/^Unsupported shipping schema version (.+)\.$/, m => `不支持的配送配置架构版本：${m[1]}。`],
    [/^A zone can offer at most (\d+) options(?: \(free shipping counts as one\))?\.$/, m => `每个区域最多提供 ${m[1]} 个选项${message.includes('free shipping') ? '（免运费计为一项）' : ''}。`],
    [/^"(.+)" is reserved while a free-shipping threshold is set\.$/, m => `设置免运费门槛时，“${m[1]}”为保留名称。`],
  ];
  for (const [pattern, render] of patterns) {
    const match = pattern.exec(message);
    if (match) return render(match);
  }
  return message;
}

/** The generated free option is translated; merchant-authored rate names are not. */
export function shippingOptionLabel(locale: Locale, label: string, generatedFree: boolean): string {
  return locale === 'zh-CN' && generatedFree ? '免运费' : label;
}
