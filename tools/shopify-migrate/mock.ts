/**
 * The `--mock` transport: answers every operation locally, no network.
 *
 * It is a validator as much as a fake. A mock that hands back a canned success
 * for whatever document arrives proves nothing about the request — which is how
 * a broken product lookup sailed through `--mock` while Shopify would have
 * rejected it. So this transport refuses, loudly, any document that is not
 * byte-for-byte one of the reviewed documents in operations.ts, and reports the
 * pinned API version the way a healthy store does.
 *
 * What it still cannot tell you: whether a REAL store accepts the request. That
 * needs a development store and a token.
 *
 * It can also fail on cue (`SHOPIFY_MOCK_FAIL_AFTER`), so that "a run dies
 * mid-phase" is a case the end-to-end tests can produce deliberately.
 */

import process from 'node:process';
import { API_VERSION, ShopifyClient, type GraphqlResult } from './client.ts';
import { OPERATIONS, identifyOperation } from './operations.ts';

let seq = 0;
const nextId = () => `gid://shopify/Mock/${++seq}`;

/** A stable GID per handle, so one product resolves to one id all run. */
const idFor = (kind: 'Product' | 'Customer', key: string) => `gid://shopify/${kind}/mock-${key}`;

export interface MockTransportOptions {
  /**
   * Throw — the way a dropped connection does — instead of answering the
   * (n+1)-th MUTATION. Reads never fail, so a test can say exactly which write
   * the run dies on.
   */
  failAfterMutations?: number;
}

/**
 * The mock store holds nothing whose handle or email starts with this. A test
 * can therefore name a product or customer the store is missing — the state a
 * real store is in before products.csv / customers.csv are imported.
 */
export const NOT_ON_MOCK_STORE = 'missing-';

/**
 * The mock store has no metafield definition for a namespace starting with
 * this, so setting one is refused the way a real store refuses it — the cause
 * the migration guide names for a failed `metafields` phase.
 */
export const NO_DEFINITION_ON_MOCK_STORE = 'undefined-';

/** The one publication of the mock store: a single-channel shop. */
const ONLINE_STORE = {
  id: 'gid://shopify/Publication/mock-online-store',
  catalog: { title: 'Online Store', status: 'ACTIVE' },
  channels: { nodes: [{ name: 'Online Store' }] },
};

/**
 * Answer one GraphQL call from built-in responses. Throws on a document that is
 * structurally invalid or not in the reviewed set — never a silent success.
 *
 * The mock store remembers what was published to it, so `collectionPublished`
 * answers from state: a collection reads as published only after a
 * `publishablePublish` for it was answered — the same read-back a real run does.
 */
export function createMockTransport(
  options: MockTransportOptions = {},
): (query: string, variables: Record<string, unknown>) => Promise<GraphqlResult> {
  let mutations = 0;
  const published = new Set<string>();
  return async (query, variables) => {
    const operation = identifyOperation(query);
    const identifier = (variables.identifier ?? {}) as { handle?: string; emailAddress?: string };
    const ok = (payload: unknown): GraphqlResult => ({ data: payload, apiVersion: API_VERSION });

    if (OPERATIONS[operation].trimStart().startsWith('mutation')) {
      mutations++;
      if (mutations > (options.failAfterMutations ?? Infinity)) {
        throw new Error('mock: simulated network failure');
      }
    }

    switch (operation) {
      case 'productsList':
        return ok({ products: { nodes: [{ id: idFor('Product', 'tee'), handle: 'tee', title: 'Mock' }] } });
      case 'productByIdentifier': {
        const handle = identifier.handle ?? '';
        return ok({
          productByIdentifier: handle.startsWith(NOT_ON_MOCK_STORE) ? null : { id: idFor('Product', handle) },
        });
      }
      case 'customerByIdentifier': {
        const email = identifier.emailAddress ?? '';
        return ok({
          customerByIdentifier: email.startsWith(NOT_ON_MOCK_STORE) ? null : { id: idFor('Customer', email) },
        });
      }
      case 'publications':
        return ok({ publications: { nodes: [ONLINE_STORE] } });
      case 'collectionPublished':
        return ok({ collection: { publishedOnPublication: published.has(String(variables.id)) } });
      case 'collectionCreate':
        return ok({ collectionCreate: { collection: { id: nextId() }, userErrors: [] } });
      case 'publishablePublish':
        published.add(String(variables.id));
        return ok({ publishablePublish: { userErrors: [] } });
      case 'customerEmailConsent':
        return ok({ customerEmailMarketingConsentUpdate: { customer: { id: nextId() }, userErrors: [] } });
      case 'customerSmsConsent':
        return ok({ customerSmsMarketingConsentUpdate: { customer: { id: nextId() }, userErrors: [] } });
      case 'pageCreate':
        return ok({ pageCreate: { page: { id: nextId() }, userErrors: [] } });
      case 'metafieldsSet': {
        const [first] = (variables.metafields ?? []) as Array<{ namespace: string; key: string }>;
        if (first?.namespace.startsWith(NO_DEFINITION_ON_MOCK_STORE)) {
          return ok({
            metafieldsSet: {
              metafields: [],
              userErrors: [
                { field: ['metafields', '0', 'type'], message: `Definition does not exist for ${first.namespace}.${first.key}` },
              ],
            },
          });
        }
        return ok({ metafieldsSet: { metafields: [{ id: nextId() }], userErrors: [] } });
      }
      case 'urlRedirectCreate':
        return ok({ urlRedirectCreate: { urlRedirect: { id: nextId() }, userErrors: [] } });
    }
    // Nothing after the switch on purpose: `operation` is one of the registry
    // names, so a name added to operations.ts without a response here fails
    // the type check ("function lacks ending return statement") instead of
    // falling through to a made-up success.
  };
}

/**
 * `SHOPIFY_MOCK_FAIL_AFTER=<n>` — read only by `--mock`, never by a run against
 * a store. It lets the crash path be exercised through the real entry point: a
 * run that dies mid-phase keeps the writes that landed before it.
 */
function failAfterFromEnv(): number | undefined {
  const raw = process.env.SHOPIFY_MOCK_FAIL_AFTER;
  if (raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    throw new Error('SHOPIFY_MOCK_FAIL_AFTER must be a whole number of mutations, or unset');
  }
  return n;
}

/** A client whose every call is answered by {@link createMockTransport}. */
export function createMockClient(storeDomain: string, options: MockTransportOptions = {}): ShopifyClient {
  return new ShopifyClient({
    storeDomain,
    token: 'shpat_mock',
    transport: createMockTransport({ failAfterMutations: options.failAfterMutations ?? failAfterFromEnv() }),
  });
}
