import { describe, expect, it } from 'vitest';

// .mjs for the same reason as the sibling script tests: tsconfig's `types` is
// pinned to the Cloudflare types, so node builtins have no declarations here.
import { readdirSync } from 'node:fs';

/**
 * Migration numbers must be unique. Wrangler applies migrations in filename
 * order and records each by name, so two files sharing a number still run —
 * but the shared number stops meaning "the Nth change", review order gets
 * ambiguous, and two branches can each add "the next" number without either
 * noticing until both land.
 *
 * Legacy exception, frozen as an exact allowlist: 0002 exists twice
 * (0002_category_media.sql + 0002_page_translations.sql) and both have
 * already run, so neither may be renamed (renaming an applied migration
 * makes wrangler treat it as new and run it again). The allowlist names the
 * exact files, so a THIRD 0002 — or any other duplicate number — fails.
 * New migrations take the next unused number.
 */

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

const LEGACY_DUPLICATES = new Map([
  ['0002', ['0002_category_media.sql', '0002_page_translations.sql']],
]);

describe('migration numbering is unique', () => {
  const files = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql'));

  it('has migrations to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('every migration filename starts with a four-digit number', () => {
    for (const name of files) {
      expect(name, `${name}: migration filenames must start with NNNN_`).toMatch(/^\d{4}_/);
    }
  });

  it('no number is reused, beyond the frozen legacy 0002 pair', () => {
    const byNumber = new Map();
    for (const name of files) {
      const number = name.slice(0, 4);
      byNumber.set(number, [...(byNumber.get(number) ?? []), name].sort());
    }
    for (const [number, names] of byNumber) {
      if (names.length === 1) continue;
      expect(
        names,
        `migration number ${number} is used by ${names.join(', ')} — ` +
          'take the next unused number instead of reusing one',
      ).toEqual(LEGACY_DUPLICATES.get(number));
    }
  });
});
