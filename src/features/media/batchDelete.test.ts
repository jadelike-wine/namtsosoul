import { describe, expect, it } from 'vitest';
import { batchDeleteConfirm } from './batchDelete';

describe('batchDeleteConfirm', () => {
  it('reports the count and names so one box differs from a full page', () => {
    expect(batchDeleteConfirm(['a.webp'], false)).toContain('1 selected unused file (a.webp)');
    const many = batchDeleteConfirm(['a.webp', 'b.webp', 'c.webp', 'd.webp', 'e.webp'], false);
    expect(many).toContain('5 selected unused files');
    expect(many).toContain('a.webp, b.webp, c.webp and 2 more');
    expect(many).not.toContain('d.webp');
  });

  it('is bilingual and handles an empty selection', () => {
    expect(batchDeleteConfirm(['甲.webp', '乙.webp', '丙.webp', '丁.webp'], true)).toContain(
      '4 个未引用文件（甲.webp、乙.webp、丙.webp 等 4 个文件）',
    );
    expect(batchDeleteConfirm([], true)).toContain('尚未勾选');
    expect(batchDeleteConfirm([], false)).toContain('No files are selected');
  });
});
