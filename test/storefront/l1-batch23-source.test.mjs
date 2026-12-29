import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('L1 batch23', () => {
  it('every MCP tool declares annotations, reads are readOnly', () => {
    const mcp = read('mcp/src/index.ts');
    const tools = [...mcp.matchAll(/registerTool\(\s*'([a-z_]+)',\s*\{([^}]*?)(?:description|annotations)/gs)];
    expect(tools.length).toBe(14);
    expect(mcp.match(/annotations:/g)).toHaveLength(14);
    expect(mcp.match(/readOnlyHint: true/g)).toHaveLength(10);
    expect(mcp).toContain(
      "annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }",
    );
  });

  it('intent root category edit page warns before a silent rename', () => {
    const page = read('src/pages/admin/categories/[id]/edit.astro');
    expect(page).toContain('isIntentRootCategory(category, intentRoot)');
    expect(page).toContain('按意图选购');
    expect(page).toContain('intentRoot');
  });
});
