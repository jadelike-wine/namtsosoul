import assert from 'node:assert/strict';

// Exercise the production build on the disposable D1 state from the Worker gate.
const origin = process.argv[2];
assert.match(origin ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
const product = '/products/style-size-fixture';
const prod = 'prod_sty1efx001';
const ink = 'var_1nk0000001';
const snow = 'var_mtn0000001';
const inactive = 'var_0ff0000001';
const xs = 'var_s1ze000001';
const large = 'var_s1ze000004';
const custom = 'var_s1ze000006';
const request = (path, init = {}) => fetch(new URL(path, origin), {
  redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init,
});
const form = (path, fields, cookie = '') => request(path, {
  method: 'POST', headers: { origin, cookie }, body: new URLSearchParams(fields),
});
const jsonCheckout = (items) => request('/api/checkout', {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify({ items, method: 'demo' }),
});
const text = async (response) => {
  assert.equal(response.status, 200, await response.clone().text().then((body) => body.slice(0, 500)));
  return response.text();
};
const cookieFrom = (response) => response.headers.getSetCookie().find((cookie) => cookie.startsWith('cart='))?.split(';')[0];
const gallery = (html) => html.match(/<div\b[^>]*\bdata-style-gallery[^>]*>[^]*?<div class="product-info"/)?.[0] ?? '';
const selected = (html, id) => assert.match(html, new RegExp(`name="variant_id" value="${id}"[^>]*checked`));

const initial = await request(product);
assert.match(initial.headers.get('cache-control') ?? '', /no-store/);
const initialHtml = await text(initial);
for (const alt of ['Ink Scroll main photo', 'Ink Scroll second photo', 'Mountain Snow main photo']) {
  assert(gallery(initialHtml).includes(alt), `Initial gallery contains ${alt}`);
}
assert.doesNotMatch(initialHtml, /Inactive Style/);

// Submit the Style button's native form fields with no client script. This is
// also how the size choice survives a switch or a second click to clear it.
const snowHtml = await text(await form(product, { view_style: snow, variant_id: large, display_unit: 'cm' }));
assert.doesNotMatch(gallery(snowHtml), /Ink Scroll.*photo/);
assert.match(gallery(snowHtml), /necklace-lengths\.jpg/);
assert.match(snowHtml, /\$35\.00/);
assert.match(snowHtml, /10 in stock/);
assert.match(snowHtml, /Common short description/);
assert.match(snowHtml, /name="display_unit" value="cm" checked/);
selected(snowHtml, large);
for (const shared of ['Test cotton', 'Matte thread', 'Shared product story', 'Shared design story', 'Shared size FAQ']) {
  assert(initialHtml.includes(shared) && snowHtml.includes(shared), `Shared content contains ${shared}`);
}
const clearedHtml = await text(await form(product, { view_style: '', style_id: snow, variant_id: large }));
assert.match(gallery(clearedHtml), /Ink Scroll main photo/);
assert.match(gallery(clearedHtml), /Mountain Snow main photo/);
selected(clearedHtml, large);

const catalog = await (await request('/api/products/style-size-fixture')).json();
assert.equal(catalog.style_required, true);
assert.deepEqual(catalog.styles.map(({ label, price, images }) => [label, price.cents, images.length]),
  [['Ink Scroll', 2400, 2], ['Mountain Snow', 3500, 1]]);
assert.deepEqual(catalog.sizes.map((size) => size.id), [xs, 'var_s1ze000002', 'var_s1ze000003', large, 'var_s1ze000005', custom]);
assert.equal(catalog.sizes.at(-1).custom_size, true);

const add = (style_id, variant_id, cookie, more = {}) => form('/api/cart',
  { _action: 'add', product_id: prod, style_id, variant_id, qty: '1', price: '1', ...more }, cookie);
const missing = await add(ink, custom);
assert.equal(missing.status, 303);
assert.match(new URL(missing.headers.get('location'), origin).searchParams.get('error'), /wrist size/);
assert.equal(cookieFrom(missing), undefined);
const off = await add(inactive, xs);
assert.equal(cookieFrom(off), undefined);
assert.equal((await jsonCheckout([{ product_id: prod, variant_id: xs, quantity: 1 }])).status, 400);
assert.equal((await jsonCheckout([{ product_id: prod, style_id: ink, variant_id: custom, quantity: 1 }])).status, 400);

let cookie = cookieFrom(await add(ink, xs));
assert(cookie);
cookie = cookieFrom(await add(ink, large, cookie));
assert(cookie);
cookie = cookieFrom(await add(snow, xs, cookie));
assert(cookie);
cookie = cookieFrom(await add(snow, custom, cookie, { custom_size: '6.5', custom_size_unit: 'in' }));
assert(cookie);
const cart = await text(await request('/cart', { headers: { cookie } }));
assert.match(cart, /Ink Scroll · XS/);
assert.match(cart, /Ink Scroll · L/);
assert.match(cart, /Mountain Snow · XS/);
assert.match(cart, /Mountain Snow · Customize · 6.5in/);
assert.match(cart, /bracelet-fit.jpg/);
assert.match(cart, /necklace-lengths.jpg/);
assert.match(cart, /\$118\.00/);
const paypal = await text(await request('/checkout/paypal', { headers: { cookie } }));
assert.match(paypal, /Mountain Snow/);
assert.match(paypal, /Custom size 6.5in/);
assert.match(paypal, /necklace-lengths\.jpg/);

// A real native Buy now and payment-method submit for one Style plus Size.
const express = await form('/express', { product_id: prod, style_id: ink, variant_id: xs, qty: '1' });
assert.equal(express.status, 303);
const expressUrl = new URL(express.headers.get('location'), origin);
assert.equal(expressUrl.searchParams.get('style_id'), ink);
const expressHtml = await text(await request(expressUrl.pathname + expressUrl.search));
assert.match(expressHtml, /Ink Scroll — XS/);
assert.match(expressHtml, /\$24\.00/);
const start = await form('/api/checkout', { product_id: prod, style_id: ink, variant_id: xs, method: 'demo', qty: '1' });
assert.equal(start.status, 303);
const payPath = new URL(start.headers.get('location'), origin).pathname;
assert.match(payPath, /^\/pay\//);
const settled = await form(payPath, { outcome: 'approve', email: 'fixture@example.test' });
assert.equal(settled.status, 303);
const order = await text(await request(new URL(settled.headers.get('location'), origin).pathname));
assert.match(order, /Ink Scroll — XS/);
const inkRemaining = await text(await request(`${product}?style=${ink}&size=${large}`));
assert.match(inkRemaining, /9 in stock/);
assert.match(inkRemaining, /Ink Scroll short description/);
assert.match(await text(await request(`${product}?style=${snow}&size=${large}`)), /10 in stock/);

const legacy = await (await request('/api/products/legacy-options-fixture')).json();
assert.equal(legacy.style_required, undefined);
assert.equal(legacy.variants[0].price.cents, 1650);
const legacyCheckout = await jsonCheckout([{ slug: 'legacy-options-fixture', variant_id: legacy.variants[0].id, quantity: 1 }]);
assert(legacyCheckout.ok, await legacyCheckout.text());
console.log('Style and size SSR, cart, API and demo settlement passed');
