import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductDetail from '../../src/design/ProductDetail.astro';
import AltProductDetail from './fixtures/product-detail/AltProductDetail.astro';
import ProductPurchaseForm from '../../src/features/storefront/controls/ProductPurchaseForm.astro';
import ProductGallery from '../../src/features/storefront/controls/ProductGallery.astro';
import type {
  ProductDetailModel,
  ProductPurchaseModel,
  StorefrontGalleryImage,
  StorefrontImage,
} from '../../src/features/storefront/models';

const image = (src: string, alt = 'Sample'): StorefrontImage => ({
  src,
  alt,
  priority: false,
});

const galleryImage = (anchor: string): StorefrontGalleryImage => ({
  anchor,
  hero: { ...image(`/images/${anchor}.jpg`), priority: false },
  full: { ...image(`/images/${anchor}-full.jpg`), priority: false },
  thumbnail: { ...image(`/images/${anchor}-thumb.jpg`, ''), priority: false },
});

/** Frames as the loader builds them: the first is the LCP candidate. */
const galleryFrames = (...anchors: string[]): StorefrontGalleryImage[] =>
  anchors.map((anchor, index) => {
    const frame = galleryImage(anchor);
    return { ...frame, hero: { ...frame.hero, priority: index === 0 } };
  });

const purchase = (overrides: Partial<ProductPurchaseModel> = {}): ProductPurchaseModel => ({
  productId: 'prod_k7m2qx8vn6',
  cartAction: '/api/cart',
  expressAction: '/express',
  hasOptions: false,
  soldOut: false,
  showAddToCart: true,
  showBuyNow: true,
  variantLabel: null,
  variants: [],
  extras: [],
  maxQty: 99,
  noteMaxLength: 300,
  ...overrides,
});

const withOptions = (overrides: Partial<ProductPurchaseModel> = {}) =>
  purchase({
    hasOptions: true,
    variantLabel: 'Size',
    variants: [
      {
        id: 'var_aaaaaaaaaa',
        label: 'Small',
        formattedPrice: '$24.00',
        priceCents: 2400,
        soldOut: false,
        defaultSelected: true,
        imageAnchor: 'pimg_front0001',
      },
      {
        id: 'var_bbbbbbbbbb',
        label: 'Large',
        formattedPrice: '$29.00',
        priceCents: 2900,
        soldOut: true,
        defaultSelected: false,
        imageAnchor: '',
      },
    ],
    extras: [
      {
        id: 'xtra_cccccccccc',
        label: 'Gift wrap',
        formattedPriceDelta: '$5.00',
        priceDeltaCents: 500,
      },
    ],
    ...overrides,
  });

const detail = (overrides: Partial<ProductDetailModel> = {}): ProductDetailModel => ({
  id: 'prod_k7m2qx8vn6',
  slug: 'test-piece',
  name: 'Sample Tee',
  description: 'A shirt.',
  descriptionHtml: '<p>A shirt.</p>',
  formattedPrice: '$24.00',
  priceCents: 2400,
  currency: 'usd',
  priceVaries: false,
  soldOut: false,
  lowStock: false,
  digitalDelivery: false,
  categories: [{ text: 'Apparel', href: '/categories/apparel' }],
  images: [],
  heroImage: { ...image('/images/tee.jpg'), priority: true },
  related: [],
  backHref: '/',
  error: null,
  ...overrides,
});

const render = async (component: unknown, props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  // No request, no locals: the detail page renders from its models alone.
  return container.renderToString(component as never, { props });
};

describe('the purchase form', () => {
  it('submits public IDs, never row IDs', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('name="product_id" value="prod_k7m2qx8vn6"');
    expect(html).toContain('value="var_aaaaaaaaaa"');
    expect(html).toContain('value="xtra_cccccccccc"');
    // Scoped to the identifier fields: the quantity field legitimately holds a
    // number (it defaults to 1) and is not an identifier.
    for (const field of ['product_id', 'variant_id', 'extra']) {
      const tags = html.match(new RegExp(`<input[^>]*name="${field}"[^>]*>`, 'g')) ?? [];
      expect(tags.length, field).toBeGreaterThan(0);
      for (const tag of tags) expect(tag, field).not.toMatch(/value="\d+"/);
    }
  });

  it('keeps the field names the cart API parses', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('name="_action" value="add"');
    expect(html).toContain('name="variant_id"');
    expect(html).toContain('name="extra"');
    expect(html).toContain('action="/api/cart"');
  });

  it('marks buy-now with data-fullpage so the drawer does not capture it', async () => {
    // Without this the shell's cart script intercepts the submit and opens the
    // drawer instead of navigating to /express. Nothing errors; buy-now just
    // silently stops working.
    const options = await render(ProductPurchaseForm, { model: withOptions() });

    expect(options).toContain('data-fullpage');
    expect(options).toContain('formaction="/express"');
    // A POST, not a GET: the item note must travel in a body, never in a URL.
    expect(options).toContain('formmethod="POST"');
    expect(options).not.toContain('formmethod="GET"');
  });

  it('makes a sold-out variant unselectable but still visible', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).toContain('disabled');
    expect(html).toContain('Large');
  });

  it('renders the model-selected variant checked and required', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });
    // Read the actual radio elements rather than a window around the value:
    // attribute order is the renderer's business, not the contract's.
    const radios = html.match(/<input[^>]*name="variant_id"[^>]*>/g) ?? [];
    const selected = radios.find((tag) => tag.includes('var_aaaaaaaaaa'));
    const soldOut = radios.find((tag) => tag.includes('var_bbbbbbbbbb'));

    expect(radios).toHaveLength(2);
    expect(selected).toContain('checked');
    expect(selected).toContain('required');
    // The sold-out one must not be pre-selected, or the form submits an
    // unpurchasable option by default.
    expect(soldOut).not.toContain('checked');
    expect(soldOut).toContain('disabled');
  });

  it('loader does not silently pre-select a size; guide icon is wired', async () => {
    const { readFileSync } = await import('node:fs');
    const loader = readFileSync('src/features/storefront/productDetail.ts', 'utf8');
    expect(loader).not.toContain('firstInStockIndex');
    expect(loader).toContain('defaultSelected: index === requestedVariantIndex');
    const detailPage = readFileSync('src/design/ProductDetail.astro', 'utf8');
    expect(detailPage).toContain("sizeGuideHref={hasJewelrySizeGuide ? '#size-guide' : undefined}");
  });

  it('renders no purchase controls at all when sold out', async () => {
    const plain = await render(ProductPurchaseForm, { model: purchase({ soldOut: true }) });
    const options = await render(ProductPurchaseForm, { model: withOptions({ soldOut: true }) });

    expect(plain).not.toContain('action="/express"');
    expect(plain).not.toContain('<button');
    expect(plain).not.toContain('<form');
    expect(options).not.toContain('data-fullpage');
    // The options form still shows which choices are gone, but nothing in it can
    // start a purchase: no quantity, no note, no button to press.
    expect(options).not.toContain('<button');
    expect(options).not.toContain('name="qty"');
    expect(options).not.toContain('name="item_note"');
    expect(options).not.toContain('_action');
  });

  it('drops add-to-cart when the store is browse-only but keeps buy-now', async () => {
    // Buy now goes through /express, which skips the cart, so switching the
    // cart off must not take instant purchase with it.
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: false, showBuyNow: true }),
    });

    expect(html).not.toContain('action="/api/cart"');
    expect(html).toContain('action="/express"');
  });

  it('drops buy-now when no rail can take money', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: true, showBuyNow: false }),
    });

    expect(html).toContain('action="/api/cart"');
    expect(html).not.toContain('action="/express"');
  });

  it('renders nothing when both paths are off', async () => {
    const html = await render(ProductPurchaseForm, {
      model: purchase({ showAddToCart: false, showBuyNow: false }),
    });

    expect(html).not.toContain('<form');
  });

  it('never publishes a stock count', async () => {
    const html = await render(ProductPurchaseForm, { model: withOptions() });

    expect(html).not.toMatch(/data-stock=/);
    expect(html).not.toMatch(/\b\d+ (left|remaining|in stock)\b/i);
  });

  it('is ONE form for the whole purchase block, options or not', async () => {
    // Add to cart and Buy now share the chosen variant, add-ons, quantity, and
    // note, so the two buttons can never disagree about the order.
    for (const model of [purchase(), withOptions()]) {
      const html = await render(ProductPurchaseForm, { model });
      expect(html.match(/<form/g)).toHaveLength(1);
      expect(html).toMatch(/<form[^>]*method="POST"/);
      expect(html.match(/name="qty"/g)).toHaveLength(1);
      expect(html.match(/name="item_note"/g)).toHaveLength(1);
      // Both buttons live inside that one form.
      expect(html.indexOf('Add to cart')).toBeGreaterThan(html.indexOf('<form'));
      expect(html.indexOf('Buy now')).toBeGreaterThan(html.indexOf('<form'));
    }
  });

  describe('quantity', () => {
    const qtyField = (html: string) => html.match(/<input[^>]*name="qty"[^>]*>/)?.[0] ?? '';

    it('starts at 1 as a plain number field, usable with no script', async () => {
      for (const model of [purchase(), withOptions()]) {
        const html = await render(ProductPurchaseForm, { model });
        const field = qtyField(html);
        expect(field).toContain('type="number"');
        expect(field).toContain('value="1"');
        expect(field).toContain('step="1"');
        expect(field).toContain('required');
        // A real label, not a placeholder: the field must say what it is.
        expect(html).toMatch(/<label[^>]*for="qty"[^>]*>/);
      }
    });

    it('is bounded 1 … the model’s maximum, so the cart rule has one source', async () => {
      expect(qtyField(await render(ProductPurchaseForm, { model: purchase() }))).toContain('max="99"');
      expect(qtyField(await render(ProductPurchaseForm, { model: purchase({ maxQty: 7 }) }))).toContain('max="7"');
      expect(qtyField(await render(ProductPurchaseForm, { model: purchase() }))).toContain('min="1"');
    });

    it('hides the − / + steppers until script runs, so there are no dead buttons', async () => {
      const html = await render(ProductPurchaseForm, { model: purchase() });
      const steppers = html.match(/<button[^>]*data-qty-step[^>]*>/g) ?? [];
      expect(steppers.map((tag) => tag.match(/data-qty-step="([^"]+)"/)?.[1])).toEqual(['-1', '1']);
      for (const button of steppers) {
        // Never a submit button: a step must not add to the cart.
        expect(button).toContain('type="button"');
        expect(button).toContain('hidden');
        // Glyph-only buttons need an accessible name.
        expect(button).toMatch(/aria-label="[^"]+"/);
      }
    });

    it('sits inside the form, before the buttons', async () => {
      const html = await render(ProductPurchaseForm, { model: purchase() });
      const qty = html.indexOf('name="qty"');
      expect(qty).toBeGreaterThan(html.indexOf('<form'));
      expect(qty).toBeLessThan(html.indexOf('Add to cart'));
      expect(qty).toBeLessThan(html.indexOf('Buy now'));
    });
  });

  describe('the item note', () => {
    const noteTag = (html: string) => html.match(/<textarea[^>]*name="item_note"[^>]*>/)?.[0] ?? '';

    it('is an optional plain-text field in a collapsible disclosure, closed by default', async () => {
      const html = await render(ProductPurchaseForm, { model: purchase() });
      expect(html).toMatch(/<details[^>]*data-item-note(?![^>]*\sopen=)[^>]*>/);
      expect(html).toMatch(/<summary[\s>]/);
      expect(noteTag(html)).toContain('maxlength="300"');
      expect(noteTag(html)).not.toContain('required');
      expect(html).toMatch(/<label[^>]*for="item-note"[^>]*>/);
      expect(html).toMatch(/Add a note for this item/);
    });

    it('takes its length limit from the model, and says it is optional', async () => {
      const html = await render(ProductPurchaseForm, { model: purchase({ noteMaxLength: 80 }) });
      expect(noteTag(html)).toContain('maxlength="80"');
      expect(html).toContain('Optional');
    });

    it('is plainly a note for THIS item, not the order note', async () => {
      const html = await render(ProductPurchaseForm, { model: purchase() });
      expect(html).not.toMatch(/name="order_note"/);
      // Points delivery instructions at the order note so the two are not confused.
      expect(html).toContain('order note');
    });

    it('stays closed when the pre-selected option is an ordinary size', async () => {
      const html = await render(ProductPurchaseForm, { model: withOptions() });
      expect(html).toMatch(/<details[^>]*data-item-note(?![^>]*\sopen=)[^>]*>/);
    });
  });

  describe('the wrist size for a custom option', () => {
    const customize = {
      id: 'var_custom0000',
      label: 'Customize',
      formattedPrice: '$29.00',
      priceCents: 2900,
      soldOut: false,
      defaultSelected: true,
      imageAnchor: '',
      customSize: true,
    };
    const customModel = () =>
      withOptions({
        variants: [{ ...withOptions().variants[0]!, defaultSelected: false }, customize],
      });

    it('gets its OWN measurement field, not the item note', async () => {
      const html = await render(ProductPurchaseForm, { model: customModel() });
      const sizeInput = html.match(/<input[^>]*name="custom_size"[^>]*>/)?.[0] ?? '';
      expect(sizeInput).toContain('type="text"');
      expect(sizeInput).toContain('inputmode="decimal"');
      expect(html).toMatch(/<select[^>]*name="custom_size_unit"[^>]*>/);
      expect(html).toContain('value="cm"');
      expect(html).toContain('value="in"');
      expect(html).toMatch(/<label[^>]*for="wrist-size"[^>]*>/);
      expect(html).toContain('Wrist size');
      // The option points AT that field; the note no longer stands in for a size.
      expect(html).toContain('enter your size below');
      expect(html).not.toContain('Note your size in the item note');
      expect(html).not.toMatch(/data-label-size=/);
    });

    it('is not rendered for a product whose sizes are all ordinary', async () => {
      const html = await render(ProductPurchaseForm, { model: withOptions() });
      expect(html).not.toContain('name="custom_size"');
      expect(html).not.toContain('[data-wrist-size]');
    });

    it('sits inside the form, before the quantity and the buttons', async () => {
      const html = await render(ProductPurchaseForm, { model: customModel() });
      const size = html.indexOf('name="custom_size"');
      expect(size).toBeGreaterThan(html.indexOf('<form'));
      expect(size).toBeLessThan(html.indexOf('name="qty"'));
      expect(size).toBeLessThan(html.indexOf('Add to cart'));
    });
  });
});

describe('the product gallery', () => {
  it('gives only the first frame LCP treatment', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two', 'pimg_three'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    const frames = html.match(/<img[^>]*id="pi-[^"]*"[^>]*>/g) ?? [];
    expect(frames).toHaveLength(3);
    expect(frames[0]).toContain('loading="eager"');
    expect(frames[0]).toContain('fetchpriority="high"');
    expect(frames[1]).toContain('loading="lazy"');
    expect(frames[2]).toContain('loading="lazy"');
    // The lightbox slides are lazy too, and are NOT the LCP frame.
    expect(html.match(/data-gallery-lightbox-slide/g)).toHaveLength(3);
  });

  it('never fades the LCP frame', async () => {
    // An opacity:0 element is not a valid LCP candidate, so fading the eager
    // frame holds the paint back until load and undoes the head start.
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });
    const frames = html.match(/<img[^>]*id="pi-[^"]*"[^>]*>/g) ?? [];

    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain('loading="eager"');
    expect(frames[0]).not.toContain('data-image-fade');
    expect(frames[1]).toContain('loading="lazy"');
    expect(frames[1]).toContain('data-image-fade');
  });

  it('anchors each frame so variants can target it', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).toContain('id="pi-pimg_one"');
    expect(html).toContain('id="pi-pimg_two"');
    expect(html).toContain('data-hero-track');
  });

  it('falls back to a single hero when there is nothing to scroll', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_only')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toContain('data-hero-track');
    expect(html).toContain('/images/tee.jpg');
  });

  it('publishes no storage keys or row IDs in its anchors', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_one')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toMatch(/id="pi-\d+"/);
  });

  it('keeps the plain grid when the design does not opt into the carousel', async () => {
    // The carousel is opt-in: a design that never sets the prop must keep the
    // exact markup it had before this feature (2-column grid, no dot controls).
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two', 'pimg_three'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });

    expect(html).not.toContain('data-gallery-carousel');
    expect(html).not.toContain('data-gallery-dot');
    expect(html).not.toContain('data-gallery-slide');
    expect(html).toContain('grid-cols-2');
  });

  it('carousel: one scroll frame per image plus one labelled position dot each', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two', 'pimg_three'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
      carousel: true,
      galleryLabel: 'Product images',
      goToLabel: 'Show image',
    });

    expect(html).toContain('data-gallery-carousel');
    expect(html).toContain('aria-roledescription="carousel"');
    expect(html).toContain('aria-label="Product images"');
    // One slide per frame, each labelled with its position.
    expect(html.match(/data-gallery-slide/g)).toHaveLength(3);
    expect(html).toContain('aria-label="1 / 3"');
    expect(html).toContain('aria-label="3 / 3"');
    // One dot per frame, each an anchor to its frame (works without script).
    const dots = html.match(/<a[^>]*data-gallery-dot[^>]*>/g) ?? [];
    expect(dots).toHaveLength(3);
    expect(dots[0]).toContain('href="#pi-pimg_one"');
    expect(dots[1]).toContain('href="#pi-pimg_two"');
    expect(dots[2]).toContain('href="#pi-pimg_three"');
    expect(dots[0]).toContain('aria-label="Show image 1 / 3"');
    expect(dots[0]).toContain('aria-current="true"');
    expect(dots[1]).not.toContain('aria-current');
    // Focusable scroll track: keyboard users can scroll it without a pointer.
    expect(html).toMatch(/data-hero-track[^>]*tabindex="0"/);
    // The anchors the variant selector resolves are still on the images.
    expect(html).toContain('id="pi-pimg_one"');
    expect(html).toContain('id="pi-pimg_three"');
  });

  it('carousel: a single image gets no frame track, dots, or carousel role', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_only')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
      carousel: true,
    });

    expect(html).not.toContain('data-gallery-carousel');
    expect(html).not.toContain('data-gallery-dot');
    expect(html).not.toContain('data-hero-track');
    expect(html).toContain('/images/tee.jpg');
  });

  it('carousel: a sold-out product keeps the badge and the dimmed frames', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: true,
      soldOutLabel: '已售罄',
      carousel: true,
      galleryLabel: '商品图片',
      goToLabel: '查看图片',
    });

    expect(html).toContain('已售罄');
    expect(html).toContain('aria-label="商品图片"');
    expect(html).toContain('aria-label="查看图片 2 / 2"');
    expect(html.match(/opacity-60/g)).toHaveLength(2);
    // The badge is product-level: rendered once, not duplicated per frame.
    expect(html.match(/已售罄/g)).toHaveLength(1);
  });
});

describe('the product image lightbox', () => {
  const zoomTriggers = (html: string) =>
    html.match(/<button[^>]*data-gallery-zoom[^>]*>/g) ?? [];
  const dialogSlides = (html: string) =>
    html.match(/<img[^>]*data-gallery-lightbox-slide[^>]*>/g) ?? [];

  it('offers a hidden zoom trigger for every real photo, named by position', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two', 'pimg_three'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
      carousel: true,
    });
    const triggers = zoomTriggers(html);

    expect(triggers).toHaveLength(3);
    // Server markup keeps the trigger hidden; only script reveals it, so a
    // no-JS page has no dead control.
    for (const trigger of triggers) expect(trigger).toMatch(/\shidden(?:\s|>|=)/);
    expect(triggers[0]).toContain('data-gallery-index="0"');
    expect(triggers[0]).toContain('aria-haspopup="dialog"');
    expect(triggers[0]).toContain('aria-label="Enlarge image 1 / 3"');
    expect(triggers[2]).toContain('aria-label="Enlarge image 3 / 3"');
  });

  it('renders one closed dialog with one slide per photo and only the first visible', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two', 'pimg_three'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
      carousel: true,
    });
    const dialog = html.match(/<dialog[^>]*data-gallery-lightbox[^>]*>/g) ?? [];
    const slides = dialogSlides(html);

    expect(dialog).toHaveLength(1);
    expect(dialog[0]).not.toMatch(/\sopen(?:\s|>|=)/);
    expect(dialog[0]).toContain('aria-modal="true"');
    expect(dialog[0]).toContain('aria-label="Product images"');
    expect(html).toContain('data-gallery-root');
    expect(slides).toHaveLength(3);
    // Viewer slides use the full rendition, while inline frames keep the
    // responsive hero.
    expect(slides[0]).toContain('src="/images/pimg_one-full.jpg"');
    expect(slides[1]).toContain('src="/images/pimg_two-full.jpg"');
    expect(slides[2]).toContain('src="/images/pimg_three-full.jpg"');
    expect(slides[0]).toContain('alt="Sample"');
    expect(slides[0]).toContain('loading="lazy"');
    expect(slides[0]).not.toContain('fetchpriority');
    expect(html).toContain('src="/images/pimg_one.jpg"');
    expect(slides[0]).not.toMatch(/\shidden(?:\s|>|=)/);
    expect(slides[1]).toMatch(/\shidden(?:\s|>|=)/);
    expect(slides[2]).toMatch(/\shidden(?:\s|>|=)/);

    // Position counter and previous/next controls for a multi-photo gallery.
    expect(html).toContain('data-gallery-lightbox-count');
    expect(html).toMatch(/data-gallery-lightbox-count[^>]*aria-hidden="true"/);
    expect(html).toContain('1 / 3');
    // The live region announces a localized sentence, not the bare fraction.
    expect(html).toContain('data-gallery-lightbox-announcer');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Image 1 of 3');
    expect(html).toContain('data-gallery-lightbox-close');
    expect(html).toContain('data-gallery-lightbox-prev');
    expect(html).toContain('data-gallery-lightbox-next');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('aria-label="Previous image"');
    expect(html).toContain('aria-label="Next image"');
  });

  it('a single photo gets a one-slide viewer with no position chrome', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_only')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
    });
    const triggers = zoomTriggers(html);
    const slides = dialogSlides(html);

    expect(triggers).toHaveLength(1);
    expect(triggers[0]).toContain('aria-label="Enlarge image"');
    expect(html).toContain('data-gallery-root');
    expect(slides).toHaveLength(1);
    // The single viewer follows the resolved hero the page paints, not a
    // separately-derived image.
    expect(slides[0]).toContain('src="/images/tee.jpg"');
    expect(slides[0]).not.toMatch(/\shidden(?:\s|>|=)/);
    expect(html).toContain('data-gallery-lightbox-close');
    expect(html).not.toContain('data-gallery-lightbox-count');
    expect(html).not.toContain('data-gallery-lightbox-prev');
    expect(html).not.toContain('data-gallery-lightbox-next');
  });

  it('prefers the single-photo full rendition when the loader supplies one', async () => {
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_only')],
      hero: { ...image('/images/tee.jpg'), priority: true },
      heroFull: image('/images/tee-full.jpg', 'Sample'),
      soldOut: false,
    });
    const slides = dialogSlides(html);

    expect(slides).toHaveLength(1);
    expect(slides[0]).toContain('src="/images/tee-full.jpg"');
    expect(slides[0]).not.toContain('srcset');
  });

  it('offers zoom when a legacy hero photo exists with no gallery rows', async () => {
    // products.image_key can carry a real photo while product_images is empty.
    // The single branch paints that hero, so the zoom offer follows it.
    const html = await render(ProductGallery, {
      images: [],
      hero: { ...image('/images/legacy.jpg'), priority: true },
      soldOut: false,
    });
    const triggers = zoomTriggers(html);
    const slides = dialogSlides(html);

    expect(triggers).toHaveLength(1);
    expect(triggers[0]).toContain('aria-label="Enlarge image"');
    expect(html).toContain('data-gallery-root');
    expect(slides).toHaveLength(1);
    expect(slides[0]).toContain('src="/images/legacy.jpg"');
  });

  it('never puts a zoom control on a painted placeholder when the hero key is missing', async () => {
    // A gallery row can exist while the stale primary leaves hero as the
    // placeholder; the single branch paints the placeholder, so no zoom.
    const html = await render(ProductGallery, {
      images: [galleryImage('pimg_one')],
      hero: { ...image('/placeholder.png'), priority: true },
      soldOut: false,
    });

    expect(zoomTriggers(html)).toHaveLength(0);
    expect(html).not.toContain('data-gallery-lightbox');
    expect(html).not.toContain('data-gallery-root');
  });

  it('does not offer zoom for a product with no photos (placeholder only)', async () => {
    const html = await render(ProductGallery, {
      images: [],
      hero: { ...image('/placeholder.png'), priority: true },
      soldOut: false,
    });

    expect(zoomTriggers(html)).toHaveLength(0);
    expect(html).not.toContain('data-gallery-lightbox');
    expect(html).not.toContain('data-gallery-root');
    expect(html).toContain('/placeholder.png');
  });

  it('uses the design-provided labels for triggers and viewer controls', async () => {
    const html = await render(ProductGallery, {
      images: galleryFrames('pimg_one', 'pimg_two'),
      hero: { ...image('/images/tee.jpg'), priority: true },
      soldOut: false,
      carousel: true,
      galleryLabel: '商品图片',
      zoomLabel: '放大图片',
      closeLabel: '关闭',
      previousLabel: '上一张',
      nextLabel: '下一张',
      positionLabel: '第 {current} / {total} 张',
    });

    expect(html).toContain('aria-label="放大图片 1 / 2"');
    expect(html).toContain('aria-label="放大图片 2 / 2"');
    expect(html).toContain('aria-label="关闭"');
    expect(html).toContain('aria-label="上一张"');
    expect(html).toContain('aria-label="下一张"');
    expect(html).toContain('aria-label="商品图片"');
    expect(html).toContain('第 1 / 2 张');
  });
});

describe('the store-owned product detail', () => {
  it('renders from its models alone', async () => {
    const html = await render(ProductDetail, {
      model: detail(),
      purchase: purchase(),
    });

    expect(html).toContain('Sample Tee');
    expect(html).toContain('$24.00');
    expect(html).toContain('href="/categories/apparel"');
  });

  it('marks low stock without pinning the wording', async () => {
    const without = await render(ProductDetail, { model: detail(), purchase: purchase() });
    const withNudge = await render(ProductDetail, {
      model: detail({ lowStock: true }),
      purchase: purchase(),
    });
    const marker = withNudge.match(/<[^>]*data-low-stock[^>]*>([\s\S]*?)<\//);

    expect(without).not.toContain('data-low-stock');
    expect(marker).not.toBeNull();
    // Non-empty, but the copy itself is the design's to choose.
    expect(marker?.[1].trim().length).toBeGreaterThan(0);
    // Scarcity must never become a published count.
    expect(withNudge).not.toMatch(/\b\d+ (left|remaining|in stock)\b/i);
  });

  it('carries the live-price hooks the script reads', async () => {
    const html = await render(ProductDetail, { model: detail(), purchase: purchase() });

    expect(html).toContain('data-price-display');
    expect(html).toContain('data-base="2400"');
    expect(html).toContain('data-currency="usd"');
  });

  it('surfaces a validated error message when one is present', async () => {
    const html = await render(ProductDetail, {
      model: detail({ error: 'Please choose a Size.' }),
      purchase: purchase(),
    });

    expect(html).toContain('Please choose a Size.');
  });
});

// The content blocks are a design decision, not part of the shared contract:
// the design places them where its layout wants and names the hooks to suit.
// So the block-by-block assertions below pin the shipped design's markup. What
// every product page owes regardless of layout (the fields reaching the page at
// all) is covered by the model and control tests.
describe('the per-product content blocks', () => {
  const content = {
    summary: 'Blue-green stones on a warm woven cord.',
    materialTags: ['Turquoise', 'Cotton Cord', 'Handwoven'],
    specs: [
      { name: 'Item Type', value: 'Bracelet' },
      { name: 'Material', value: 'Turquoise, Cotton Cord' },
    ],
    designStoryHtml: '<p>Inspired by a <strong>still lake</strong>.</p>',
  };

  it('an old product with only a description still shows its details block', async () => {
    const html = await render(ProductDetail, { model: detail(), purchase: purchase() });

    // The pre-phase-3 layout: description disclosure present, no new blocks.
    expect(html).toContain('Product details');
    expect(html).toContain('<p>A shirt.</p>');
    expect(html).not.toContain('product-tags');
    expect(html).not.toContain('spec-list');
    expect(html).not.toContain('About the design');
  });

  it('renders tags, specs, and the design story for a fully authored product', async () => {
    const html = await render(ProductDetail, {
      model: detail({ ...content }),
      purchase: purchase(),
    });

    // Chips, one per tag.
    expect(html).toContain('product-tags');
    for (const tag of content.materialTags) expect(html).toContain(`>${tag}<`);
    // Spec rows render as name/value pairs.
    expect(html).toContain('spec-list');
    expect(html).toContain('Item Type');
    expect(html).toContain('Turquoise, Cotton Cord');
    // Design story rides the same sanitized-HTML contract as the description.
    expect(html).toContain('About the design');
    expect(html).toContain('<strong>still lake</strong>');
    // Each block appears once — content must not repeat across disclosures.
    expect(html.match(/About the design/g)).toHaveLength(1);
    expect(html.match(/Inspired by a/g)).toHaveLength(1);
  });

  it('hides each block the merchant left empty, without dropping the others', async () => {
    const html = await render(ProductDetail, {
      model: detail({ materialTags: [], specs: [], designStoryHtml: null, summary: content.summary }),
      purchase: purchase(),
    });

    expect(html).toContain(content.summary); // short intro still shows
    expect(html).not.toContain('product-tags');
    expect(html).not.toContain('spec-list');
    expect(html).not.toContain('About the design');
  });

  it('escapes tag text as plain text, never markup', async () => {
    const html = await render(ProductDetail, {
      model: detail({ materialTags: ['<b>Not markup</b>'] }),
      purchase: purchase(),
    });

    expect(html).toContain('&lt;b&gt;Not markup&lt;/b&gt;');
    expect(html).not.toContain('<b>Not markup</b>');
  });

  it('keeps the short description before the purchase form and specs after it', async () => {
    const html = await render(ProductDetail, {
      model: detail({ ...content }),
      purchase: withOptions(), // hasOptions, so the buy form renders its hook
    });
    const intro = html.indexOf('product-intro');
    const tags = html.indexOf('product-tags');
    const buy = html.indexOf('data-options-form');
    const specs = html.indexOf('spec-list');
    const story = html.indexOf('About the design');

    // Order: intro → tags → buy form → specs → design story.
    expect(intro).toBeGreaterThan(-1);
    expect(tags).toBeGreaterThan(intro);
    expect(buy).toBeGreaterThan(tags);
    expect(specs).toBeGreaterThan(buy);
    expect(story).toBeGreaterThan(specs);
  });

  it('opts into the phone carousel', async () => {
    const images = galleryFrames('pimg_one', 'pimg_two', 'pimg_three');
    const html = await render(ProductDetail, { model: detail({ images }), purchase: purchase() });
    expect(html).toContain('data-gallery-carousel');
    // Count dots only: the container attribute is `data-gallery-dots`.
    expect(html.match(/data-gallery-dot(?![a-z])/g)).toHaveLength(3);
  });
});

describe('the intent category group', () => {
  const intents = [
    { text: 'Wealth', href: '/categories/wealth' },
    { text: 'Protection', href: '/categories/protection' },
  ];

  it('renders intent categories as their own linked chip group above the material tags', async () => {
    const html = await render(ProductDetail, {
      model: detail({ intentCategories: intents, materialTags: ['Turquoise', 'Cotton Cord'] }),
      purchase: purchase(),
    });

    expect(html).toContain('class="product-intent-tags"');
    expect(html).toContain('By intention');
    expect(html).toContain('href="/categories/wealth"');
    expect(html).toContain('href="/categories/protection"');
    expect(html).toContain('>Wealth<');
    // Material tags remain their own outlined list, not folded into the group.
    expect(html).toContain('class="product-tags"');
    expect(html).toContain('>Turquoise<');
    expect(html.indexOf('product-intent-tags')).toBeLessThan(html.indexOf('class="product-tags"'));
  });

  it('renders the group only when a product has intent categories', async () => {
    const html = await render(ProductDetail, {
      model: detail({ materialTags: ['Turquoise'] }),
      purchase: purchase(),
    });

    expect(html).not.toContain('product-intent-tags');
    expect(html).not.toContain('By intention');
    expect(html).toContain('class="product-tags"');
  });

  it('escapes an intent category name as plain text', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        intentCategories: [{ text: '<b>Wealth</b>', href: '/categories/wealth' }],
      }),
      purchase: purchase(),
    });

    expect(html).toContain('&lt;b&gt;Wealth&lt;/b&gt;');
    expect(html).not.toContain('<b>Wealth</b>');
  });

  it('keeps the category breadcrumb links untouched when the intent group is present', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        categories: [
          { text: 'Blessings by Intention', href: '/categories/blessings-by-intention' },
          { text: 'Wealth', href: '/categories/wealth' },
        ],
        intentCategories: [intents[0]!],
      }),
      purchase: purchase(),
    });

    const breadcrumb = html.match(/<nav class="product-breadcrumb"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '';
    expect(breadcrumb).toContain('Blessings by Intention');
    expect(breadcrumb).toContain('href="/categories/wealth"');
  });
});

describe('an independently authored product page', () => {
  it('satisfies the same models with the purchase form above the gallery', async () => {
    // The gallery and the purchase form are coupled through DOM anchors, so a
    // composition that reverses them proves the coupling lives in the contract
    // rather than in the default template's ordering.
    const html = await render(AltProductDetail, {
      model: detail({ images: galleryFrames('pimg_one', 'pimg_two') }),
      purchase: withOptions(),
    });

    expect(html.indexOf('name="variant_id"')).toBeLessThan(html.indexOf('data-hero-track'));
    expect(html).toContain('data-fullpage');
    expect(html).toContain('id="pi-pimg_one"');
    // Its own wording for the sold-out badge, via the documented prop.
    expect(html).toContain('alt-detail');
  });

  it('renders related products without ProductCard', async () => {
    const html = await render(AltProductDetail, {
      model: detail({
        related: [
          {
            id: 'prod_related001',
            name: 'Other Thing',
            href: '/products/other-thing',
            image: image('/images/other.jpg'),
            formattedPrice: '$12.00',
            inStock: true,
          },
        ],
      }),
      purchase: purchase(),
    });

    expect(html).toContain('data-related="prod_related001"');
    expect(html).toContain('href="/products/other-thing"');
    expect(html).not.toContain('reveal group');
  });
});
describe('description markdown', () => {
  it('renders the sanitized HTML inside the prose styles', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        description: '**Soft** cotton\n\n- pre-shrunk',
        descriptionHtml: '<p><strong>Soft</strong> cotton</p>\n<ul>\n<li>pre-shrunk</li>\n</ul>',
      }),
      purchase: purchase(),
    });
    expect(html).toContain('<strong>Soft</strong>');
    expect(html).toContain('<li>pre-shrunk</li>');
    expect(html).toContain('markdown-content');
    // The RAW source must never reach the page.
    expect(html).not.toContain('**Soft**');
  });

  it('omits the block entirely without a description', async () => {
    const html = await render(ProductDetail, {
      model: detail({ description: null, descriptionHtml: null }),
      purchase: purchase(),
    });
    expect(html).not.toContain('markdown-content');
  });
});

// The info tabs (reference: SIZE GUIDE / Guarantee / Shipping & Return) open a
// native right-hand dialog drawer once script is running. The same server copy
// stays behind as inline disclosures for the no-JS page; the route script moves
// it into the dialog and removes the fallback details. Visibility follows the
// topic, so a trigger never points at a panel that was not rendered.
describe('the product info drawer', () => {
  const braceletDetail = (overrides: Partial<ProductDetailModel> = {}) =>
    detail({ name: 'Turquoise bracelet', ...overrides });
  const policyLinks = [
    { text: 'Return & Warranty', href: '/pages/return-warranty' },
    { text: 'Shipping & Payment', href: '/pages/shipping-payment' },
  ];

  it('renders a right-hand dialog drawer with three topic triggers for a bracelet', async () => {
    const html = await render(ProductDetail, {
      model: braceletDetail({ policyLinks }),
      purchase: purchase(),
    });
    const triggers = html.match(/<a[^>]*data-info-drawer-trigger="[^"]+"[^>]*>/g) ?? [];

    expect(triggers).toHaveLength(3);
    for (const id of ['size-guide', 'guarantee', 'shipping-returns']) {
      const trigger = triggers.find((tag) => tag.includes(`data-info-drawer-trigger="${id}"`));
      expect(trigger, id).toBeDefined();
      expect(trigger, id).toContain(`href="#${id}"`);
      expect(trigger, id).toContain('aria-haspopup="dialog"');
      expect(trigger, id).toContain('aria-controls="product-info-drawer"');
    }

    const dialog = html.match(/<dialog[^>]*id="product-info-drawer"[^>]*>/)?.[0];
    expect(dialog).toBeDefined();
    expect(dialog).toContain('aria-labelledby="product-info-drawer-title"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).not.toMatch(/\bopen\b/);
    expect(html).toMatch(/id="product-info-drawer-title"[^>]*>Product information<\/h2>/);
    expect(html).toMatch(/<button[^>]*data-info-drawer-close[^>]*>/);
    expect(html).toContain('aria-label="Close product information"');

    for (const id of ['size-guide', 'guarantee', 'shipping-returns']) {
      const panel = html.match(new RegExp(`<section[^>]*data-info-panel="${id}"[^>]*>`))?.[0];
      expect(panel, id).toBeDefined();
      expect(panel, id).toContain('hidden');
      expect(html).toContain(`data-info-source="${id}"`);
    }

    // The tabs row sits in the buy column, below the form and above the disclosures.
    const form = html.indexOf('product-commerce');
    const tabs = html.indexOf('product-info-tabs');
    const disclosures = html.indexOf('product-disclosures');
    expect(tabs).toBeGreaterThan(form);
    expect(tabs).toBeLessThan(disclosures);
  });

  it('splits policy links by topic: return pages under Guarantee, shipping pages under Shipping', async () => {
    const html = await render(ProductDetail, {
      model: braceletDetail({ policyLinks }),
      purchase: purchase(),
    });
    const guaranteeAt = html.indexOf('data-info-source="guarantee"');
    const shippingAt = html.indexOf('data-info-source="shipping-returns"');

    const returnLinkAt = html.indexOf('href="/pages/return-warranty"');
    expect(returnLinkAt).toBeGreaterThan(guaranteeAt);
    expect(returnLinkAt).toBeLessThan(shippingAt);

    const shippingLinkAt = html.indexOf('href="/pages/shipping-payment"');
    expect(shippingLinkAt).toBeGreaterThan(shippingAt);
    const shippingSection = html.slice(shippingAt, html.indexOf('id="product-info-drawer"'));
    expect(shippingSection).toContain('href="/pages/return-warranty"');
    expect(shippingSection.match(/class="info-qa__policies"/g)).toHaveLength(1);
  });

  it('shows the full shared jewelry guide for other physical products', async () => {
    const html = await render(ProductDetail, { model: detail(), purchase: purchase() });

    expect(html).toContain('href="#size-guide"');
    expect(html).toContain('data-info-panel="size-guide"');
    expect(html).toContain('Bracelet size guide');
    expect(html).toContain('Ring size guide');
    expect(html).toContain('Necklace length guide');
    expect(html).not.toContain('Please check the product specifications for its dimensions.');
    expect(html).toContain('href="#guarantee"');
    expect(html).toContain('data-info-drawer-trigger="guarantee"');
    expect(html).toContain('href="#shipping-returns"');
    expect(html).toContain('data-info-drawer-trigger="shipping-returns"');
  });

  it('hides the shipping tab for digital downloads', async () => {
    const html = await render(ProductDetail, {
      model: detail({ digitalDelivery: true, policyLinks }),
      purchase: purchase(),
    });

    expect(html).not.toContain('href="#shipping-returns"');
    expect(html).not.toContain('id="shipping-returns"');
    expect(html).not.toContain('data-info-drawer-trigger="shipping-returns"');
    expect(html).not.toContain('data-info-panel="shipping-returns"');
    expect(html).not.toContain('data-info-source="shipping-returns"');
    // The guarantee stands on its own for digital products.
    expect(html).toContain('href="#guarantee"');
    expect(html).toContain('id="guarantee"');
    expect(html).toContain('data-info-drawer-trigger="guarantee"');
    expect(html).toContain('data-info-panel="guarantee"');
  });

  it('hides all jewelry information tabs for service products', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        serviceProduct: true,
        policyLinks,
        specs: [{ name: 'Service type', value: 'Temple offering' }],
      }),
      purchase: purchase(),
    });

    // No size guide, jewelry warranty, or parcel-shipping copy anywhere:
    // tab row, no-JS disclosures, and the drawer all stay out.
    for (const id of ['size-guide', 'guarantee', 'shipping-returns']) {
      expect(html).not.toContain(`href="#${id}"`);
      expect(html).not.toContain(`id="${id}"`);
      expect(html).not.toContain(`data-info-drawer-trigger="${id}"`);
      expect(html).not.toContain(`data-info-panel="${id}"`);
      expect(html).not.toContain(`data-info-source="${id}"`);
    }
    expect(html).not.toContain('product-info-tabs');
    expect(html).not.toContain('id="product-info-drawer"');
    expect(html).not.toContain('Bracelet size guide');
    expect(html).not.toContain('What if there is a problem with my jewelry?');
    expect(html).not.toContain('Where can you ship?');
    // The product's own sections still render.
    expect(html).toContain('Product details &amp; story');
    expect(html).toContain('Service type');
  });

  it('shows a category note instead of sizing tables for earrings and charms', async () => {
    for (const [kind, heading] of [['earrings', 'Earring sizing'], ['charm', 'Charm sizing']] as const) {
      const html = await render(ProductDetail, {
        model: detail({
          sizeGuideKind: kind,
          sizeGuideDimensions: [{ name: 'Dimensions', value: '4 cm' }],
          specs: [
            { name: 'Item Type', value: kind === 'earrings' ? 'Earrings' : 'Charm' },
            { name: 'Dimensions', value: '4 cm' },
          ],
        }),
        purchase: purchase(),
      });
      // The tab stays; only the irrelevant tables go.
      expect(html).toContain('data-info-drawer-trigger="size-guide"');
      expect(html).toContain(heading);
      expect(html).toContain('4 cm');
      expect(html).not.toContain('Bracelet size guide');
      expect(html).not.toContain('Ring size guide');
      expect(html).not.toContain('Necklace length guide');
      // Guarantee and shipping are unaffected.
      expect(html).toContain('data-info-drawer-trigger="guarantee"');
      expect(html).toContain('data-info-drawer-trigger="shipping-returns"');
    }
  });

  it('keeps the server-rendered disclosures as the closed no-JS fallback', async () => {
    const html = await render(ProductDetail, {
      model: braceletDetail({ policyLinks }),
      purchase: purchase(),
    });

    for (const id of ['size-guide', 'guarantee', 'shipping-returns']) {
      const details = html.match(new RegExp(`<details[^>]*id="${id}"[^>]*>`))?.[0];
      expect(details, id).toContain(`data-info-fallback="${id}"`);
      expect(details, id).not.toMatch(/\bopen\b/);
    }
    expect(html).toContain('How to measure your wrist');
    expect(html).toContain('Ring size guide');
    expect(html).toContain('Necklace length guide');
    expect(html).toContain('What does the limited warranty cover?');
    expect(html).toContain('Who pays import duties and taxes?');
  });

  it('offers a support email link in every product information section', async () => {
    const html = await render(ProductDetail, { model: braceletDetail(), purchase: purchase() });
    const size = html.indexOf('data-info-source="size-guide"');
    const guarantee = html.indexOf('data-info-source="guarantee"');
    const shipping = html.indexOf('data-info-source="shipping-returns"');
    const after = html.indexOf('id="product-info-drawer"');
    for (const section of [html.slice(size, guarantee), html.slice(guarantee, shipping), html.slice(shipping, after)]) {
      expect(section).toContain('href="mailto:service@kailashorigin.com?subject=');
    }
  });

  it('shows jewelry guides for rings and necklaces and uses the current bracelet sizes', async () => {
    for (const name of ['Turquoise ring', 'Agate necklace']) {
      const html = await render(ProductDetail, { model: detail({ name }), purchase: purchase() });
      expect(html).toContain('data-info-drawer-trigger="size-guide"');
      expect(html).toContain('ring-measurement.jpg');
      expect(html).toContain('necklace-lengths.jpg');
    }
    const variant = { ...withOptions().variants[0], label: 'S 7-8 in', sizeLabels: { inch: 'S 7-8 in', cm: 'S 17.8-20.3 cm' } };
    const html = await render(ProductDetail, { model: braceletDetail(), purchase: purchase({ variants: [variant] }) });
    expect(html).toContain('S 7-8 in');
    expect(html).toContain('S 17.8-20.3 cm');
    expect(html).toContain('Size options for this bracelet');
    expect(html).not.toContain('A unit conversion reference, not a list of available sizes.');
  });

  it('describes our own policy terms in the drawer copy instead of copying reference claims', async () => {
    const html = await render(ProductDetail, {
      model: braceletDetail({ policyLinks }),
      purchase: purchase(),
    });

    // These match this store's published Return & Warranty, Shipping & Payment,
    // and Track Your Package pages. Keeping assertions on facts that belong to
    // our policies stops a restyle from importing another store's numbers.
    expect(html).toContain('What if there is a problem with my jewelry?');
    expect(html).toContain('within 30 days of delivery');
    expect(html).toContain('free repair or replacement');
    expect(html).toContain('2–5 business days');
    expect(html).toContain('10–20 business days');
    expect(html).toContain('1–2 business days');
    for (const country of ['Philippines', 'Indonesia', 'Cuba', 'Iran', 'Sudan', 'Syria']) {
      expect(html).toMatch(new RegExp(`<li[^>]*>${country}</li>`));
    }
    expect(html).toContain('$15 for merchandise subtotals under $150');
    expect(html).not.toContain('change of mind');
    expect(html).toContain('Tibet → Hangzhou');
    expect(html).toContain('Hangzhou → Your destination');
    expect(html).toContain('an email for each of the two delivery stages');
    expect(html).not.toContain('kailashenergy');
    expect(html).not.toContain('track123');
    expect(html).not.toContain('$18');
  });
});

describe('the product detail layout variants', () => {
  it('marks a single-photo gallery with the full-column variant', async () => {
    const single = await render(ProductDetail, {
      model: detail({ images: [] }),
      purchase: purchase(),
    });
    expect(single).toContain('product-gallery--single');

    const multi = await render(ProductDetail, {
      model: detail({ images: galleryFrames('pimg_one', 'pimg_two') }),
      purchase: purchase(),
    });
    expect(multi).not.toContain('product-gallery--single');
  });

  it('never leaks the old stray fence text under the purchase form', async () => {
    const html = await render(ProductDetail, {
      model: detail({ images: galleryFrames('pimg_one', 'pimg_two') }),
      purchase: withOptions(),
    });

    expect(html).not.toContain('</form>---');
  });

  it('sends the gallery size hint from the loader by frame count', async () => {
    // The loader picks the grid hint for multiple rows and the full-column
    // hint for a single photo; both are loader-owned (templates never compute
    // image URLs or widths).
    const { readFileSync } = await import('node:fs');
    const loader = readFileSync('src/features/storefront/productDetail.ts', 'utf8');
    expect(loader).toContain('gallery.length > 1 ? GALLERY_GRID_SIZES : GALLERY_SINGLE_SIZES');
    expect(loader).toContain('heroImage(product, options, gallerySizes)');
  });
});

describe('the blessing add-on bar', () => {
  const service = {
    id: 'prod_aaaaaaaaaa',
    slug: 'himalayan-dedication-ritual-for-your-jewelry',
    name: 'Jewelry Blessing Ritual',
    subtitle: 'For your jewelry',
    formattedPrice: '$38.00',
    image: image('/images/ritual.jpg', ''),
    href: '/products/himalayan-dedication-ritual-for-your-jewelry',
  };

  it('renders each service card with thumbnail, short copy, +price and a one-tap add form', async () => {
    const html = await render(ProductDetail, {
      model: detail({ addonServices: [service] }),
      purchase: purchase(),
    });
    expect(html).toContain('Sacred Blessing Ritual');
    expect(html).not.toContain('Complete the Blessing');
    expect(html).toContain('Jewelry Blessing Ritual');
    expect(html).toContain('For your jewelry');
    expect(html).toContain('+$38.00');
    expect(html).toContain('data-addon-slug="himalayan-dedication-ritual-for-your-jewelry"');
    expect(html).toContain('name="product_id" value="prod_aaaaaaaaaa"');
    // Button label carries name + price; the toggle labels are ready for
    // the script to swap between add/remove, and no strikethrough is
    // fabricated without compare-at data.
    expect(html).toContain('aria-label="Add Jewelry Blessing Ritual (+$38.00) to cart"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain(
      'data-addon-remove-label="Remove Jewelry Blessing Ritual (+$38.00) from cart"',
    );
    expect(html).not.toContain('addon-bar__compare');
  });

  it('shows a strikethrough compare-at price only when the model carries one', async () => {
    const html = await render(ProductDetail, {
      model: detail({
        addonServices: [{ ...service, formattedCompareAtPrice: '$48.00' }],
      }),
      purchase: purchase(),
    });
    expect(html).toMatch(/<s class="addon-bar__compare"[^>]*>\$48\.00<\/s>/);
  });

  it('renders no bar when there are no services to offer', async () => {
    const html = await render(ProductDetail, {
      model: detail({ addonServices: [] }),
      purchase: purchase(),
    });
    expect(html).not.toContain('Sacred Blessing Ritual');
    expect(html).not.toContain('data-addon-item');
  });
});
