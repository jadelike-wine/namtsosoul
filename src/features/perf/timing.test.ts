import { describe, expect, it } from 'vitest';
import { createRequestTiming, timingExposed, timingSampled } from './timing';

describe('createRequestTiming', () => {
  it('records marks and renders a Server-Timing header', () => {
    const timing = createRequestTiming(() => 0);
    timing.mark('shell', 12.34);
    timing.mark('graph', 45);
    expect(timing.segments()).toEqual([
      { name: 'shell', durMs: 12.3 },
      { name: 'graph', durMs: 45 },
    ]);
    expect(timing.header()).toBe('shell;dur=12.3, graph;dur=45');
  });

  it('ignores invalid durations', () => {
    const timing = createRequestTiming(() => 0);
    timing.mark('nan', Number.NaN);
    timing.mark('negative', -1);
    expect(timing.segments()).toEqual([]);
    expect(timing.header()).toBe('');
  });

  it('times async segments with the injected clock, even on throw', async () => {
    let clock = 100;
    const timing = createRequestTiming(() => clock);
    const value = await timing.time('loader', async () => {
      clock += 30;
      return 'ok';
    });
    expect(value).toBe('ok');
    await expect(
      timing.time('boom', async () => {
        clock += 5;
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    expect(timing.segments()).toEqual([
      { name: 'loader', durMs: 30 },
      { name: 'boom', durMs: 5 },
    ]);
  });
});

describe('timingExposed', () => {
  it('exposes in dev or with the debug parameter only', () => {
    expect(timingExposed(new URL('https://shop.example/'), true)).toBe(true);
    expect(timingExposed(new URL('https://shop.example/?__timing=1'), false)).toBe(true);
    expect(timingExposed(new URL('https://shop.example/'), false)).toBe(false);
    expect(timingExposed(new URL('https://shop.example/?__timing=0'), false)).toBe(false);
  });
});

describe('timingSampled', () => {
  it('samples about one request in twenty', () => {
    expect(timingSampled(() => 0.049)).toBe(true);
    expect(timingSampled(() => 0.05)).toBe(false);
    expect(timingSampled(() => 0.99)).toBe(false);
  });
});
