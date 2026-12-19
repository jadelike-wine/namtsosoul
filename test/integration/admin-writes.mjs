import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { signDeployPurgeAuthorization } from '../../src/features/cache/deployPurgeAuth.ts';
import {
  adminCookie,
  assertBuiltArtifactIsFresh,
  dumpLogs,
  freePort,
  observed,
  postForm,
  purgeFailureLines,
  request,
  requireRow,
  seedCleanStore,
  startWorker,
  stopWorker,
  warnCodes,
} from '../helpers/wrangler-admin.mjs';

/**
 * Admin product writes over real HTTP, against the BUILT Worker.
 *
 * The bug this pins: a product POST used to answer with a bare 500 AFTER its D1
 * row had committed — the cache purge threw and the local runtime has no purge
 * plane at all. Create and delete therefore looked like failures but had already
 * happened, so the merchant's obvious next move (submit again) created a
 * duplicate.
 *
 * The test asserts only what a merchant or an operator can observe:
 *   - the POST's status and Location (which `?warn=` code it carries),
 *   - whether the product is really there afterwards (admin list + storefront),
 *   - the banner the redirect lands on,
 *   - the structured `workers_cache_purge_failed` line in the Worker log,
 *   - and that no response in either phase is a 500.
 *
 * Both phases boot the same built artifact, sequentially, against one isolated
 * state directory (`mkdtemp`, never `.wrangler/state`):
 *   1. the committed config (CACHE_ENABLED="false") → purging is SKIPPED;
 *   2. `--var CACHE_ENABLED:true` → caching is on but this runtime cannot purge,
 *      so the write must still land and the merchant must be told the cache was
 *      not refreshed.
 *
 * The admin gate is live in a built Worker (import.meta.env.DEV is false), so
 * requests authenticate the way the app does it: a real `admin_password_hash`
 * row in D1 plus an `admin_session` cookie signed with the Worker's AUTH_SECRET.
 * The plumbing lives in test/helpers/wrangler-admin.mjs.
 *
 * Build first (`npx astro build`, or `npm run test:d1`); this script boots the
 * artifact and never builds it.
 */

const ADMIN_PASSWORD = 'integration-admin-password';
const AUTH_SECRET = 'integration-secret';

/** `?error=` text from a redirect target, or ''. */
/** Gallery rows in display order: pimg_ id + the served image URL. */
function galleryImages(html) {
  return [...html.matchAll(/data-image-id="([^"]+)"[\s\S]*?<img\s+src="([^"]*)"/g)].map(
    ([, id, src]) => ({ id, src }),
  );
}

/** The product's current primary image, as the editor's "Main" tile renders it. */
function primaryImage(html) {
  return /data-thumb=""\s+data-src="([^"]*)"/.exec(html)?.[1] ?? '';
}

/** Hero image behind the storefront product page's first gallery slide. */
function productHero(html) {
  // One image renders a single StoreImage (no id="pi-…"); several render slides
  // with that id. Both use the same square, object-cover hero classes.
  const tags = [...html.matchAll(/<img\b[^>]*>/g)]
    .map((m) => m[0])
    .filter((tag) => /aspect-square/.test(tag) && /object-cover/.test(tag));
  const src = /src="([^"]+)"/.exec(tags[0] ?? '')?.[1];
  return src ? imageKey(src) : '';
}

/** Object key behind a served /images/ URL, so two pages can be compared. */
function imageKey(src) {
  const pathname = new URL(src, 'https://local.invalid').pathname;
  const match = /^\/(?:images\/)?(media\/.*)$/.exec(pathname);
  return match?.[1] ?? '';
}

const PNG_1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A real (tiny) PNG, so upload validation and the dimension reader both run. */
function imageFile(name) {
  return new File([PNG_1x1], name, { type: 'image/png' });
}

/** POST multipart/form-data, the way the create form and the gallery upload do. */
function postMultipart(origin, target, cookie, form) {
  return request(origin, target, { method: 'POST', headers: { origin, cookie }, body: form });
}

/** Library items as the picker sees them: med_ public id, key, and usage state. */
async function mediaLibrary(origin, cookie) {
  const res = await request(origin, '/api/admin/media?limit=48', { headers: { cookie } });
  assert.equal(res.status, 200, `media library answered ${res.status}`);
  return JSON.parse(res.text).media;
}

const steps = [];
async function step(name, fn) {
  await fn();
  steps.push(name);
  console.log(`  ✓ ${name}`);
}

let stateDir = null;
const startedAt = Date.now();

try {
  assertBuiltArtifactIsFresh();

  stateDir = await mkdtemp(path.join(os.tmpdir(), 'minshop-admin-writes.'));
  console.log(`state dir: ${stateDir}`);

  const passwordHash = await seedCleanStore(stateDir, ADMIN_PASSWORD);
  const cookie = await adminCookie({ authSecret: AUTH_SECRET, passwordHash });
  const port = await freePort();

  // ---------------------------------------------------------------- phase 1
  // Committed config: CACHE_ENABLED="false" → nothing is cached, so a content
  // write must not attempt a purge, must not warn, and must never 500.
  const off = await startWorker({ stateDir, port, authSecret: AUTH_SECRET, label: 'cache-off' });
  const OFF_NAME = 'Integration Cache Off';
  const OFF_RENAMED = 'Integration Cache Off Saved';
  let offRow;
  let multiRow;
  let multiImages;

  await step('deploy purge requires its own secret, even when AUTH_SECRET is set', async () => {
    const authorization = await signDeployPurgeAuthorization(AUTH_SECRET, Date.now() / 1000);
    const res = await fetch(`${off.origin}/api/internal/cache-purge`, {
      method: 'POST',
      headers: { authorization, origin: off.origin },
    });
    assert.equal(res.status, 503);
  });

  await step('cache off: create → 303 to /admin/products with no warn', async () => {
    const res = await postForm(off.origin, '/api/admin/products', cookie, {
      name: OFF_NAME,
      price: '12.34',
      stock: '3',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    assert.ok(res.location, 'create answered 303 without a Location header');
    assert.equal(warnCodes(res.location, off.origin).length, 0, `create warned: ${res.location}`);
    assert.equal(
      new URL(res.location, off.origin).pathname,
      '/admin/products',
      `create redirected to ${res.location}`,
    );
  });

  await step('cache off: the product is in the admin list and on the storefront', async () => {
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.equal(list.status, 200, `admin list answered ${list.status}`);
    offRow = requireRow(list.text, OFF_NAME, 'after create');
    assert.ok(
      !list.text.includes('data-admin-warnings'),
      'the admin list rendered a warning banner for a clean create',
    );
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 200, `storefront page answered ${storefront.status}`);
    assert.ok(storefront.text.includes(OFF_NAME), 'the storefront page did not render the product');
  });

  await step('cache off: update → 303 with no warn, change visible', async () => {
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, {
      name: OFF_RENAMED,
      price: '15.00',
      stock: '4',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `update answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `update warned: ${res.location}`);
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.ok(
      list.text.includes(OFF_RENAMED),
      'the renamed product is missing from the admin list',
    );
  });

  await step('cache off: create with one photo stores it in the gallery as primary', async () => {
    const ONE = 'Integration One Photo';
    const fd = new FormData();
    for (const [k, v] of Object.entries({
      name: ONE,
      price: '7.00',
      stock: '2',
      currency: 'usd',
      active: 'on',
    })) {
      fd.set(k, v);
    }
    fd.append('images', imageFile('one.png'));

    const res = await postMultipart(off.origin, '/api/admin/products', cookie, fd);
    assert.equal(res.status, 303, `one-photo create answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `one-photo create warned: ${res.location}`);

    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    const row = requireRow(list.text, ONE, 'after one-photo create');
    const edit = await request(off.origin, `/admin/products/${row.publicId}/edit`, {
      headers: { cookie },
    });
    assert.equal(edit.status, 200, `edit page answered ${edit.status}`);
    const photos = galleryImages(edit.text);
    assert.equal(photos.length, 1, 'the uploaded photo is not in the gallery');
    assert.equal(
      imageKey(primaryImage(edit.text)),
      imageKey(photos[0].src),
      'the only photo did not become the primary',
    );
    const page = await request(off.origin, `/products/${row.slug}`);
    assert.equal(
      productHero(page.text),
      imageKey(photos[0].src),
      'the uploaded photo is not the storefront hero',
    );
  });

  await step('cache off: multiple photos keep upload order and the first is primary', async () => {
    const MULTI = 'Integration Multi Photo';
    const fd = new FormData();
    for (const [k, v] of Object.entries({
      name: MULTI,
      price: '8.00',
      stock: '2',
      currency: 'usd',
      active: 'on',
    })) {
      fd.set(k, v);
    }
    fd.append('images', imageFile('first.png'));
    fd.append('images', imageFile('second.png'));

    const res = await postMultipart(off.origin, '/api/admin/products', cookie, fd);
    assert.equal(res.status, 303, `multi-photo create answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `multi-photo create warned: ${res.location}`);

    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    multiRow = requireRow(list.text, MULTI, 'after multi-photo create');
    const edit = await request(off.origin, `/admin/products/${multiRow.publicId}/edit`, {
      headers: { cookie },
    });
    multiImages = galleryImages(edit.text);
    assert.equal(multiImages.length, 2, 'both uploaded photos are not in the gallery');
    assert.equal(
      imageKey(primaryImage(edit.text)),
      imageKey(multiImages[0].src),
      'the first uploaded photo is not the primary',
    );
  });

  await step('cache off: reordering the gallery moves the primary with it', async () => {
    const [first, second] = multiImages;
    const res = await postForm(off.origin, `/api/admin/products/${multiRow.publicId}/images`, cookie, [
      ['_action', 'reorder'],
      ['order', second.id],
      ['order', first.id],
    ]);
    // Reorder is the fetch path: the endpoint applies the order and answers 204.
    assert.equal(res.status, 204, `reorder answered ${res.status}, expected 204`);

    const edit = await request(off.origin, `/admin/products/${multiRow.publicId}/edit`, {
      headers: { cookie },
    });
    const after = galleryImages(edit.text);
    assert.deepEqual(after.map((i) => i.id), [second.id, first.id], 'the gallery order did not persist');
    assert.equal(
      imageKey(primaryImage(edit.text)),
      imageKey(second.src),
      'the new first photo did not become the primary',
    );
    const page = await request(off.origin, `/products/${multiRow.slug}`);
    assert.equal(
      productHero(page.text),
      imageKey(second.src),
      'the storefront hero did not follow the new primary',
    );
  });

  await step('cache off: make primary, delete, and re-attach keep the library intact', async () => {
    const [first, second] = multiImages; // current display order: [second, first]

    // Promote the second slide back to primary; order becomes [first, second].
    const promoted = await postForm(off.origin, `/api/admin/products/${multiRow.publicId}/images`, cookie, [
      ['_action', 'primary'],
      ['image_id', first.id],
    ]);
    assert.equal(promoted.status, 303, `make-primary answered ${promoted.status}, expected 303`);
    let edit = await request(off.origin, `/admin/products/${multiRow.publicId}/edit`, {
      headers: { cookie },
    });
    assert.deepEqual(
      galleryImages(edit.text).map((i) => i.id),
      [first.id, second.id],
      'make-primary did not move the chosen photo to the front',
    );
    assert.equal(imageKey(primaryImage(edit.text)), imageKey(first.src));

    // Delete the second association. The FILE must stay in the media library.
    const deleted = await postForm(off.origin, `/api/admin/products/${multiRow.publicId}/images`, cookie, [
      ['_action', 'delete'],
      ['image_id', second.id],
    ]);
    assert.equal(deleted.status, 303, `delete answered ${deleted.status}, expected 303`);
    edit = await request(off.origin, `/admin/products/${multiRow.publicId}/edit`, {
      headers: { cookie },
    });
    assert.deepEqual(
      galleryImages(edit.text).map((i) => i.id),
      [first.id],
      'the deleted photo is still in the gallery',
    );
    assert.equal(imageKey(primaryImage(edit.text)), imageKey(first.src));

    const key = imageKey(second.src);
    const library = await mediaLibrary(off.origin, cookie);
    const item = library.find((m) => m.imageKey === key);
    assert.ok(item, 'deleting a gallery row deleted the media-library item');
    assert.match(item.id ?? '', /^med_/, 'the library item has no med_ public id');
    assert.equal(item.inUse, false, 'the deleted photo is still reported as used');

    // Re-attach the library item: it appends after the existing photo.
    const attached = await postForm(off.origin, `/api/admin/products/${multiRow.publicId}/images`, cookie, [
      ['_action', 'attach'],
      ['media_id', item.id],
    ]);
    assert.equal(attached.status, 303, `attach answered ${attached.status}, expected 303`);
    edit = await request(off.origin, `/admin/products/${multiRow.publicId}/edit`, {
      headers: { cookie },
    });
    const restored = galleryImages(edit.text);
    assert.deepEqual(
      restored.map((i) => i.id).slice(0, 1),
      [first.id],
      're-attaching moved the existing primary',
    );
    assert.equal(restored.length, 2, 'the re-attached library item is missing');
    assert.equal(imageKey(primaryImage(edit.text)), imageKey(first.src), 'the primary changed on attach');
  });

  await step('cache off: content fields save and render on the storefront', async () => {
    // The four phase-3 content fields, posted the way the admin form posts
    // them: aligned spec_name/spec_value pairs plus plain textareas.
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, [
      ['name', OFF_RENAMED],
      ['description', OFF_RENAMED + ' long description.'],
      ['short_description', 'Blue-green stones on a warm woven cord.'],
      ['tags', 'Turquoise\nCotton Cord\nHandwoven'],

      ['specs_editor', '1'],
      ['spec_name', 'Item Type'],
      ['spec_value', 'Bracelet'],
      ['spec_name', 'Material'],
      ['spec_value', 'Turquoise, Cotton Cord'],
      ['design_story', 'Inspired by a **still lake**. <script>alert(1)</script>'],
      ['price', '15.00'],
      ['stock', '4'],
      ['currency', 'usd'],
      ['active', 'on'],
    ]);
    assert.equal(res.status, 303, `content update answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `content update warned: ${res.location}`);
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 200, `storefront answered ${storefront.status}`);
    assert.ok(
      storefront.text.includes('Blue-green stones on a warm woven cord.'),
      'the short description is not on the product page',
    );
    assert.ok(storefront.text.includes('>Turquoise<'), 'the material tag chip did not render');
    assert.ok(storefront.text.includes('>Handwoven<'), 'the second tag chip did not render');
    assert.ok(storefront.text.includes('Item Type'), 'the spec name did not render');
    assert.ok(storefront.text.includes('Turquoise, Cotton Cord'), 'the spec value did not render');
    assert.ok(
      storefront.text.includes('<strong>still lake</strong>'),
      'the design story markdown did not render',
    );
    // html:false is the whole safety model — authored script must be TEXT.
    assert.ok(
      storefront.text.includes('&lt;script&gt;'),
      'the raw HTML in the design story was not escaped',
    );
    assert.ok(
      !storefront.text.includes('<script>alert(1)'),
      'the design story leaked executable markup',
    );
    // The long description is untouched and still on the page exactly once —
    // adding content blocks must not duplicate or drop it.
    assert.ok(
      storefront.text.includes(OFF_RENAMED + ' long description.'),
      'the original description vanished after the content edit',
    );
  });

  await step('cache off: saving with prefilled fields round-trips them unchanged', async () => {
    // What the merchant's browser does on an ordinary edit: every textarea
    // submits what the form prefilled, so nothing the merchant did not touch
    // changes.
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, [
      ['name', OFF_RENAMED],
      ['description', OFF_RENAMED + ' long description.'],
      ['short_description', 'Blue-green stones on a warm woven cord.'],
      ['tags', 'Turquoise, Cotton Cord, Handwoven'],

      ['specs_editor', '1'],
      ['spec_name', 'Item Type'],
      ['spec_value', 'Bracelet'],
      ['spec_name', 'Material'],
      ['spec_value', 'Turquoise, Cotton Cord'],
      ['design_story', 'Inspired by a **still lake**.'],
      ['price', '16.00'],
      ['stock', '5'],
      ['currency', 'usd'],
      ['active', 'on'],
    ]);
    assert.equal(res.status, 303, `re-save answered ${res.status}, expected 303`);
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(
      storefront.text.includes('<strong>still lake</strong>'),
      'the design story was lost on an unrelated save',
    );
    assert.ok(
      storefront.text.includes(OFF_RENAMED + ' long description.'),
      'the description was lost on an unrelated save',
    );
    // The tags re-parsed from the comma form and are still two→three chips.
    assert.ok(storefront.text.includes('>Cotton Cord<'), 'the tags were lost on re-save');
  });

  await step('cache off: a partial update keeps omitted content', async () => {
    // Omitted fields retain their stored values.
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, [
      ['name', OFF_RENAMED],
      ['description', OFF_RENAMED + ' long description.'],
      ['price', '16.00'],
      ['stock', '5'],
      ['currency', 'usd'],
      ['active', 'on'],
    ]);
    assert.equal(res.status, 303, `partial update answered ${res.status}, expected 303`);
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(
      storefront.text.includes('Blue-green stones on a warm woven cord.'),
      'the short description was wiped by a request that did not submit it',
    );
    assert.ok(
      storefront.text.includes('>Cotton Cord<'),
      'the tags were wiped by a request that did not submit them',
    );
    assert.ok(
      storefront.text.includes('Item Type'),
      'the specs were wiped by a request that did not submit them',
    );
    assert.ok(
      storefront.text.includes('<strong>still lake</strong>'),
      'the design story was wiped by a request that did not submit it',
    );
  });

  await step('cache off: clearing the new fields leaves the old description alone', async () => {
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, [
      ['name', OFF_RENAMED],
      ['description', OFF_RENAMED + ' long description.'],
      ['specs_editor', '1'],
      ['short_description', ''],
      ['tags', ''],
      ['design_story', ''],
      ['price', '16.00'],
      ['stock', '5'],
      ['currency', 'usd'],
      ['active', 'on'],
    ]);
    assert.equal(res.status, 303, `clear answered ${res.status}, expected 303`);
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(
      !storefront.text.includes('Blue-green stones on a warm woven cord.'),
      'the cleared short description is still on the page',
    );
    assert.ok(!storefront.text.includes('product-tags'), 'the empty tag row still rendered');
    assert.ok(!storefront.text.includes('spec-list'), 'the empty specs disclosure still rendered');
    assert.ok(
      !storefront.text.includes('About the design'),
      'the cleared design story disclosure still rendered',
    );
    assert.ok(
      storefront.text.includes(OFF_RENAMED + ' long description.'),
      'clearing the new fields damaged the original description',
    );
  });

  await step('cache off: store-wide trust cards and FAQ save and render on a product page', async () => {
    const res = await postForm(off.origin, '/admin/product-assurance', cookie, [
      ['trustEnabled', 'on'],
      ['trustTitle', 'Integration assurance'],
      ['trust0_icon', 'shipping'],
      ['trust0_title', 'Integration trust A'],
      ['trust0_body', 'A delivery note the merchant wrote.'],
      ['trust1_icon', 'care'],
      ['trust1_title', 'Integration trust B'],
      ['trust1_body', 'A care note the merchant wrote.'],
      ['faqEnabled', 'on'],
      ['faqTitle', 'Integration FAQ'],
      ['faq0_question', 'Integration question A?'],
      ['faq0_answer', 'Shared **answer** text.'],
      ['faq1_question', 'Integration question B?'],
      ['faq1_answer', 'Second answer.'],
    ]);
    assert.equal(res.status, 303, `assurance save answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `assurance save warned: ${res.location}`);
    const target = new URL(res.location, off.origin);
    assert.equal(target.pathname, '/admin/product-assurance', `redirected to ${res.location}`);
    assert.equal(target.searchParams.get('saved'), '1', 'the redirect is missing saved=1');

    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 200, `storefront answered ${storefront.status}`);
    assert.ok(storefront.text.includes('Integration assurance'), 'the trust heading did not render');
    assert.ok(storefront.text.includes('Integration trust A'), 'the first trust card did not render');
    assert.ok(storefront.text.includes('Integration trust B'), 'the second trust card did not render');
    assert.ok(
      storefront.text.indexOf('Integration trust A') < storefront.text.indexOf('Integration trust B'),
      'the trust cards did not keep their saved order',
    );
    assert.ok(storefront.text.includes('Integration question A?'), 'the first FAQ question did not render');
    assert.ok(storefront.text.includes('Integration question B?'), 'the second FAQ question did not render');
    assert.ok(
      storefront.text.indexOf('Integration question A?') < storefront.text.indexOf('Integration question B?'),
      'the FAQ did not keep its saved order',
    );
    // Markdown renders inside the sanitized boundary.
    assert.ok(storefront.text.includes('<strong>answer</strong>'), 'the FAQ markdown answer did not render');
    // Native disclosure, first item open, no scripted accordion. Scope the
    // "no aria-expanded" check to the FAQ itself: the shared header now carries
    // an enhanced search disclosure (and its inline script mentions the
    // attribute), which says nothing about how the FAQ toggles.
    assert.ok(/<details class="faq-item" open/.test(storefront.text), 'the first FAQ item is not open by default');
    const faqStart = storefront.text.indexOf('class="product-faq"');
    const faqEnd = faqStart === -1 ? -1 : storefront.text.indexOf('</section>', faqStart);
    const faqHtml = faqStart === -1 || faqEnd === -1 ? '' : storefront.text.slice(faqStart, faqEnd);
    assert.ok(faqHtml.length > 0, 'the FAQ section did not render');
    assert.ok(!faqHtml.includes('aria-expanded'), 'the FAQ relies on a scripted accordion state');
    // Order: trust cards before the FAQ, both after the purchase area.
    assert.ok(
      storefront.text.indexOf('class="product-trust"') < storefront.text.indexOf('class="product-faq"'),
      'the trust section is not before the FAQ',
    );
  });

  await step('cache off: reopening the editor keeps the content and its order', async () => {
    const page = await request(off.origin, '/admin/product-assurance', { headers: { cookie } });
    assert.equal(page.status, 200, `assurance editor answered ${page.status}`);
    assert.ok(page.text.includes('value="Integration assurance"'), 'the trust title was not prefilled');
    assert.ok(page.text.includes('value="Integration trust A"'), 'the first trust card was not prefilled');
    assert.ok(
      page.text.indexOf('value="Integration trust A"') < page.text.indexOf('value="Integration trust B"'),
      'the prefilled trust cards lost their order',
    );
    assert.ok(page.text.includes('Integration question A?'), 'the first FAQ question was not prefilled');
    assert.ok(page.text.includes('Shared **answer** text.'), 'the FAQ answer source was not prefilled');
  });

  await step('cache off: the two sections switch off independently', async () => {
    // Keep the trust cards, blank every FAQ row and clear the FAQ switch.
    const res = await postForm(off.origin, '/admin/product-assurance', cookie, [
      ['trustEnabled', 'on'],
      ['trustTitle', 'Integration assurance'],
      ['trust0_icon', 'shipping'],
      ['trust0_title', 'Integration trust A'],
      ['trust0_body', 'A delivery note the merchant wrote.'],
      ['trust1_icon', 'care'],
      ['trust1_title', 'Integration trust B'],
      ['trust1_body', 'A care note the merchant wrote.'],
    ]);
    assert.equal(res.status, 303, `trust-only save answered ${res.status}, expected 303`);

    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(storefront.text.includes('class="product-trust"'), 'the trust cards disappeared');
    assert.ok(storefront.text.includes('Integration trust A'), 'the trust card text disappeared');
    assert.ok(!storefront.text.includes('class="product-faq"'), 'the disabled FAQ still rendered');
    assert.ok(!storefront.text.includes('Integration question A?'), 'the cleared FAQ question still rendered');
  });

  await step('cache off: clearing every row hides both sections', async () => {
    const res = await postForm(off.origin, '/admin/product-assurance', cookie, {
      _action: 'save',
    });
    assert.equal(res.status, 303, `blank save answered ${res.status}, expected 303`);

    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(!storefront.text.includes('class="product-trust"'), 'the cleared trust section still rendered');
    assert.ok(!storefront.text.includes('class="product-faq"'), 'the cleared FAQ still rendered');
    assert.ok(!storefront.text.includes('Integration assurance'), 'the cleared heading still rendered');
  });

  await step('cache off: a half-filled FAQ row is refused and does not replace the saved config', async () => {
    const res = await postForm(off.origin, '/admin/product-assurance', cookie, [
      ['trustEnabled', 'on'],
      ['trustTitle', 'Refused save'],
      ['trust0_icon', 'shipping'],
      ['trust0_title', 'Refused trust card'],
      ['faqEnabled', 'on'],
      ['faq0_question', 'A question with no answer'],
    ]);
    assert.equal(res.status, 200, `invalid assurance save answered ${res.status}, expected the form back`);
    assert.ok(
      res.text.includes('Add an answer to this question, or clear the whole row.'),
      'the invalid row was not explained',
    );

    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.ok(!storefront.text.includes('Refused trust card'), 'an invalid save reached the storefront');
    assert.ok(!storefront.text.includes('class="product-trust"'), 'an invalid save created a trust section');
  });

  await step('cache off: delete → 303 with no warn and the product is gone', async () => {
    const res = await postForm(off.origin, `/api/admin/products/${offRow.publicId}`, cookie, {
      _action: 'delete',
    });
    assert.equal(res.status, 303, `delete answered ${res.status}, expected 303`);
    assert.equal(warnCodes(res.location, off.origin).length, 0, `delete warned: ${res.location}`);
    const list = await request(off.origin, '/admin/products', { headers: { cookie } });
    assert.ok(!list.text.includes(OFF_RENAMED), 'the deleted product is still in the admin list');
    const storefront = await request(off.origin, `/products/${offRow.slug}`);
    assert.equal(storefront.status, 404, `deleted product storefront answered ${storefront.status}`);
  });

  await step('cache off: no workers_cache_purge_failed line was logged', async () => {
    const lines = await purgeFailureLines(off.logPath);
    assert.deepEqual(
      lines,
      [],
      `caching is off, so no purge should have been attempted, but the log has ${lines.length}`,
    );
    assert.ok(
      !readFileSync(off.logPath, 'utf8').includes('workers_cache_purge_failed'),
      'the worker log mentions workers_cache_purge_failed while caching is off',
    );
  });

  await stopWorker();

  // ---------------------------------------------------------------- phase 2
  // CACHE_ENABLED=true: the Worker believes responses are cached, but this
  // runtime has no purge plane. The write still commits — which is the whole
  // point — and the merchant is told only that the cache is stale.
  const on = await startWorker({
    stateDir,
    port,
    authSecret: AUTH_SECRET,
    cacheEnabled: true,
    label: 'cache-on',
  });
  const ON_NAME = 'Integration Cache On';
  const ON_RENAMED = 'Integration Cache On Saved';
  const BANNER_NAME = 'Integration Cache On Banner';
  let onRow;

  await step('cache on: create → 303 carrying warn=cache-not-refreshed', async () => {
    const res = await postForm(on.origin, '/api/admin/products', cookie, {
      name: ON_NAME,
      price: '9.99',
      stock: '2',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    assert.ok(res.location, 'create answered 303 without a Location header');
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `create Location was ${res.location}`,
    );
    assert.ok(
      new URL(res.location, on.origin).pathname.startsWith('/admin/products'),
      `create redirected to ${res.location}`,
    );
  });

  await step('cache on: the create COMMITTED — product listed and live', async () => {
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.equal(list.status, 200, `admin list answered ${list.status}`);
    onRow = requireRow(list.text, ON_NAME, 'after cache-on create');
    const storefront = await request(on.origin, `/products/${onRow.slug}`);
    assert.equal(
      storefront.status,
      200,
      `the product was announced as saved but its storefront page answered ${storefront.status}`,
    );
  });

  await step('cache on: saving the assurance warns that the cache was not cleared, and still commits', async () => {
    const res = await postForm(on.origin, '/admin/product-assurance', cookie, [
      ['trustEnabled', 'on'],
      ['trustTitle', 'Cache-on assurance'],
      ['trust0_icon', 'service'],
      ['trust0_title', 'Cache-on trust card'],
      ['faqEnabled', 'on'],
      ['faqTitle', 'Cache-on FAQ'],
      ['faq0_question', 'Is this cached?'],
      ['faq0_answer', 'The DB write commits; only the purge failed.'],
    ]);
    assert.equal(res.status, 303, `assurance save answered ${res.status}, expected 303`);
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `assurance save Location was ${res.location}`,
    );

    // The write is committed even though the purge failed: the storefront shows
    // it, and the merchant was warned about the cached copy instead of a 500.
    const storefront = await request(on.origin, `/products/${onRow.slug}`);
    assert.equal(storefront.status, 200, `storefront answered ${storefront.status}`);
    assert.ok(storefront.text.includes('Cache-on trust card'), 'the committed trust card is not on the page');
    assert.ok(storefront.text.includes('Is this cached?'), 'the committed FAQ is not on the page');
  });

  await step('cache on: the redirect target explains the cache was not cleared', async () => {
    const res = await postForm(on.origin, '/api/admin/products', cookie, {
      name: BANNER_NAME,
      price: '1.00',
      stock: '1',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `create answered ${res.status}, expected 303`);
    const target = new URL(res.location, on.origin);
    assert.deepEqual(warnCodes(res.location, on.origin), ['cache-not-refreshed']);

    const page = await request(on.origin, `${target.pathname}${target.search}`, {
      headers: { cookie },
    });
    assert.equal(page.status, 200, `the warning page answered ${page.status}`);
    assert.ok(page.text.includes('data-admin-warnings'), 'the banner attribute is missing');
    assert.ok(page.text.includes('role="alert"'), 'the banner is not an alert');
    assert.ok(
      page.text.includes('Saved, but the storefront cache was not cleared'),
      'the banner does not say the cache was not cleared',
    );
    assert.ok(
      page.text.includes('cached copy of the storefront'),
      'the banner does not explain what shoppers will keep seeing',
    );
    assert.ok(
      page.text.includes('Do not save this again'),
      'the banner does not tell the merchant to stop re-saving',
    );

    // Leave no banner fixture behind.
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    const extra = requireRow(list.text, BANNER_NAME, 'banner fixture cleanup');
    await postForm(on.origin, `/api/admin/products/${extra.publicId}`, cookie, {
      _action: 'delete',
    });
  });

  await step('cache on: update → 303 carrying warn=cache-not-refreshed', async () => {
    const res = await postForm(on.origin, `/api/admin/products/${onRow.publicId}`, cookie, {
      name: ON_RENAMED,
      price: '11.50',
      stock: '5',
      currency: 'usd',
      active: 'on',
    });
    assert.equal(res.status, 303, `update answered ${res.status}, expected 303`);
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `update Location was ${res.location}`,
    );
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.ok(
      list.text.includes(ON_RENAMED),
      'the update was announced with only a cache warning, but the rename did not land',
    );
  });

  await step('cache on: delete → 303 carrying warn=cache-not-refreshed and it is gone', async () => {
    const res = await postForm(on.origin, `/api/admin/products/${onRow.publicId}`, cookie, {
      _action: 'delete',
    });
    assert.equal(res.status, 303, `delete answered ${res.status}, expected 303`);
    assert.deepEqual(
      warnCodes(res.location, on.origin),
      ['cache-not-refreshed'],
      `delete Location was ${res.location}`,
    );
    const list = await request(on.origin, '/admin/products', { headers: { cookie } });
    assert.ok(!list.text.includes(ON_RENAMED), 'the delete warned but the product is still listed');
    const storefront = await request(on.origin, `/products/${onRow.slug}`);
    assert.equal(storefront.status, 404, `deleted product storefront answered ${storefront.status}`);
  });

  await step('cache on: a structured workers_cache_purge_failed line was logged', async () => {
    const lines = await purgeFailureLines(on.logPath);
    assert.ok(
      lines.length > 0,
      'caching is on and the purge API is absent locally, but no workers_cache_purge_failed line was logged',
    );
    for (const line of lines) {
      assert.equal(line.event, 'workers_cache_purge_failed', 'unexpected event name in the log');
      assert.equal(typeof line.mode, 'string', 'the log line has no `mode` field');
      assert.ok(line.mode.length > 0, 'the log line has an empty `mode` field');
      assert.ok('errors' in line, 'the log line carries no `errors` detail');
    }
  });

  // ------------------------------------------------------------- both phases
  await step('no response in either phase was a 500', async () => {
    const failures = observed.filter((entry) => entry.status >= 500);
    assert.equal(
      failures.length,
      0,
      `server errors: ${failures.map((f) => `${f.method} ${f.path} → ${f.status}`).join(', ')}`,
    );
    assert.ok(observed.length > 10, `only ${observed.length} responses were observed`);
  });

  console.log(
    `\nAdmin write integration passed: ${steps.length} checks, ${observed.length} HTTP responses, ` +
      `${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
  );
} catch (error) {
  console.error(`\nAdmin write integration FAILED: ${error.message}`);
  dumpLogs();
  process.exitCode = 1;
} finally {
  await stopWorker();
  if (stateDir) await rm(stateDir, { recursive: true, force: true });
}
