import type { APIRoute } from 'astro';
import { localeFromCookie, localized } from '../../../../features/i18n/locale';
import { getEmailProvider } from '../../../../features/email';
import { getStoreSettings } from '../../../../features/settings/db';
import { env } from 'cloudflare:workers';

export const prerender = false;

// POST /api/admin/email/test — send a one-off test email with the CURRENTLY SAVED
// email config (provider + key + from), so the owner can confirm delivery actually
// works (the only way past "binding present ≠ deliverable"). Returns JSON for the
// dashboard's inline button; falls back to a ?msg redirect without JS.
export const POST: APIRoute = async ({ request, redirect, cookies }) => {
  const tr = (en: string, zh: string) => localized(localeFromCookie(cookies.get('locale')?.value), en, zh);
  const form = await request.formData();
  const to = String(form.get('test_to') ?? '').trim();
  const wantsJson = request.headers.get('x-requested-with') === 'fetch';
  const done = (ok: boolean, message: string) =>
    wantsJson
      ? new Response(JSON.stringify({ ok, message }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        })
      : redirect(`/admin/settings?msg=${encodeURIComponent(message)}#email`, 303);

  if (!to || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return done(false, tr('Enter a valid recipient address for the test email.', '请输入有效的测试邮件收件地址。'));
  }
  const provider = await getEmailProvider();
  if (!provider) {
    return done(false, tr('Email isn’t configured — pick a provider, add its key, and Save first.', '邮件尚未配置，请先选择服务商、添加密钥并保存。'));
  }
  const storeName = (await getStoreSettings(env.DB)).storeName ?? tr('your store', '你的商店');
  const storeNameHtml = storeName.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
  try {
    await provider.send({
      to,
      subject: tr(`Test email from ${storeName}`, `来自 ${storeName} 的测试邮件`),
      html: tr(`<p>This is a test email from your ${storeNameHtml} admin. Email delivery is working ✅</p>`, `<p>这是来自 ${storeNameHtml} 管理后台的测试邮件。邮件发送功能正常 ✅</p>`),
      text: tr(`This is a test email from your ${storeName} admin. Email delivery is working.`, `这是来自 ${storeName} 管理后台的测试邮件。邮件发送功能正常。`),
    });
    return done(true, tr(`Test email sent to ${to}.`, `测试邮件已发送至 ${to}。`));
  } catch (err) {
    return done(false, tr(`Send failed: ${(err as Error).message || 'unknown error'}`, `发送失败：${(err as Error).message || '未知错误'}`));
  }
};
