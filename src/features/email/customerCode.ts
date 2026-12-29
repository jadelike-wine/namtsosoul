import type { CustomerCodePurpose } from '../auth/customerCredentials';
import type { EmailMessage } from './provider';
import { emailShell, escapeHtml } from './layout';

export function customerCodeEmail(
  to: string,
  code: string,
  purpose: CustomerCodePurpose,
  storeName: string,
  chinese: boolean,
): EmailMessage {
  const heading = purpose === 'register'
    ? (chinese ? '注册验证码' : 'Verify your email')
    : (chinese ? '重置密码验证码' : 'Reset your password');
  const expiry = chinese ? '验证码 10 分钟内有效，仅可使用一次。' : 'This code expires in 10 minutes and can only be used once.';
  const footer = chinese ? '如果你没有发起此请求，可以忽略这封邮件。' : 'If you did not request this, you can ignore this email.';
  return {
    to,
    subject: chinese ? `${storeName} ${heading}` : `${heading} · ${storeName}`,
    text: `${heading}\n\n${code}\n\n${expiry}\n${footer}`,
    html: emailShell({
      storeName,
      lang: chinese ? 'zh-CN' : 'en',
      preheader: expiry,
      heading,
      subheading: expiry,
      body: `<p style="font-size:28px;font-weight:600;letter-spacing:0.2em;">${escapeHtml(code)}</p>`,
      footer,
    }),
  };
}
