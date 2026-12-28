import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import ProductSelector from '../../src/design/ProductSelector.astro';
import type { HomeProductModel } from '../../src/features/storefront/models';

const item = (n: number, overrides: Partial<HomeProductModel> = {}): HomeProductModel => ({
  id: `prod_selector000${n}`,
  name: `Selector Product ${n}`,
  href: `/products/selector-product-${n}`,
  image: { src: `/images/media/selector-${n}.jpg`, alt: `Selector Product ${n}`, priority: true },
  formattedPrice: `$${20 + n}.00`,
  inStock: true,
  drops: {
    large: { src: `/images/media/worn-${n}.jpg`, alt: `Worn ${n}`, priority: true },
    small: { src: `/images/media/selector-${n}.jpg`, alt: `Selector Product ${n}`, priority: false },
    thumbnail: { src: `/images/media/selector-${n}.jpg`, alt: `Selector Product ${n}`, priority: false },
  },
  ...overrides,
});

const render = async (props: Record<string, unknown>) => {
  const container = await AstroContainer.create();
  return container.renderToString(ProductSelector as never, {
    props: { id: 'test-selector', eyebrow: 'Eyebrow', title: 'Title', items: [], ...props },
  });
};

describe('ProductSelector', () => {
  it('renders nothing for zero items', async () => {
    const html = await render({ items: [] });
    expect(html).not.toContain('data-product-selector');
  });

  it('renders one item without a chooser', async () => {
    const html = await render({ items: [item(1)] });
    expect(html).toContain('ps-body--single');
    expect(html).not.toContain('data-ps-chooser');
    expect(html.match(/data-ps-panel/g)).toHaveLength(1);
    expect(html).toContain('href="/products/selector-product-1"');
  });

  it('truncates to six and marks only the initial choice current', async () => {
    const html = await render({
      items: Array.from({ length: 8 }, (_, i) => item(i + 1)),
      initialIndex: 2,
      chooserLabel: 'Pick one',
    });
    expect(html.match(/class="ps-choice"/g)).toHaveLength(6);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Pick one"');
    expect(html).not.toContain('Selector Product 7');
  });

  it('keeps every image lazy and non-priority, whatever the model says', async () => {
    const html = await render({ items: [item(1), item(2)] });
    expect(html).not.toContain('loading="eager"');
    expect(html).not.toContain('fetchpriority="high"');
    expect(html.match(/loading="lazy"/g)).toHaveLength(6);
  });


  it('gives thumbnail and small images empty alt, keeping button labels', async () => {
    const html = await render({ items: [item(1), item(2)] });
    const imgs = html.match(/<img[^>]*>/g) ?? [];
    // Per item: large (meaningful alt), small + chooser thumbnail (decorative,
    // the button carries aria-label) — every img must carry an alt attribute.
    expect(imgs).toHaveLength(6);
    for (const img of imgs) expect(img).toMatch(/\salt="/);
    expect(imgs.filter((img) => img.includes('alt=""'))).toHaveLength(4);
    expect(html).toContain('aria-label="Selector Product 1"');
  });

  it('shows selector price / badge / selectionReason only when present', async () => {
    const html = await render({
      items: [
        {
          ...item(1),
          price: { formatted: 'From $21.00', compareAtFormatted: '$30.00', fromPrice: true },
          badge: 'New',
          selectionReason: 'Hand-finished',
        },
        item(2),
      ],
    });
    expect(html).toContain('From $21.00');
    expect(html).not.toContain('$30.00');
    expect(html).toContain('>New</span>');
    expect(html).toContain('Hand-finished');
    expect(html.match(/class="ps-badge"/g)).toHaveLength(1);
  });

  // H retest FAILs (F derivative): the inline script cannot run under
  // AstroContainer, so these pin the two regression-prone wirings at source
  // level; timing behaviour itself is verified with a fake-clock harness.
  it('routes background/reduced-motion through the pause set, not a bare reschedule', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/design/ProductSelector.astro', 'utf8');
    // Recovery must full-reset the clock via setPause; a bare schedule()
    // kept the pre-background dueAt and switched the instant the tab returned.
    expect(source).toContain("setPause('hidden', document.hidden)");
    expect(source).toContain("setPause('reduced', reduced.matches)");
    expect(source).not.toContain("addEventListener('visibilitychange', schedule)");
    expect(source).not.toContain("addEventListener('change', schedule)");
  });

  it('preloads only the next large photo, never the remaining five (F9)', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/design/ProductSelector.astro', 'utf8');
    expect(source).toContain('panels[(index + 1) % count]');
    expect(source).not.toContain('requestIdleCallback');
    expect(source).not.toMatch(/panels\.forEach\(\(panel, i\) => \{\s*if \(i === index\) return;/);
  });

  it('marks sold-out items and carries rotation phase in data attributes', async () => {
    const html = await render({
      items: [item(1, { inStock: false }), item(2)],
      autoRotateMs: 3000,
      startOffsetMs: 1500,
    });
    expect(html).toContain('Sold out');
    expect(html).toContain('data-auto-rotate-ms="3000"');
    expect(html).toContain('data-start-offset-ms="1500"');
  });
});
