import { describe, expect, it } from 'vitest';
import { optimize } from 'svgo';

describe('SVG optimizer selector compatibility', () => {
  it('applies compound selectors when inlining SVG styles', () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>.wrap > .leaf { fill: red } #shape { stroke: blue }</style><g class="wrap"><path id="shape" class="leaf" d="M0 0h10v10H0z"/></g></svg>`;
    const { data } = optimize(svg, { plugins: ['inlineStyles'] });
    expect(data).toContain('fill:red');
    expect(data).toContain('stroke:blue');
    expect(data).toContain('<path');
  });
});
