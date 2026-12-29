import { version } from '../../../package.json';

/**
 * Deployed-build identity for /api/health: the package version (always
 * available at build time) plus the CI-stamped BUILD_SHA when the deploy
 * pipeline provides one. Neither leaks configuration; together they let
 * anyone confirm which revision a hostname is actually serving.
 */
export function buildVersion(buildSha: string | undefined): {
  version: string;
  commit: string | null;
} {
  const commit = buildSha?.trim();
  return { version, commit: commit ? commit.slice(0, 40) : null };
}
