import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

// Admin copy must be ONE language per request. Before the i18n pass, screens
// such as the FAQ library and story-block editor shipped literal
// "English / 中文" labels, so a reader in either language saw both. Keeping
// the check at the source level catches reintroduction in SSR templates,
// client-script strings, aria-labels, placeholders and API copy alike — no
// registry can enforce that from one dictionary.

const ROOTS = [
  'src/pages/admin',
  'src/features/admin',
  'src/features/product-faq',
  'src/features/product-story',
  'src/features/products',
  'src/features/categories',
  'src/features/media',
  'src/components',
  'src/layouts',
];

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, files);
    else if (/\.(astro|ts)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(path.split(sep).join('/'));
  }
  return files;
}

// Only files that actually ship admin UI copy (or its pure data module).
const shipAdminCopy = (file) =>
  file.endsWith('.astro') ||
  /product-faq\/(model|db)\.ts$/.test(file) ||
  /product-story\/(db|errors)\.ts$/.test(file) ||
  /shopify\/checks\.ts$/.test(file);

const files = ROOTS.flatMap((root) => walk(root)).filter(shipAdminCopy);

const withoutComments = (source) =>
  source
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/[^\n]*/g, ' ');

// "English / 中文" or "中文 / English" inside one literal/text node.
const PREJOINED = /[A-Za-z][A-Za-z0-9'’(),.:;!?…\- ]*\s+\/\s+[\u4e00-\u9fff]|[\u4e00-\u9fff][\u4e00-\u9fffA-Za-z0-9，。、：；！？（）()…·\- ]*\s+\/\s+[A-Za-z]/g;

describe('admin interface copy', () => {
  it('never ships pre-joined English / 中文 UI strings', () => {
    const offenders = [];
    for (const file of files) {
      const source = withoutComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(PREJOINED)) {
        offenders.push(`${file}: ${match[0].trim()}`);
      }
    }
    expect(offenders, 'Join the two translations with localeFromCookie/`zh ? … : …` instead').toEqual([]);
  });

  it('scans the files that previously broke and the shared language plumbing', () => {
    // Guards against the guard silently scanning nothing (renamed folders etc.).
    for (const file of [
      'src/pages/admin/product-faqs.astro',
      'src/pages/admin/story-blocks.astro',
      'src/features/product-faq/Assignments.astro',
      'src/features/product-story/Assignments.astro',
      'src/features/admin/RemoteAssociations.astro',
      'src/components/Pagination.astro',
      'src/layouts/AdminLayout.astro',
    ]) {
      expect(files, `${file} should be covered by the bilingual-copy scan`).toContain(file);
    }
  });
});
