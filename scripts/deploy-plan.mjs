/**
 * The deploy sequence and its cache gate, as pure functions.
 *
 * deploy.mjs executes what this module returns and nothing else. That split
 * exists for one reason: the ordering — validate cache config BEFORE touching
 * remote state — is a safety property, and safety properties need regression
 * tests. A test cannot usefully run wrangler, but it can pin the plan and the
 * cache gate; reordering migrations above validation now fails a unit test
 * instead of silently reintroducing the remote-state hazard.
 */

/** Step names, in execution order, for a given flag combination. */
export function deployPlan({ skipBuild = false, preflightOnly = false } = {}) {
  const steps = [];
  if (!skipBuild) steps.push('build');
  // Gate runs before ANY remote mutation, in every variant.
  steps.push('cache-config');
  if (preflightOnly) return steps;
  steps.push('migrate', 'deploy', 'purge-if-cross-version');
  return steps;
}

/**
 * The cache flag gate: `cache.enabled` and the `CACHE_ENABLED` var must agree.
 *
 * The runtime cannot read the Wrangler config, so the Worker learns whether
 * Workers Caching is on from the var. If the two disagree, one of two silent
 * failures ships: caching on with the var off means content writes never
 * invalidate the storefront (stale until the TTL), and caching off with the var
 * on means every content write calls a purge plane that does not exist — which
 * is how a committed product save answered with an HTTP 500. Both are invisible
 * in code review of either file alone, so the deploy refuses.
 */
export function validateCacheFlag(config) {
  const caching = config?.cache?.enabled === true;
  const declared = config?.vars?.CACHE_ENABLED;
  const expectsOn = declared === 'true';
  if (caching === expectsOn) return { cacheEnabled: caching };
  throw new Error(
    `cache.enabled is ${caching} but vars.CACHE_ENABLED is ${JSON.stringify(declared)}. ` +
      'Set vars.CACHE_ENABLED to "true" when cache.enabled is true, and "false" (or remove it) ' +
      'when caching is off — see README → Caching. Shipping a mismatch either leaves the ' +
      'storefront stale after an admin change or makes content writes purge a cache that does not exist.',
  );
}

/**
 * Execute the plan against injected operations. This IS the step→side-effect
 * mapping — deploy.mjs supplies the real operations and adds nothing else, so
 * a test can run this exact function with spies and assert that a failing
 * cache-config gate leaves migrate/deploy uncalled against the SAME code that
 * runs here.
 *
 * ops: {
 *   build()              compile the artifact
 *   loadCacheConfig()    parse dist config → { crossVersion, origin?, secret? }
 *   migrate()            REMOTE mutation: apply D1 migrations
 *   deploy()             REMOTE mutation: ship the Worker
 *   purge(cacheConfig)   post-deploy cache purge
 * }
 *
 * Throws (rather than exiting) on a failed gate; the caller decides how to
 * report. Steps after a throw never run.
 */
export async function executeDeployPlan({ skipBuild = false, preflightOnly = false } = {}, ops) {
  let cacheConfig;
  const handlers = {
    build: () => ops.build(),
    'cache-config': () => {
      cacheConfig = ops.loadCacheConfig();
    },
    migrate: () => ops.migrate(),
    deploy: () => ops.deploy(),
    'purge-if-cross-version': async () => {
      if (cacheConfig?.crossVersion) await ops.purge(cacheConfig);
    },
  };
  for (const step of deployPlan({ skipBuild, preflightOnly })) {
    await handlers[step]();
  }
  return { cacheConfig };
}
