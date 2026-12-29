import { describe, expect, it } from 'vitest';
import { buildVersion } from './buildVersion';
import { version } from '../../../package.json';

describe('buildVersion', () => {
  it('reports the package version and a null commit when unstamped', () => {
    expect(buildVersion(undefined)).toEqual({ version, commit: null });
    expect(buildVersion('  ')).toEqual({ version, commit: null });
  });

  it('trims and caps a stamped commit', () => {
    expect(buildVersion(' abc123 ')).toEqual({ version, commit: 'abc123' });
    expect(buildVersion('a'.repeat(64)).commit).toHaveLength(40);
  });
});
