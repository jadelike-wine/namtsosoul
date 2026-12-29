import { describe, it, expect } from 'vitest';
import { validateUpload, validateProductVideo, mediaKeyFor } from './upload';
import { mediaUrl } from './url';

const file = (type: string, size: number, name = 'photo.png') =>
  new File([new Uint8Array(size)], name, { type });

const MAGIC: Record<string, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/gif': [...'GIF89a'].map((c) => c.charCodeAt(0)),
  'image/webp': [...'RIFF', 0, 0, 0, 0, ...'WEBP'].map((c) =>
    typeof c === 'string' ? c.charCodeAt(0) : c,
  ),
};
const image = (type: string, size = 1024) => {
  const bytes = new Uint8Array(size);
  bytes.set(MAGIC[type] ?? [], 0);
  return new File([bytes], 'photo', { type });
};

describe('validateUpload', () => {
  it('accepts the four supported raster types', async () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'image/gif']) {
      expect(await validateUpload(image(type))).toBeNull();
    }
  });

  it('rejects content that does not match the declared type', async () => {
    // Zero-filled bytes declared as PNG, and a real PNG header declared JPEG.
    expect(await validateUpload(file('image/png', 1024))).toMatch(/not a valid image/);
    const pngAsJpeg = new File([new Uint8Array(MAGIC['image/png'])], 'x.jpg', {
      type: 'image/jpeg',
    });
    expect(await validateUpload(pngAsJpeg)).toMatch(/not a valid image/);
  });

  it('rejects SVG, which would execute script from the store origin', async () => {
    expect(await validateUpload(file('image/svg+xml', 1024))).toMatch(/JPEG|PNG|WebP|GIF/);
  });

  it('rejects non-images', async () => {
    expect(await validateUpload(file('application/pdf', 1024))).toMatch(/JPEG|PNG|WebP|GIF/);
  });

  it('rejects files over 5 MB', async () => {
    expect(await validateUpload(image('image/png', 5 * 1024 * 1024 + 1))).toMatch(/5 MB/);
    expect(await validateUpload(image('image/png', 5 * 1024 * 1024))).toBeNull();
  });
});

describe('validateProductVideo', () => {
  const mp4 = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], 0); // ....ftyp
    return new File([bytes], 'clip.mp4', { type: 'video/mp4' });
  };

  it('accepts an MP4 with an ftyp box', async () => {
    expect(await validateProductVideo(mp4(1024))).toBeNull();
  });

  it('rejects files over 25 MB and non-MP4 content', async () => {
    expect(await validateProductVideo(mp4(25 * 1024 * 1024 + 1))).toMatch(/25 MB/);
    expect(await validateProductVideo(file('video/mp4', 1024))).toMatch(/MP4/);
  });
});

describe('mediaKeyFor', () => {
  it('namespaces under media/ with an extension matching the type', () => {
    expect(mediaKeyFor(file('image/webp', 1))).toMatch(/^media\/[0-9a-f]{20}\.webp$/);
    expect(mediaKeyFor(file('image/jpeg', 1))).toMatch(/^media\/[0-9a-f]{20}\.jpg$/);
  });

  it('never reuses a key, so /images/* can stay immutable', () => {
    const same = file('image/png', 1, 'same-name.png');
    expect(mediaKeyFor(same)).not.toBe(mediaKeyFor(same));
  });

  // Cloudflare's observability pipeline replaces any run of ID characters in a
  // request URL that reads like a credential — 32+ hex digits, or 21+ characters
  // mixing upper, lower and digits. A key above either line logs as
  // `/images/media/REDACTED.webp` and cannot be traced back to a file. This is
  // the guard against someone lengthening the key and quietly losing that.
  it('stays under the length Cloudflare redacts from request logs', () => {
    const id = mediaKeyFor(file('image/webp', 1)).slice('media/'.length).split('.')[0];
    expect(id.length).toBeLessThanOrEqual(20);
    expect(id).toMatch(/^[0-9a-f]+$/); // no uppercase: also below the base64 rule
  });
});

describe('mediaUrl', () => {
  it('serves through the Worker route by default', () => {
    expect(mediaUrl('media/abc.webp')).toBe('/images/media/abc.webp');
  });

  it('uses the configured image origin when one is set', () => {
    expect(mediaUrl('media/abc.webp', 'https://images.example.com')).toBe(
      'https://images.example.com/media/abc.webp',
    );
  });

});
