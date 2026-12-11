import { expect, it } from 'vitest';
import { saveWarning } from './save';

it('explains missing media and publication state in the selected language', () => {
  const refused = { unresolved: ['missing'], publishRefused: true, published: 0 };
  expect(saveWarning(refused, 'zh-CN')).toBe('更改已保存，但由于媒体库缺少 1 张图片，此页面未发布。');
  expect(saveWarning(refused)).toContain('was not published');
  expect(saveWarning({ ...refused, publishRefused: false, published: 1 }, 'zh-CN')).toContain('已保存并上线');
  expect(saveWarning({ ...refused, publishRefused: false }, 'zh-CN')).toContain('草稿已保存');
});
