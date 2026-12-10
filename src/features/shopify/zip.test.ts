import { describe, it, expect } from 'vitest';
import { crc32, readZipDirectory, writeZip } from './zip';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface LocalEntry {
  name: string;
  payload: Uint8Array;
  /** Byte offset of the next local header (payloads are stored, not inflated). */
  next: number;
}

/** Step over one local file header and return its raw stored payload. */
function readLocalEntry(zip: Uint8Array, offset: number): LocalEntry {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  expect(dv.getUint32(offset, true)).toBe(0x04034b50);
  const crc = dv.getUint32(offset + 14, true);
  const size = dv.getUint32(offset + 18, true);
  const nameLen = dv.getUint16(offset + 26, true);
  const extraLen = dv.getUint16(offset + 28, true);
  const nameEnd = offset + 30 + nameLen;
  const dataStart = nameEnd + extraLen;
  expect(crc).toBe(crc32(zip.subarray(dataStart, dataStart + size)));
  return {
    name: decoder.decode(zip.subarray(offset + 30, nameEnd)),
    payload: zip.subarray(dataStart, dataStart + size),
    next: dataStart + size,
  };
}

describe('shopify zip crc32', () => {
  it('matches the IEEE check value', () => {
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926);
  });

  it('returns 0 for the empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('shopify zip writeZip', () => {
  it('starts with a local file header and ends with an EOCD', () => {
    const zip = writeZip([{ name: 'a.csv', data: encoder.encode('x'), mtimeSeconds: 1_767_225_600 }]);
    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint32(zip.length - 22, true)).toBe(0x06054b50);
    expect(dv.getUint16(zip.length - 22 + 10, true)).toBe(1);
  });

  it('is readable by readZipDirectory for every entry (name, size, store method, crc)', () => {
    const entries = [
      { name: 'products.csv', data: encoder.encode('Handle,Title\r\np-1,One\r\n'), mtimeSeconds: 1_767_225_600 },
      { name: 'images/logo.txt', data: encoder.encode(''), mtimeSeconds: 1_767_225_601 },
    ];
    const zip = writeZip(entries);
    expect(readZipDirectory(zip)).toEqual([
      { name: 'products.csv', crc: crc32(entries[0].data), size: entries[0].data.length, method: 0 },
      { name: 'images/logo.txt', crc: crc32(entries[1].data), size: 0, method: 0 },
    ]);
  });

  it('stores payload bytes byte-identically', () => {
    const entries = [
      { name: 'a.csv', data: encoder.encode('Handle,Title\r\np-1,Caf\u00e9 "quoted"\r\n'), mtimeSeconds: 1_767_225_600 },
      { name: 'b.jsonl', data: encoder.encode('{"id":1}\n'), mtimeSeconds: 1_767_225_600 },
    ];
    const zip = writeZip(entries);
    let offset = 0;
    for (const entry of entries) {
      const local = readLocalEntry(zip, offset);
      expect(local.name).toBe(entry.name);
      expect(Array.from(local.payload)).toEqual(Array.from(entry.data));
      offset = local.next;
    }
  });
});

describe('shopify zip mtime handling', () => {
  it('is deterministic: the same entries and stamps rebuild a byte-identical archive', () => {
    const build = () =>
      writeZip([
        { name: 'a.csv', data: encoder.encode('1,2\r\n'), mtimeSeconds: 1_700_000_000 },
        { name: 'b.csv', data: encoder.encode('3,4\r\n'), mtimeSeconds: 1_700_000_001 },
      ]);
    expect(Array.from(build())).toEqual(Array.from(build()));
  });

  it('stamps an entry that omits mtimeSeconds with the current time', () => {
    const zip = writeZip([{ name: 'now.csv', data: encoder.encode('x') }]);
    expect(readZipDirectory(zip).map((e) => e.name)).toEqual(['now.csv']);
  });

  it('clamps mtimeSeconds:0 up to the 1980 DOS epoch instead of corrupting the header', () => {
    const zip = writeZip([{ name: 'epoch.csv', data: encoder.encode('x'), mtimeSeconds: 0 }]);
    const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    expect(dv.getUint16(12, true)).toBe((1 << 5) | 1); // month=1, day=1, year=1980
    expect(dv.getUint16(10, true)).toBe(0); // 00:00:00
    expect(readZipDirectory(zip)).toEqual([
      { name: 'epoch.csv', crc: crc32(encoder.encode('x')), size: 1, method: 0 },
    ]);
  });
});
