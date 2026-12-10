import { describe, it, expect } from 'vitest';
import { encodeCsvDocument, guardFormulaInjection, parseCsv } from './csv';

/** Encode exactly one data row, so quoting assertions stay readable. */
function encodeRow(header: string[], row: string[], opts: { unguarded?: number[] } = {}): string {
  return encodeCsvDocument(header, [row], { bom: false, ...opts });
}

describe('shopify csv guardFormulaInjection', () => {
  it('prefixes the characters a spreadsheet executes as a formula', () => {
    expect(guardFormulaInjection('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(guardFormulaInjection('+1')).toBe("'+1");
    expect(guardFormulaInjection('@ref')).toBe("'@ref");
  });

  it('leaves negative numbers byte-for-byte so prices/costs still import as numbers', () => {
    expect(guardFormulaInjection('-5.00')).toBe('-5.00');
    expect(guardFormulaInjection('-0.5')).toBe('-0.5');
  });

  it('guards a leading "-" that only LOOKS numeric', () => {
    // "-5%off" starts like a number but is a discount label; a spreadsheet
    // would evaluate the whole cell, so it has to be guarded.
    expect(guardFormulaInjection('-5%off')).toBe("'-5%off");
    expect(guardFormulaInjection('-5%alcohol')).toBe("'-5%alcohol");
    // The negative numbers above still pass through untouched.
    expect(guardFormulaInjection('-5')).toBe('-5');
  });

  it('catches a formula hiding behind leading whitespace', () => {
    expect(guardFormulaInjection('  =SUM(A1)')).toBe("'  =SUM(A1)");
  });

  it('leaves an empty cell empty', () => {
    expect(guardFormulaInjection('')).toBe('');
  });
});

describe('shopify csv quoting', () => {
  it('quotes commas, quotes, CR and LF, doubling the inner quotes', () => {
    expect(encodeRow(['a', 'b'], ['x,y', 'plain'])).toBe('a,b\r\n"x,y",plain');
    expect(encodeRow(['a', 'b'], ['he said "hi"', 'plain'])).toBe('a,b\r\n"he said ""hi""",plain');
    expect(encodeRow(['a', 'b'], ['one\rtwo', 'plain'])).toBe('a,b\r\n"one\rtwo",plain');
    expect(encodeRow(['a', 'b'], ['one\ntwo', 'plain'])).toBe('a,b\r\n"one\ntwo",plain');
  });

  it('writes an empty field as an empty cell, never ""', () => {
    expect(encodeRow(['a', 'b'], ['', 'v'])).toBe('a,b\r\n,v');
  });
});

describe('shopify csv encodeCsvDocument', () => {
  it('starts with a UTF-8 BOM so Excel detects the encoding, unless bom:false', () => {
    expect(encodeCsvDocument(['a'], [['1']]).startsWith('\uFEFF')).toBe(true);
    expect(encodeCsvDocument(['a'], [['1']], { bom: false }).startsWith('\uFEFF')).toBe(false);
  });

  it('separates rows with CRLF', () => {
    const text = encodeCsvDocument(['a', 'b'], [['1', '2'], ['3', '4']], { bom: false });
    expect(text).toBe('a,b\r\n1,2\r\n3,4');
    expect(text.split('\r\n')).toHaveLength(3);
  });

  it('pads short rows to the header width so every record has the same arity', () => {
    expect(encodeCsvDocument(['a', 'b', 'c'], [['1']], { bom: false })).toBe('a,b,c\r\n1,,');
  });

  it('skips the formula guard only for the listed column indices', () => {
    const text = encodeRow(['Title', 'Price'], ['=SUM(A1)', '=SUM(A1)'], { unguarded: [1] });
    expect(text).toBe("Title,Price\r\n'=SUM(A1),=SUM(A1)");
  });
});

describe('shopify csv parseCsv round-trip', () => {
  const header = ['Handle', 'Title', 'Body'];
  const rows = [
    ['a-1', 'Plain', 'no special characters'],
    ['a-2', 'Comma, Inc.', 'He said "hi"\nthen left'],
  ];

  it('parses back what encodeCsvDocument wrote, including comma/quote/newline values', () => {
    const parsed = parseCsv(encodeCsvDocument(header, rows, { bom: false }));
    expect(parsed.header).toEqual(header);
    expect(parsed.rows).toEqual(rows);
  });

  it('round-trips its own BOM-prefixed output', () => {
    const parsed = parseCsv(encodeCsvDocument(header, rows));
    expect(parsed.header).toEqual(header);
    expect(parsed.rows).toEqual(rows);
  });

  it('puts the BOM inside the header line, never on a line of its own', () => {
    // A BOM pushed as its own element would leave a blank record above the
    // header — Excel and the Shopify importer would read that as a nameless
    // column set, and only the first line is BOM-bearing anyway.
    const text = encodeCsvDocument(header, rows);
    expect(text.startsWith('\uFEFFHandle')).toBe(true);
    expect(text.split('\r\n')[0]).toBe('\uFEFFHandle,Title,Body');
  });

  it('accepts CRLF, LF and bare CR line endings', () => {
    const expected = { header: ['a', 'b'], rows: [['1', '2'], ['3', '4']] };
    expect(parseCsv('a,b\r\n1,2\r\n3,4')).toEqual(expected);
    expect(parseCsv('a,b\n1,2\n3,4')).toEqual(expected);
    expect(parseCsv('a,b\r1,2\r3,4')).toEqual(expected);
  });

  it('strips the BOM it was written with', () => {
    expect(parseCsv('\uFEFFa,b\r\n1,2')).toEqual({ header: ['a', 'b'], rows: [['1', '2']] });
  });

  it('does not invent an empty row after a trailing newline', () => {
    expect(parseCsv('a,b\r\n1,2\r\n').rows).toEqual([['1', '2']]);
    expect(parseCsv('a,b\r\n1,2\n').rows).toEqual([['1', '2']]);
  });
});
