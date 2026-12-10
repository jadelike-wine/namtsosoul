/**
 * RFC 4180 CSV codec with the extras a migration file needs.
 *
 * - Correct quoting for commas, double quotes, newlines, and leading
 *   whitespace in every field.
 * - Formula-injection guard: a field that STARTS with `=`, `+`, or `@` —
 *   or with `-` followed by a non-number — is prefixed with a single quote.
 *   Spreadsheet apps treat that as a literal character, so the value still
 *   displays but never executes as a formula. Plain numbers (including
 *   negatives like `-5.00`) pass through untouched.
 * - UTF-8 BOM on the head so Excel opens the file in the right encoding.
 *
 * Pure module: no cloudflare:workers imports, so it is unit-tested directly.
 */

/** Prefixes that can turn a spreadsheet cell into a formula on open. */
const FORMULA_PREFIXES = ['=', '+', '-', '@'];

/** A field that is entirely a negative decimal number (`-5`, `-5.00`). */
const PLAIN_NEGATIVE_NUMBER = /^-\d+(\.\d+)?$/;

/**
 * Guard one field: return it unchanged unless it would be executed as a
 * formula by a spreadsheet app, in which case return it with a leading
 * single quote. Multi-line and other special characters are handled by the
 * quoting pass, which runs afterwards.
 *
 * A `-` prefix is NOT guarded when the rest parses as a number, so negative
 * prices, costs, and weight values export byte-for-byte as the merchant
 * expects: `-5.00` stays `-5.00`, while `-5%off` becomes `'-5%off`.
 */
export function guardFormulaInjection(value: string): string {
  const trimmed = value.trimStart();
  if (trimmed.length === 0) return value;
  for (const p of FORMULA_PREFIXES) {
    if (trimmed.startsWith(p)) {
      // `-5.00` is a plain number and must survive byte-for-byte, but `-5%off`
      // only LOOKS numeric at the front — spreadsheets evaluate it, so the test
      // has to cover the entire field, not just the first character after `-`.
      if (p === '-' && PLAIN_NEGATIVE_NUMBER.test(trimmed)) {
        return value;
      }
      return `'${value}`;
    }
  }
  return value;
}

/** Quote one field for CSV output. Empty → empty cell (no quotes). */
function quoteField(value: string): string {
  if (value === '') return '';
  // A field needs quotes when it contains the delimiter, a quote, or a line
  // break. \r and \n are both possible (HTML bodies are a common source).
  // Leading whitespace is quoted too: readers that trim unquoted fields would
  // otherwise silently eat it.
  if (/[",\r\n]/.test(value) || /^\s/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/**
 * Encode a whole CSV document: optional BOM + header row + one row per
 * record. The BOM (U+FEFF) makes Excel detect UTF-8; RFC 4180 files without
 * it also parse fine, so the flag exists for tools that byte-compare.
 *
 * `unguarded` lists column indices that hold numbers or URLs and must not be
 * formula-guarded (a `'` prefix on a price would import as text in Shopify).
 */
export function encodeCsvDocument(
  header: string[],
  rows: string[][],
  opts: { bom?: boolean; unguarded?: number[] } = {},
): string {
  const unguarded = new Set(opts.unguarded ?? []);
  const lines: string[] = [header.map(quoteField).join(',')];
  for (const row of rows) {
    lines.push(
      header
        .map((_, i) => {
          const v = row[i] ?? '';
          return quoteField(unguarded.has(i) ? v : guardFormulaInjection(v));
        })
        .join(','),
    );
  }
  // The BOM goes INSIDE the first line, not on a line of its own — pushing it as
  // a separate element would put a blank record above the header, which the
  // importer reads as a nameless column set.
  const bom = opts.bom === false ? '' : '\uFEFF';
  return bom + lines.join('\r\n');
}

/**
 * Parse a CSV document back to (header, rows). Used by the validators and by
 * tests round-tripping a generated file. Supports quoted fields, doubled
 * quotes, and CRLF/LF/CR line endings.
 */
export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  // Strip a BOM if the file was written with one.
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inQuotes) {
      if (ch === '"') {
        if (body[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      // \r may be followed by \n (CRLF) or end the line (CR).
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
      if (body[i + 1] === '\n') i++;
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  // Final field/row (a trailing newline already closed the last row).
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return { header: [], rows: [] };
  return { header: rows[0], rows: rows.slice(1) };
}
