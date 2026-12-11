import { describe, expect, it, vi } from 'vitest';
import { runWritebackSteps } from './steps';

type Code = 'file' | 'categories' | 'image';

const ok = () => async () => {};
const boom = (message: string) => async () => {
  throw new Error(message);
};

describe('admin write follow-up steps', () => {
  it('reports nothing when every step lands', async () => {
    await expect(
      runWritebackSteps<Code>([
        { code: 'file', run: ok() },
        { code: 'categories', run: ok() },
      ]),
    ).resolves.toEqual([]);
  });

  it('names the step that failed instead of failing the whole write', async () => {
    const onError = vi.fn();
    const failed = await runWritebackSteps<Code>(
      [
        { code: 'file', run: boom('r2 unavailable') },
        { code: 'categories', run: ok() },
      ],
      { onError },
    );
    expect(failed).toEqual(['file']);
    expect(onError).toHaveBeenCalledWith('file', expect.any(Error));
  });

  it('keeps going after a failure so one gap does not cost the others', async () => {
    const categories = vi.fn(ok());
    const failed = await runWritebackSteps<Code>([
      { code: 'image', run: boom('media claimed') },
      { code: 'categories', run: categories },
    ]);
    expect(failed).toEqual(['image']);
    expect(categories).toHaveBeenCalledOnce();
  });

  it('reports every failed step, in order, when several fail', async () => {
    const failed = await runWritebackSteps<Code>(
      [
        { code: 'file', run: boom('a') },
        { code: 'image', run: boom('b') },
      ],
      { onError: () => {} },
    );
    expect(failed).toEqual(['file', 'image']);
  });

  it('logs a failed step by default rather than swallowing it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await runWritebackSteps<Code>([{ code: 'categories', run: boom('d1 busy') }]);
    expect(error).toHaveBeenCalledOnce();
    expect(String(error.mock.calls[0][0])).toContain('categories');
    error.mockRestore();
  });
});
