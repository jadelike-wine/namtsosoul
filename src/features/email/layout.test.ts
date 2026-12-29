import { describe, expect, it } from 'vitest';
import { emailShell } from './layout';
import { customerCodeEmail } from './customerCode';

describe('emailShell preheader/lang', () => {
  it('defaults lang to en and previews the heading, hidden', () => {
    const html = emailShell({ storeName: 'Shop', heading: 'Hello <b>', body: '<p>x</p>' });
    expect(html).toContain('lang="en"');
    expect(html).toContain('display:none');
    expect(html).toContain('Hello &lt;b&gt;');
    expect(html).not.toContain('Hello <b>');
  });

  it('uses an explicit plain-text preheader and lang, escaped', () => {
    const html = emailShell({
      storeName: 'Shop',
      lang: 'zh-CN',
      preheader: '订单 <1> 已确认',
      heading: '谢谢',
      body: '<p>x</p>',
    });
    expect(html).toContain('lang="zh-CN"');
    expect(html).toContain('订单 &lt;1&gt; 已确认');
  });

  it('code email carries its locale and expiry preview', () => {
    const zh = customerCodeEmail('a@x', '123456', 'register', 'Shop', true);
    expect(zh.html).toContain('lang="zh-CN"');
    expect(zh.html).toContain('验证码 10 分钟内有效');
    const en = customerCodeEmail('a@x', '123456', 'reset', 'Shop', false);
    expect(en.html).toContain('lang="en"');
    expect(en.html).toContain('This code expires in 10 minutes');
  });
});
