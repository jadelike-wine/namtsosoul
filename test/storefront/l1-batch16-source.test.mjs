import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read=(p)=>readFileSync(new URL(`../../${p}`,import.meta.url),'utf8');
describe('l1 batch16',()=>{
 it('consent expires and reject clears ga',()=>{const s=read('src/features/analytics/Analytics.astro');expect(s).toContain('MAX_AGE');expect(s).toContain('clearGa');});
 it('og locale both',()=>{const s=read('src/layouts/Layout.astro');expect(s).toContain('og:locale:alternate');});
 it('card low stock',()=>{expect(read('src/design/ProductCard.astro')).toContain('card-low-stock');expect(read('src/features/products/styles.ts')).toContain('low_stock');});
});
