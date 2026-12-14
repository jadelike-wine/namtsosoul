import { describe, expect, it } from 'vitest';
import { API_VERSION, RESUME_HINT, SERVED_VERSION_HEADER, ShopifyClient, assertServedVersion } from '../../tools/shopify-migrate/client.ts';
import { OPERATIONS } from '../../tools/shopify-migrate/operations.ts';
import { NOT_ON_MOCK_STORE, createMockTransport } from '../../tools/shopify-migrate/mock.ts';

/**
 * The version policy, and a `--mock` that checks what it is handed.
 *
 * The CLI used to call a retired API version (2024-10). Shopify does not error
 * on that: it "falls forward" to the oldest supported version and only says so
 * in a response header — so every request would have run against a schema
 * nobody had checked, silently. And the mock transport used to return a canned
 * success for any document at all, so `--mock` proved nothing about a request.
 *
 * What these tests still cannot show: that a real store accepts the requests.
 * That needs a development store and a token.
 */

/**
 * The stable versions listed on shopify.dev/docs/api/usage/versioning, read
 * 2026-12-13. Each is supported for at least 12 months after release. When the
 * pinned version is moved, this table is what forces the move to be a
 * deliberate, re-verified one rather than an edit to a string.
 */
const SUPPORTED_STABLE_ON_2026_12_13 = ['2026-01', '2026-04', '2026-07', '2026-10'];

const STORE = 'your-store.myshopify.com';
const noWait = { ready: async () => undefined };

/** A client whose HTTP layer answers from a queue of [status, body, servedVersion]. */
function clientWith(responses) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const [status, body, served] = responses.shift();
    return new Response(JSON.stringify(body), {
      status,
      headers: served === null ? {} : { [SERVED_VERSION_HEADER]: served },
    });
  };
  const client = new ShopifyClient({ storeDomain: STORE, token: 'shpat_secret', fetchImpl, limiter: noWait });
  return { client, calls };
}

const OK = [200, { data: { ok: true } }, API_VERSION];

describe('the pinned API version', () => {
  it('is one Shopify supports, and is the latest stable version', () => {
    expect(SUPPORTED_STABLE_ON_2026_12_13).toContain(API_VERSION);
    expect(API_VERSION).toBe('2026-10');
    // The version the CLI used to call is retired.
    expect(SUPPORTED_STABLE_ON_2026_12_13).not.toContain('2024-10');
  });

  it('is in the endpoint URL; the token is in the header and nowhere else', async () => {
    const { client, calls } = clientWith([OK]);

    await client.graphql('query { x }', { a: 1 });

    expect(calls[0].url).toBe(`https://${STORE}/admin/api/${API_VERSION}/graphql.json`);
    expect(calls[0].init.headers['x-shopify-access-token']).toBe('shpat_secret');
    expect(calls[0].url).not.toContain('shpat_secret');
    expect(calls[0].init.body).not.toContain('shpat_secret');
    expect(calls[0].init.body).toBe(JSON.stringify({ query: 'query { x }', variables: { a: 1 } }));
  });
});

describe('assertServedVersion', () => {
  it('accepts the pinned version', () => {
    expect(() => assertServedVersion(API_VERSION)).not.toThrow();
  });

  it('rejects any other version, naming both', () => {
    expect(() => assertServedVersion('2026-01')).toThrow(
      /Shopify served Admin API version 2026-01, not the pinned 2026-10/,
    );
  });

  it('rejects a response that does not say which version it is', () => {
    expect(() => assertServedVersion(null)).toThrow(/Could not confirm which Admin API version Shopify served/);
    expect(() => assertServedVersion(undefined)).toThrow(/Could not confirm/);
  });
});

describe('ShopifyClient against a store', () => {
  it('returns the data when the store serves the pinned version', async () => {
    const { client } = clientWith([OK]);

    await expect(client.graphql('query { x }')).resolves.toEqual({ ok: true });
  });

  it('stops on a fall-forward instead of running against a version nobody checked', async () => {
    // 2024-10-style behaviour: the request "succeeds" — on a different schema.
    const { client, calls } = clientWith([[200, { data: { ok: true } }, '2026-01']]);

    await expect(client.graphql('mutation { x }')).rejects.toThrow(
      /served Admin API version 2026-01, not the pinned 2026-10.*Nothing further was sent/,
    );
    expect(calls).toHaveLength(1); // no retry, no second request
  });

  it('stops when the response does not report a version', async () => {
    const { client } = clientWith([[200, { data: { ok: true } }, null]]);

    await expect(client.graphql('query { x }')).rejects.toThrow(/Could not confirm which Admin API version/);
  });

  it('checks every response, not only the first', async () => {
    const { client } = clientWith([OK, [200, { data: { ok: true } }, '2026-04']]);

    await client.graphql('query { x }');
    await expect(client.graphql('query { y }')).rejects.toThrow(/served Admin API version 2026-04/);
  });

  it('throws a GraphQL errors array instead of returning it as data', async () => {
    const { client } = clientWith([[200, { errors: [{ message: 'Variable $handle is not defined' }] }, API_VERSION]]);

    await expect(client.graphql('query { x }')).rejects.toThrow(/GraphQL error: Variable \$handle is not defined/);
  });

  it('the preflight is a read, sent before anything else', async () => {
    const { client, calls } = clientWith([OK]);

    await client.verifyApiVersion();

    expect(calls).toHaveLength(1);
    const body = JSON.parse(calls[0].init.body);
    expect(body.query).toBe(OPERATIONS.productsList);
    expect(body.variables).toEqual({ first: 1 });
  });

  it('the preflight rejects a fall-forward, so no phase ever starts', async () => {
    const { client } = clientWith([[200, { data: { products: { nodes: [] } } }, '2026-01']]);

    await expect(client.verifyApiVersion()).rejects.toThrow(/served Admin API version 2026-01/);
  });
});

// A run can end on a request that THROWS rather than answers. What the operator
// is told then matters: the phases save the checkpoint after every landed
// write, so "re-run to resume" is true — and the old messages did not say it
// ("transient, will retry" named a retry that never happened in-process).
describe('a run that ends on a failed request', () => {
  it('a request that cannot reach the store says the progress is kept', async () => {
    const client = new ShopifyClient({
      storeDomain: STORE,
      token: 'shpat_secret',
      limiter: noWait,
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });

    const error = await client.graphql('mutation { x }').catch((e) => e);

    expect(error.message).toContain('could not reach your-store.myshopify.com: fetch failed');
    expect(error.message).toContain(RESUME_HINT);
  });

  it('a 5xx ends the run with the same message — it is not retried in-process', async () => {
    const { client, calls } = clientWith([[502, {}, API_VERSION]]);

    const error = await client.graphql('mutation { x }').catch((e) => e);

    expect(error.message).toBe(`Shopify API 502 — ${RESUME_HINT}`);
    expect(calls).toHaveLength(1);
  });

  it('an answer with no data at all (a rejected token) is an error, not `undefined` for a phase', async () => {
    // Shopify answers a bad token with 401 and `errors` as a STRING, which the
    // list check does not see.
    const { client } = clientWith([[401, { errors: '[API] Invalid API key or access token' }, API_VERSION]]);

    const error = await client.graphql('mutation { x }').catch((e) => e);

expect(error.message).toContain('Shopify API 401');
    expect(error.message).toContain('SHOPIFY_ADMIN_TOKEN');
    expect(error.message).toContain('Invalid API key or access token');
  });
});

describe('the mock transport', () => {
  const transport = createMockTransport();
  const variablesFor = {
    productsList: { first: 1 },
    productByIdentifier: { identifier: { handle: 'tee' } },
    customerByIdentifier: { identifier: { emailAddress: 'ada@example.com' } },
    publications: { first: 50 },
    collectionPublished: { id: 'gid://shopify/Mock/1', publicationId: 'gid://shopify/Publication/mock-online-store' },
    collectionCreate: { input: { title: 'Tees' } },
    publishablePublish: { id: 'gid://shopify/Mock/1', input: [{ publicationId: 'gid://shopify/Publication/mock-online-store' }] },
    customerEmailConsent: { input: { customerId: 'gid://shopify/Customer/1' } },
    customerSmsConsent: { input: { customerId: 'gid://shopify/Customer/1' } },
    pageCreate: { page: { title: 'Shipping' } },
    metafieldsSet: { metafields: [] },
    urlRedirectCreate: { urlRedirect: { path: '/a', target: '/b' } },
  };
  /** The GraphQL root field each document selects — what a real response is keyed by. */
  const rootField = {
    productsList: 'products',
    productByIdentifier: 'productByIdentifier',
    customerByIdentifier: 'customerByIdentifier',
    publications: 'publications',
    collectionPublished: 'collection',
    collectionCreate: 'collectionCreate',
    publishablePublish: 'publishablePublish',
    customerEmailConsent: 'customerEmailMarketingConsentUpdate',
    customerSmsConsent: 'customerSmsMarketingConsentUpdate',
    pageCreate: 'pageCreate',
    metafieldsSet: 'metafieldsSet',
    urlRedirectCreate: 'urlRedirectCreate',
  };
  const ONLINE_STORE = 'gid://shopify/Publication/mock-online-store';

  it('answers every reviewed document, reporting the pinned version', async () => {
    for (const [name, doc] of Object.entries(OPERATIONS)) {
      const result = await transport(doc, variablesFor[name]);

      expect(result.apiVersion, name).toBe(API_VERSION);
      expect(result.data, name).toHaveProperty(rootField[name]);
    }
  });

  it('gives one handle one GID, so a product is the same product all run', async () => {
    const first = await transport(OPERATIONS.productByIdentifier, { identifier: { handle: 'tee' } });
    const again = await transport(OPERATIONS.productByIdentifier, { identifier: { handle: 'tee' } });

    expect(first.data.productByIdentifier.id).toBe(again.data.productByIdentifier.id);
  });

  it('refuses a document nobody reviewed, instead of answering it with a success', async () => {
    await expect(transport('query { shop { name } }', {})).rejects.toThrow(/unreviewed GraphQL document/);
  });

  it('refuses the broken lookup the CLI used to send', async () => {
    const old = 'query($handle: String!) { products(first: 1, query: "product_handle:$handle") { nodes { id } } }';

    await expect(transport(old, { handle: 'tee' })).rejects.toThrow(/invalid GraphQL document.*\$handle appears inside a string literal/);
  });

  it('fails on cue: on the (n+1)-th mutation, and never on a read', async () => {
    const failing = createMockTransport({ failAfterMutations: 1 });
    const create = () => failing(OPERATIONS.pageCreate, { page: { title: 'A' } });

    // Reads do not count towards the failure.
    await failing(OPERATIONS.productByIdentifier, { identifier: { handle: 'tee' } });
    await failing(OPERATIONS.productByIdentifier, { identifier: { handle: 'tee' } });
    await expect(create()).resolves.toHaveProperty('data.pageCreate.page.id');
    await expect(create()).rejects.toThrow('simulated network failure');
  });

  it('never fails unless told to', async () => {
    const plain = createMockTransport();

    for (let i = 0; i < 40; i++) {
      await expect(plain(OPERATIONS.pageCreate, { page: { title: 'A' } })).resolves.toHaveProperty('data');
    }
  });

  it('a collection reads as published only after it was published', async () => {
    const store = createMockTransport();
    const gid = 'gid://shopify/Mock/7';
    const readBack = () => store(OPERATIONS.collectionPublished, { id: gid, publicationId: ONLINE_STORE });

    await expect(readBack()).resolves.toMatchObject({ data: { collection: { publishedOnPublication: false } } });
    await store(OPERATIONS.publishablePublish, { id: gid, input: [{ publicationId: ONLINE_STORE }] });
    await expect(readBack()).resolves.toMatchObject({ data: { collection: { publishedOnPublication: true } } });
  });

  it('does not hold a product or customer named as missing', async () => {
    await expect(
      transport(OPERATIONS.productByIdentifier, { identifier: { handle: `${NOT_ON_MOCK_STORE}tee` } }),
    ).resolves.toMatchObject({ data: { productByIdentifier: null } });
    await expect(
      transport(OPERATIONS.customerByIdentifier, { identifier: { emailAddress: `${NOT_ON_MOCK_STORE}ada@example.com` } }),
    ).resolves.toMatchObject({ data: { customerByIdentifier: null } });
  });
});
