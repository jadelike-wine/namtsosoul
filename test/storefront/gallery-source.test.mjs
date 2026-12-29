import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// Source-level assertions (same rationale as button/motion-source): the
// gallery fill rule is scoped CSS in the design template overriding the
// shared control's object-cover utility, so no unit render exercises the
// cascade. Captain's call (2026-12-29): gallery cells fill edge to edge
// (cover, center-cropped like the reference store); the lightbox keeps
// the full stored composition at natural ratio (contain).
describe('product gallery image fit', () => {
  const detail = readFileSync('src/design/ProductDetail.astro', 'utf8');
  const gallery = readFileSync(
    'src/features/storefront/controls/ProductGallery.astro',
    'utf8',
  );
  const lightbox = readFileSync(
    'src/features/storefront/controls/ProductGalleryLightbox.astro',
    'utf8',
  );

  it('fills multi-photo 3:4 cells with cover, center-cropped', () => {
    expect(detail).toContain(
      '.product-gallery :global(img.aspect-square) { aspect-ratio: 3 / 4; object-fit: cover; object-position: center;',
    );
  });

  it('fills the single-photo 4:5 frame with cover, center-cropped', () => {
    expect(detail).toContain(
      '.product-gallery--single :global(img.aspect-square) { aspect-ratio: 4 / 5;',
    );
    const single = detail.slice(detail.indexOf('.product-gallery--single :global(img.aspect-square)'));
    expect(single.slice(0, single.indexOf('}'))).toContain('object-fit: cover');
    expect(single.slice(0, single.indexOf('}'))).toContain('object-position: center');
  });

  it('keeps the lightbox at natural ratio with contain', () => {
    const image = lightbox.slice(lightbox.indexOf('.gallery-lightbox-image {'));
    expect(image.slice(0, image.indexOf('}'))).toContain('object-fit: contain');
  });

  it('leaves video cells and brand imagery on contain', () => {
    expect(gallery).toContain('class="gallery-video w-full bg-surface object-contain"');
    expect(detail).toContain(
      '.brand-values__image img { display: block; width: 58%; height: auto; aspect-ratio: 1; object-fit: contain; }',
    );
  });

  it('gallery imgs carry the object-cover utility the design rule agrees with', () => {
    // Both the carousel cell and the single-photo StoreImage: if the
    // utility ever flips, the design override alone would hide it.
    expect(gallery.match(/aspect-square w-full bg-surface object-cover/g)).toHaveLength(2);
  });
});
