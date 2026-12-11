import { describe, expect, it, vi } from 'vitest';
import {
  invalidateCacheTags,
  purgeCacheTags,
  purgeEntireCache,
  purgeProductCache,
  purgeStockProductCache,
  type CachePurger,
} from './purge';

const result = (success: boolean): CachePurgeResult => ({
  success,
  errors: success ? [] : [{ code: 429, message: 'rate limited' }],
});

const enabled = () => true;
const disabled = () => false;

describe('Workers cache purge', () => {
  it('purges normalized tags once on success', async () => {
    const purge = vi.fn(async () => result(true));
    await purgeCacheTags(['shell', 'catalog', 'shell'], { purge }, enabled);
    expect(purge).toHaveBeenCalledOnce();
    expect(purge).toHaveBeenCalledWith({ tags: ['catalog', 'shell'] });
  });

  it('falls back to purge-everything after a rejected tag purge', async () => {
    const purge = vi
      .fn<CachePurger['purge']>()
      .mockResolvedValueOnce(result(false))
      .mockResolvedValueOnce(result(true));
    await purgeCacheTags(['catalog'], { purge }, enabled);
    expect(purge.mock.calls).toEqual([
      [{ tags: ['catalog'] }],
      [{ purgeEverything: true }],
    ]);
  });

  it('throws when both purge attempts fail', async () => {
    const purge = vi.fn(async () => result(false));
    await expect(purgeCacheTags(['catalog'], { purge }, enabled)).rejects.toThrow(
      'could not be invalidated',
    );
    expect(purge).toHaveBeenCalledTimes(2);
  });

  it('purges only the affected product tags', async () => {
    const purge = vi.fn(async () => result(true));
    await purgeProductCache(['prod_z', 'prod_a', 'prod_z'], { purge }, enabled);
    expect(purge).toHaveBeenCalledWith({ tags: ['product:prod_a', 'product:prod_z'] });
  });

  it('purges the complete entrypoint cache for a deployment', async () => {
    const purge = vi.fn(async () => result(true));
    await purgeEntireCache({ purge });
    expect(purge).toHaveBeenCalledOnce();
    expect(purge).toHaveBeenCalledWith({ purgeEverything: true });
  });

  it('fails a deployment purge when Cloudflare rejects it', async () => {
    const purge = vi.fn(async () => result(false));
    await expect(purgeEntireCache({ purge })).rejects.toThrow('could not be purged');
    expect(purge).toHaveBeenCalledOnce();
  });

  it('does not turn a rate-limited stock transition into purge-everything', async () => {
    const purge = vi.fn(async () => result(false));
    await expect(
      purgeStockProductCache(['prod_a'], { purge }, enabled),
    ).resolves.toBeUndefined();
    expect(purge).toHaveBeenCalledOnce();
    expect(purge).toHaveBeenCalledWith({ tags: ['product:prod_a'] });
  });
});

// The property that matters for a content mutation: the D1 write is already
// committed, so a purge failure must be REPORTED, never raised. Raising it is
// what turned a completed product create/delete into a bare HTTP 500.
describe('invalidateCacheTags (content mutations)', () => {
  it('reports purged without throwing when the tag purge succeeds', async () => {
    const purge = vi.fn(async () => result(true));
    await expect(invalidateCacheTags(['catalog'], { purge }, enabled)).resolves.toEqual({
      status: 'purged',
    });
  });

  it('reports purged when the whole-cache fallback succeeds', async () => {
    const purge = vi
      .fn<CachePurger['purge']>()
      .mockResolvedValueOnce(result(false))
      .mockResolvedValueOnce(result(true));
    await expect(invalidateCacheTags(['catalog'], { purge }, enabled)).resolves.toEqual({
      status: 'purged',
    });
  });

  it('reports failed — not a throw — when both attempts are rejected, and logs it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const purge = vi.fn(async () => result(false));

    await expect(invalidateCacheTags(['catalog'], { purge }, enabled)).resolves.toMatchObject({
      status: 'failed',
    });

    const events = error.mock.calls
      .map(([line]) => (typeof line === 'string' ? JSON.parse(line) : null))
      .filter((entry) => entry?.event === 'workers_cache_purge_failed');
    expect(events.map((entry) => entry.mode)).toEqual(['tags', 'everything']);
    error.mockRestore();
  });

  it('reports failed when the purge API raises, and still attempts the fallback', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const purge = vi.fn(async () => {
      throw new Error('purge plane exploded');
    });

    await expect(invalidateCacheTags(['catalog'], { purge }, enabled)).resolves.toMatchObject({
      status: 'failed',
    });
    expect(purge).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('skips the purge entirely when Workers Caching is off', async () => {
    const purge = vi.fn(async () => result(false));
    await expect(invalidateCacheTags(['catalog'], { purge }, disabled)).resolves.toEqual({
      status: 'skipped',
    });
    // Nothing is cached, so no purge request is spent and nothing can fail.
    expect(purge).not.toHaveBeenCalled();
  });

  it('reports failed when caching is on but this runtime has no purge API', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // A purger without `purge` mirrors a runtime that cannot purge at all —
    // local dev, or a config that drifted from its Wrangler file.
    await expect(invalidateCacheTags(['catalog'], {} as CachePurger, enabled)).resolves.toMatchObject(
      { status: 'failed' },
    );
    error.mockRestore();
  });

  it('still rejects an invalid tag on an instance with caching off', async () => {
    // A tag Cloudflare would silently drop is a programming error, so it must
    // not hide behind the disabled switch.
    const purge = vi.fn(async () => result(true));
    await expect(invalidateCacheTags(['has space'], { purge }, disabled)).rejects.toThrow(
      'Invalid cache tag',
    );
    expect(purge).not.toHaveBeenCalled();
  });

  it('treats an empty tag set as nothing to do', async () => {
    const purge = vi.fn(async () => result(true));
    await expect(invalidateCacheTags([], { purge }, enabled)).resolves.toEqual({
      status: 'skipped',
    });
    expect(purge).not.toHaveBeenCalled();
  });
});

describe('purgeStockProductCache with caching off', () => {
  it('spends no purge request on an uncached instance', async () => {
    const purge = vi.fn(async () => result(true));
    await expect(
      purgeStockProductCache(['prod_a'], { purge }, disabled),
    ).resolves.toBeUndefined();
    expect(purge).not.toHaveBeenCalled();
  });
});
