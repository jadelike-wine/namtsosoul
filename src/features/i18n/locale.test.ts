import { describe, expect, it } from 'vitest';
import { LANGUAGES, languageFor, localeFromCookie, translate } from './locale';

describe('interface language', () => {
  it('defaults to English and accepts only supported cookie values', () => {
    expect(localeFromCookie(undefined)).toBe('en');
    expect(localeFromCookie('zh-CN')).toBe('zh-CN');
    expect(localeFromCookie('invalid')).toBe('en');
  });
  it('keeps the options the selector renders and the cookie validation on one list', () => {
    expect(LANGUAGES.map((language) => language.code)).toEqual(['en', 'zh-CN']);
    expect(languageFor('en').nativeName).toBe('English');
    expect(languageFor('zh-CN').nativeName).toBe('简体中文');
    for (const language of LANGUAGES) {
      expect(localeFromCookie(language.code)).toBe(language.code);
    }
  });
  it('translates interface labels without changing merchant content', () => {
    expect(translate('zh-CN', 'Dashboard')).toBe('仪表盘');
    expect(translate('en', 'Dashboard')).toBe('Dashboard');
  });
});

it('only redirects to a safe local path after changing language', async () => {
  const { safeReturnPath } = await import('./locale');
  expect(safeReturnPath('/checkout?method=demo')).toBe('/checkout?method=demo');
  expect(safeReturnPath('/products?sort=price&page=2#reviews')).toBe(
    '/products?sort=price&page=2#reviews',
  );
  expect(safeReturnPath('//evil.example')).toBe('/');
  expect(safeReturnPath('/\\evil.example')).toBe('/');
  expect(safeReturnPath('https://evil.example')).toBe('/');
  expect(safeReturnPath('javascript:alert(1)')).toBe('/');
});

it('localizes known simulated-payment errors and preserves unknown messages', async () => {
  const { paymentError } = await import('./locale');
  expect(paymentError('zh-CN', 'A valid email is required.')).toBe('请输入有效的电子邮箱。');
  expect(paymentError('en', 'A valid email is required.')).toBe('A valid email is required.');
  expect(paymentError('zh-CN', 'unexpected error')).toBe('unexpected error');
});

it('localizes fixed product and category validation errors', async () => {
  const { formError } = await import('./locale');
  expect(formError('zh-CN', 'Name is required.')).toBe('请输入名称。');
  expect(formError('zh-CN', 'Invalid parent category.')).toBe('父分类无效。');
  expect(formError('zh-CN', 'Image must be 5 MB or smaller.')).toBe('图片大小不能超过 5 MB。');
  expect(formError('zh-CN', 'Image must be JPEG, PNG, WebP, or GIF.')).toBe('图片格式必须为 JPEG、PNG、WebP 或 GIF。');
  expect(formError('zh-CN', 'Video must be 25 MB or smaller.')).toBe('视频大小不能超过 25 MB。');
  expect(formError('zh-CN', 'Choose a valid MP4 video.')).toBe('请选择有效的 MP4 视频。');
  // Multi-file upload failures prefix the file name; it stays verbatim.
  expect(formError('zh-CN', 'photo.png: Image must be 5 MB or smaller.')).toBe('photo.png：图片大小不能超过 5 MB。');
  expect(formError('en', 'photo.png: Image must be 5 MB or smaller.')).toBe('photo.png: Image must be 5 MB or smaller.');
  expect(formError('zh-CN', 'photo.png: something unknown.')).toBe('photo.png: something unknown.');
  expect(formError('en', 'Name is required.')).toBe('Name is required.');
  expect(formError('zh-CN', 'Weight has too many decimal places for kg.')).toBe('重量的小数位数超过 kg 的允许精度。');
  expect(formError('zh-CN', 'Title must be 120 characters or fewer.')).toBe('标题不能超过 120 个字符。');
  expect(formError('zh-CN', 'Chinese title must be 120 characters or fewer.')).toBe('中文标题不能超过 120 个字符。');
  expect(formError('zh-CN', 'Chinese page content must be 100,000 characters or fewer.')).toBe('中文页面内容不能超过 100,000 个字符。');
});

it('localizes known order states while preserving unfamiliar states', async () => {
  const { orderStatus } = await import('./locale');
  expect(orderStatus('zh-CN', 'paid')).toBe('已支付');
  expect(orderStatus('zh-CN', 'refunded')).toBe('已退款');
  expect(orderStatus('en', 'paid')).toBe('paid');
  expect(orderStatus('zh-CN', 'future')).toBe('future');
});

it('translates known shipping-label errors without changing provider details', async () => {
  const { shippingError } = await import('./locale');
  expect(shippingError('zh-CN', 'Shippo rejected the API token.')).toBe('Shippo 拒绝了 API 令牌。');
  expect(shippingError('zh-CN', 'provider-specific detail')).toBe('provider-specific detail');
});

it('preserves unknown messages that match object prototype names', async () => {
  const { formError, orderStatus, paymentError, shippingError } = await import('./locale');
  for (const lookup of [formError, orderStatus, paymentError, shippingError]) {
    expect(lookup('zh-CN', 'constructor')).toBe('constructor');
  }
});

it('translates shipping configuration validation while preserving codes', async () => {
  const { shippingConfigError } = await import('./locale');
  expect(shippingConfigError('zh-CN', 'Add at least one weight band.')).toBe('请至少添加一个重量区间。');
  expect(shippingConfigError('zh-CN', 'Enter a maximum weight.')).toBe('请输入最大重量。');
  expect(shippingConfigError('zh-CN', 'At most 10 zones.')).toBe('最多允许 10 个配送区域。');
  expect(shippingConfigError('en', 'Add at least one weight band.')).toBe('Add at least one weight band.');
});

it('translates the generated free-shipping label without changing merchant labels', async () => {
  const { shippingOptionLabel } = await import('./locale');
  expect(shippingOptionLabel('zh-CN', 'Free shipping', true)).toBe('免运费');
  expect(shippingOptionLabel('zh-CN', 'Free shipping', false)).toBe('Free shipping');
  expect(shippingOptionLabel('en', 'Free shipping', true)).toBe('Free shipping');
});

it('localizes variant-weight and gallery validation errors', async () => {
  const { formError } = await import('./locale');
  expect(formError('zh-CN', 'Variant 2: weight cannot be negative.')).toBe('规格 2：重量不能为负数。');
  expect(formError('zh-CN', 'That image is already in this product’s gallery.')).toBe('该图片已在此商品的图片库中。');
});

it('localizes FAQ and story library validation errors without leaking mixed languages', async () => {
  const { formError } = await import('./locale');
  for (const [message, zh] of [
    ['Name, question and answer are required.', '名称、问题及答案必填。'],
    ['Invalid or duplicate associations.', '关联无效或重复。'],
    ['Use up to 12 media images per FAQ.', '每个 FAQ 最多引用 12 张图片。'],
    ['Assignments changed. Reload and confirm again.', '关联已变化，请刷新后重新确认。'],
    ['Name and title are required.', '名称和标题必填。'],
    ['Invalid or duplicate stories.', '故事无效或重复。'],
    ['Use up to 12 media images per story.', '每个故事最多引用 12 张图片。'],
    ['Invalid FAQs. Reload and try again.', 'FAQ 无效，请重新加载后重试。'],
  ] as const) {
    expect(formError('zh-CN', message)).toBe(zh);
    expect(formError('en', message)).toBe(message);
    // The English branch of the dictionary is the only source of truth: a
    // translation must never be a pre-joined "English / 中文" string.
    expect(formError('en', message)).not.toContain(' / ');
  }
});
