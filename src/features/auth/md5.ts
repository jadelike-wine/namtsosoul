/**
 * Pure-JavaScript MD5 for the legacy `md5-1` customer credential format.
 *
 * WebCrypto does not expose MD5, and Node's native crypto/KDFs are not a good
 * fit for the Workers Free CPU budget. This implementation has no runtime
 * dependencies, so it behaves identically in workerd and Node tests.
 *
 * MD5 is cryptographically broken and must not be used for admin credentials;
 * those keep the PBKDF2 implementation in `password.ts`. The customer format
 * is versioned separately so it can be migrated to PBKDF2 or Argon2id later.
 */
const ROUNDS = 64;
const K = new Uint32Array(ROUNDS);
for (let i = 0; i < ROUNDS; i++) {
  K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x1_0000_0000) >>> 0;
}
const SHIFTS = [
  7, 12, 17, 22,
  5, 9, 14, 20,
  4, 11, 16, 23,
  6, 10, 15, 21,
];

function rotateLeft(value: number, bits: number): number {
  return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

/** Lowercase hex MD5 of a UTF-8 string (or raw bytes). */
export function md5Hex(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  const bitLength = BigInt(bytes.length) * 8n;
  const paddedLength = (((bytes.length + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 8, Number(bitLength & 0xffff_ffffn), true);
  view.setUint32(paddedLength - 4, Number((bitLength >> 32n) & 0xffff_ffffn), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const words = new Uint32Array(16);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let i = 0; i < ROUNDS; i++) {
      let mix: number;
      let word: number;
      let shift: number;
      if (i < 16) {
        mix = (b & c) | (~b & d);
        word = i;
        shift = SHIFTS[i & 3];
      } else if (i < 32) {
        mix = (d & b) | (~d & c);
        word = (5 * i + 1) & 15;
        shift = SHIFTS[4 + (i & 3)];
      } else if (i < 48) {
        mix = b ^ c ^ d;
        word = (3 * i + 5) & 15;
        shift = SHIFTS[8 + (i & 3)];
      } else {
        mix = c ^ (b | ~d);
        word = (7 * i) & 15;
        shift = SHIFTS[12 + (i & 3)];
      }
      const nextD = c;
      const nextC = b;
      const sum = (mix + a + K[i] + words[word]) >>> 0;
      b = (b + rotateLeft(sum, shift)) >>> 0;
      a = d;
      d = nextD;
      c = nextC;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  const digest = new Uint8Array(16);
  const digestView = new DataView(digest.buffer);
  digestView.setUint32(0, a0, true);
  digestView.setUint32(4, b0, true);
  digestView.setUint32(8, c0, true);
  digestView.setUint32(12, d0, true);
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Compare two strings without short-circuiting on differing characters.
 * Length is allowed to set the iteration count; callers normalize malformed
 * stored digests to a fixed-width value before calling.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i++) {
    const x = a.charCodeAt(i % (a.length || 1)) || 0;
    const y = b.charCodeAt(i % (b.length || 1)) || 0;
    diff |= x ^ y;
  }
  return diff === 0;
}
