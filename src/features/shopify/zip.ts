/** 1980-01-01T00:00:00Z — the earliest timestamp a DOS date field encodes. */
const DOS_EPOCH_SECONDS = 315_532_800;

/**
 * Minimal ZIP (PKZIP) writer: STORE method (no compression), CRC-32,
 * deterministic layout. No npm dependency — the migration export has to work
 * on a Cloudflare Worker, where node's zlib-free store format is exactly
 * what we emit (compression is NOT required for a correct ZIP, and the
 * individual files inside are already compact CSV/JSONL text).
 *
 * Pure module: takes UTF-8 bytes and returns a Uint8Array. Unit-tested
 * against a known-good fixture and round-tripped through a parser in tests.
 */

/** CRC-32 (IEEE 802.3, the polynomial ZIP uses). Table + fold. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** File name inside the archive (posix-style, no leading slash). */
  name: string;
  data: Uint8Array;
  /** Archive timestamp in epoch seconds. Omit to stamp with the current time. */
  mtimeSeconds?: number;
}

function dosDateTime(seconds: number): { date: number; time: number } {
  // ZIP's epoch is 1980-01-01; a pre-1980 (or unset 0) stamp would encode as a
  // negative year, so clamp up to the epoch. Export archives are always newer,
  // but the guard keeps a caller-supplied 0 from producing a corrupt header.
  const stamp = seconds > DOS_EPOCH_SECONDS ? seconds : DOS_EPOCH_SECONDS;
  const d = new Date(stamp * 1000);
  const date =
    ((d.getUTCFullYear() - 1980) & 0x7f) << 9 |
    ((d.getUTCMonth() + 1) & 0xf) << 5 |
    (d.getUTCDate() & 0x1f);
  const time =
    (d.getUTCHours() & 0x1f) << 11 |
    (d.getUTCMinutes() & 0x3f) << 5 |
    (Math.floor(d.getUTCSeconds() / 2) & 0x1f);
  return { date, time };
}

/**
 * Assemble a ZIP archive. Layout: one local header + payload per entry,
 * then the central directory, then the end-of-central-directory record.
 * All integers little-endian; the format follows APPNOTE 4.4.
 */
export function writeZip(entries: ZipEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const textEncoder = new TextEncoder();

  for (const e of entries) {
    const nameBytes = textEncoder.encode(e.name);
    const crc = crc32(e.data);
    // Each entry carries its own stamp so a rebuild of the same data is
    // byte-identical (tests assert that), instead of drifting with the clock.
    const { date, time } = dosDateTime(e.mtimeSeconds ?? Math.floor(Date.now() / 1000));

    // Local file header (30 bytes + name).
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0, true); // flags (no UTF-8 flag; names are ASCII-safe)
    lv.setUint16(8, 0, true); // method: store
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, e.data.length, true); // compressed = uncompressed
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    local.set(nameBytes, 30);
    chunks.push(local, e.data);

    // Central directory entry (46 bytes + name).
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0, true); // flags
    cv.setUint16(10, 0, true); // method
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, e.data.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    // extra (30), comment (32), disk# (34) = 0
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + e.data.length;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of central) {
    chunks.push(c);
    cdSize += c.length;
  }

  // End of central directory (22 bytes, no comment).
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);
  chunks.push(eocd);

  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/** A parser good enough for tests + integrity verification: returns the
 *  (name, crc, size, offset) tuples it found, without inflating payloads. */
export function readZipDirectory(bytes: Uint8Array): Array<{
  name: string;
  crc: number;
  size: number;
  method: number;
}> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find the EOCD by scanning backwards for its signature (no comment expected).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a ZIP: end-of-central-directory record not found');
  const count = dv.getUint16(eocd + 10, true);
  const cdStart = dv.getUint32(eocd + 16, true);
  const entries: Array<{ name: string; crc: number; size: number; method: number }> = [];
  let p = cdStart;
  const textDecoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('corrupt central directory');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    entries.push({
      name: textDecoder.decode(bytes.subarray(p + 46, p + 46 + nameLen)),
      crc,
      size,
      method,
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
