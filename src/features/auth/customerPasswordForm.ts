import type { APIContext } from 'astro';
import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { localeFromCookie, safeReturnPath } from '../i18n/locale';
import { customerAuthEmail, clearCustomerSession, sendCustomerCode, verifyCustomerForm } from './customer';
import {
  CUSTOMER_PASSWORD_MAX, CUSTOMER_PASSWORD_MIN, normalizeCustomerEmail, validCustomerPassword,
  saveCustomerPassword, type CustomerCodePurpose,
} from './customerCredentials';

export interface CustomerPasswordView {
  purpose: CustomerCodePurpose;
  zh: boolean;
  email: string;
  showCode: boolean;
  error: string;
  /** Field the error belongs to, for aria-invalid/describedby wiring. */
  errorField: 'email' | 'code' | 'password' | 'confirm' | '';
  returnTo: string;
}

export async function customerPasswordForm(
  { cookies, locals, redirect, request, url }: Pick<APIContext, 'cookies' | 'locals' | 'redirect' | 'request' | 'url'>,
  purpose: CustomerCodePurpose,
): Promise<Response | CustomerPasswordView> {
  const settings = locals.settings;
  const secret = env.AUTH_SECRET;
  const provider = await customerAuthEmail(settings);
  if (!secret || !provider) return redirect('/', 303);

  const zh = localeFromCookie(cookies.get('locale')?.value) === 'zh-CN';
  const tr = (en: string, cn: string) => zh ? cn : en;
  const view: CustomerPasswordView = { purpose, zh, email: '', showCode: false, error: '', errorField: '', returnTo: safeReturnPath(url.searchParams.get('returnTo') ?? '/account') };
  if (request.method !== 'POST') return view;

  const form = await request.formData();
  view.returnTo = safeReturnPath(String(form.get('returnTo') ?? view.returnTo));
  const action = form.get('action');
  const email = normalizeCustomerEmail(String(form.get('email') ?? ''));
  view.email = email ?? '';
  view.showCode = action === 'save' && Boolean(email);
  if (!email) {
    view.errorField = 'email';
    view.error = tr('Enter a valid email address.', '请输入有效的电子邮箱。');
  } else if (!(await verifyCustomerForm(form, settings, request))) {
    view.error = tr('Verification failed. Please try again.', '验证失败，请重试。');
  } else if (action === 'send') {
    const storeName = settings?.storeName ?? getConfig().storeName;
    const delivery = sendCustomerCode(provider, secret, email, purpose, storeName, zh)
      .catch(() => console.error('Customer verification email could not be sent.'));
    if (locals.cfContext) locals.cfContext.waitUntil(delivery);
    else await delivery;
    view.showCode = true;
  } else if (view.showCode) {
    const code = String(form.get('code') ?? '').trim();
    const password = String(form.get('password') ?? '');
    if (!validCustomerPassword(password)) {
      view.errorField = 'password';
      view.error = tr(`Use ${CUSTOMER_PASSWORD_MIN} to ${CUSTOMER_PASSWORD_MAX} characters, including a letter and a number.`,
        `密码须为 ${CUSTOMER_PASSWORD_MIN} 到 ${CUSTOMER_PASSWORD_MAX} 个字符，且包含字母和数字。`);
    } else if (password !== form.get('confirm_password')) {
      view.errorField = 'confirm';
      view.error = tr('The passwords do not match.', '两次输入的密码不一致。');
    } else if (await saveCustomerPassword(env.DB, secret, email, purpose, code, password)) {
      clearCustomerSession(cookies);
      return redirect(purpose === 'register' ? '/account/login?password=created' : '/account/login?password=reset', 303);
    } else {
      view.errorField = 'code';
      view.error = tr('The code is invalid or expired. Check it or request a new one.', '验证码无效或已过期，请检查或重新发送。');
    }
  }
  return view;
}
