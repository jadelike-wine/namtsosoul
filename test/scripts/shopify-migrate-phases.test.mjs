import { describe, expect, it } from 'vitest';
import {
  COLLECTION_CREATE_MUTATION,
  COLLECTION_PUBLISHED_QUERY,
  CUSTOMER_BY_EMAIL_QUERY,
  CUSTOMER_EMAIL_CONSENT_MUTATION,
  CUSTOMER_SMS_CONSENT_MUTATION,
  METAFIELDS_SET_MUTATION,
  PAGE_CREATE_MUTATION,
  PRODUCT_BY_IDENTIFIER_QUERY,
  PRODUCTS_LIST_QUERY,
  PUBLICATIONS_QUERY,
  PUBLISHABLE_PUBLISH_MUTATION,
  URL_REDIRECT_CREATE_MUTATION,
  declaredVariables,
} from '../../tools/shopify-migrate/operations.ts';
import { createdUnpublished, isSettled } from '../../tools/shopify-migrate/checkpoint.ts';
import {
  ORDERS_PHASE_UNAVAILABLE,
  runCustomersPhase,
  runOrdersPhase,
  runPagesPhase,
  runProductsPhase,
  runRedirectsPhase,
} from '../../tools/shopify-migrate/phases.ts';
import {
  collectionCreateInput,
  pickOnlineStorePublication,
  publicationCandidates,
  runCollectionsPhase,
} from '../../tools/shopify-migrate/collections.ts';
import {
  metafieldCheckpointKey,
  metafieldsSetInput,
  runMetafieldsPhase,
} from '../../tools/shopify-migrate/metafields.ts';

/**
 * What each phase SENDS and what it RECORDS, on every outcome.
 *
 * The properties here are the ones reviews found were claimed but not true:
 * "a failed write is retried by the next run" (it was skipped — any checkpoint
 * entry at all counted as done), "run a dry run first" (the dry run's markers
 * then made the real run skip everything), "customers' marketing consent is
 * migrated" (it was sent through customerUpdate, whose own page says to use
 * the dedicated mutations), and "collections are migrated" (they were created
 * unpublished, so customers never saw them). Each phase is driven with a
 * scripted `graphql` and a real checkpoint map, run twice, and the SECOND run's
 * calls are what gets asserted.
 */

/** A `graphql` that answers from a queue and records every call. */
function script(responses = []) {
  const calls = [];
  const graphql = async (query, variables) => {
    calls.push({ query, variables });
    const next = responses.shift();
    if (next === undefined) {
      throw new Error(`unexpected GraphQL call #${calls.length}: ${query.slice(0, 60)}`);
    }
    return typeof next === 'function' ? next(variables) : next;
  };
  return { calls, graphql };
}

/** A call must carry exactly the variables its document declares — no more, no fewer. */
function expectMatchesDocument(call) {
  expect(Object.keys(call.variables).sort(), call.query).toEqual(declaredVariables(call.query).sort());
}

const log = () => undefined;
const PRODUCT = 'gid://shopify/Product/9';
const OTHER_PRODUCT = 'gid://shopify/Product/10';
const found = (id = PRODUCT) => ({ productByIdentifier: { id } });
const notFound = { productByIdentifier: null };

// ── metafields ─────────────────────────────────────────────────────────────

const metafield = (over = {}) => ({
  kind: 'product',
  source_id: 2,
  target: { handle: 'lake-bracelet' },
  namespace: 'minshop',
  key: 'short_description',
  value: 'Blue-green stones.',
  ...over,
});
const CONTENT = [
  metafield(),
  metafield({ key: 'specs', value: [{ name: 'Item Type', value: 'Bracelet' }] }),
  metafield({ key: 'design_story', value: 'A still lake.' }),
];
const setOk = { metafieldsSet: { metafields: [{ id: 'gid://shopify/Metafield/1' }], userErrors: [] } };
const setFails = (message) => ({
  metafieldsSet: { metafields: [], userErrors: [{ field: ['metafields', '0', 'type'], message }] },
});

describe('the metafields phase', () => {
  it('sends the official shape: ownerId inside each metafield input', async () => {
    const run = script([found(), setOk]);
    await runMetafieldsPhase({ rows: [metafield()], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    const [lookup, set] = run.calls;
    expect(lookup.query).toBe(PRODUCT_BY_IDENTIFIER_QUERY);
    expect(lookup.variables).toEqual({ identifier: { handle: 'lake-bracelet' } });
    expect(set.query).toBe(METAFIELDS_SET_MUTATION);
    expect(set.variables).toEqual({
      metafields: [
        {
          ownerId: PRODUCT,
          namespace: 'minshop',
          key: 'short_description',
          type: 'single_line_text_field',
          value: 'Blue-green stones.',
        },
      ],
    });
    run.calls.forEach(expectMatchesDocument);
  });

  it('records a set that returned userErrors as ERROR, not done', async () => {
    const checkpoint = {};
    const run = script([found(), setFails('Definition does not exist for minshop.short_description')]);

    const result = await runMetafieldsPhase({ rows: [metafield()], checkpoint, dryRun: false, graphql: run.graphql, log });

    expect(result).toMatchObject({ applied: 0, failed: 1, pending: 0 });
    expect(checkpoint['product-2-minshop.short_description']).toBe(
      'ERROR: Definition does not exist for minshop.short_description',
    );
  });

  it('RETRIES a failed set on the next run, and only that one', async () => {
    const checkpoint = {};
    // Run 1: short_description and design_story land, specs does not.
    await runMetafieldsPhase({
      rows: CONTENT,
      checkpoint,
      dryRun: false,
      graphql: script([found(), setOk, setFails('Invalid metafield type'), setOk]).graphql,
      log,
    });
    expect(checkpoint['product-2-minshop.specs']).toBe('ERROR: Invalid metafield type');

    // Run 2 after the cause is fixed.
    const run2 = script([found(), setOk]);
    const result = await runMetafieldsPhase({ rows: CONTENT, checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(result).toMatchObject({ applied: 1, failed: 0, pending: 0, skipped: 2 });
    expect(run2.calls).toHaveLength(2); // one lookup, ONE set
    expect(run2.calls[1].variables.metafields[0].key).toBe('specs');
    expect(checkpoint['product-2-minshop.specs']).toBe('done');

    // Run 3: nothing left to send.
    const run3 = script([]);
    const result3 = await runMetafieldsPhase({ rows: CONTENT, checkpoint, dryRun: false, graphql: run3.graphql, log });
    expect(result3.applied).toBe(0);
    expect(run3.calls).toHaveLength(0);
  });

  it('looks again for a product that was not on Shopify yet — and counts that field as NOT migrated', async () => {
    const checkpoint = {};
    const run1 = script([notFound]);
    const first = await runMetafieldsPhase({ rows: [metafield()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    expect(first).toMatchObject({ applied: 0, failed: 0, pending: 1, skipped: 0 });
    expect(run1.calls).toHaveLength(1); // the lookup only — nothing was set
    expect(checkpoint['product-2-minshop.short_description']).toBe('MISSING-TARGET');

    // The product is imported, and the next run sends it.
    const run2 = script([found(), setOk]);
    const second = await runMetafieldsPhase({ rows: [metafield()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, pending: 0 });
    expect(checkpoint['product-2-minshop.short_description']).toBe('done');
  });

  it('a dry run sends nothing and records nothing, so the real run after it sends everything', async () => {
    const checkpoint = {};
    const dry = script([]);
    const listed = await runMetafieldsPhase({ rows: CONTENT, checkpoint, dryRun: true, graphql: dry.graphql, log });

    expect(listed).toMatchObject({ total: 3, applied: 3 });
    expect(dry.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});

    // The real run that follows: every field is still to do.
    const real = script([found(), setOk, setOk, setOk]);
    const result = await runMetafieldsPhase({ rows: CONTENT, checkpoint, dryRun: false, graphql: real.graphql, log });

    expect(result).toMatchObject({ applied: 3, pending: 0, skipped: 0 });
    expect(real.calls.filter((c) => c.query === METAFIELDS_SET_MUTATION)).toHaveLength(3);
    expect(Object.values(checkpoint).every((v) => v === 'done')).toBe(true);
  });

  it('maps the minshop content fields to their metafield types', () => {
    const specs = [{ name: 'Item Type', value: 'Bracelet' }];
    expect(metafieldsSetInput(metafield({ key: 'specs', value: specs }), PRODUCT)).toMatchObject({
      type: 'json',
      value: JSON.stringify(specs),
    });
    expect(metafieldsSetInput(metafield({ key: 'design_story', value: 'A still lake.' }), PRODUCT)).toMatchObject({
      type: 'multi_line_text_field',
      value: 'A still lake.',
    });
    // A text value is sent as itself: stringifying it again would migrate
    // visible quote characters into the field.
    expect(metafieldsSetInput(metafield(), PRODUCT).value).toBe('Blue-green stones.');
    expect(metafieldCheckpointKey(metafield())).toBe('product-2-minshop.short_description');
  });

  it('a resource the export cannot address is left unsettled, without a call — and counts as NOT migrated', async () => {
    const checkpoint = {};
    const run = script([]);
    const warnings = [];
    const row = metafield({ kind: 'category', source_id: 5, target: { id: 3 } });

    const result = await runMetafieldsPhase({
      rows: [row],
      checkpoint,
      dryRun: false,
      graphql: run.graphql,
      log: (message) => warnings.push(message),
    });

    expect(result).toMatchObject({ total: 1, applied: 0, failed: 0, pending: 1, skipped: 0 });
    expect(run.calls).toHaveLength(0);
    expect(isSettled(checkpoint['category-5-minshop.short_description'])).toBe(false);
    // Counted as pending, so the only thing that says these values were NOT
    // migrated is this line — it is printed on every run.
    expect(warnings).toEqual([
      'warning: category metafield minshop.short_description cannot be addressed from this export ' +
        '(only products can) — NOT migrated by this CLI; set it by hand from metafields.json.',
    ]);
  });

  it('a dry run does not list one it could never send as "would be sent"', async () => {
    const checkpoint = {};
    const run = script([]);
    const lines = [];
    const rows = [
      metafield(),
      metafield({ kind: 'variant', source_id: 7, target: { id: 9 }, key: 'engraving' }),
    ];

    const listed = await runMetafieldsPhase({
      rows,
      checkpoint,
      dryRun: true,
      graphql: run.graphql,
      log: (message) => lines.push(message),
    });

    expect(listed).toMatchObject({ total: 2, applied: 1, pending: 1 });
    expect(run.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});
    expect(lines).toContainEqual(expect.stringContaining('warning: variant metafield minshop.engraving cannot be addressed'));
  });
});

// ── which publication is the Online Store ──────────────────────────────────

const ONLINE_STORE = 'gid://shopify/Publication/224761294';
const POS = 'gid://shopify/Publication/3316945';
const BUY_BUTTON = 'gid://shopify/Publication/4711';

const onlineStoreNode = (over = {}) => ({
  id: ONLINE_STORE,
  catalog: { title: 'Online Store', status: 'ACTIVE' },
  channels: { nodes: [{ name: 'Online Store' }] },
  ...over,
});
const publications = (nodes = [onlineStoreNode()]) => ({ publications: { nodes } });

describe('picking the publication collections are published to', () => {
  const onlineStore = { id: ONLINE_STORE, catalogTitle: 'Online Store', channelNames: ['Online Store'] };
  const pos = { id: POS, catalogTitle: 'Point of Sale', channelNames: ['Point of Sale'] };
  const buyButton = { id: BUY_BUTTON, catalogTitle: 'Buy Button', channelNames: ['Buy Button'] };

  it('uses the one asked for, even among several', () => {
    expect(pickOnlineStorePublication([onlineStore, pos, buyButton], BUY_BUTTON)).toEqual({
      id: BUY_BUTTON,
      how: 'the one given with --publication',
    });
  });

  it('the only publication on the store is the Online Store — whatever it is called', () => {
    expect(pickOnlineStorePublication([{ id: POS, catalogTitle: '网店的目录', channelNames: [] }])).toEqual({
      id: POS,
      how: 'the only publication on the store',
    });
  });

  it('among several, the one publication named "Online Store"', () => {
    expect(pickOnlineStorePublication([pos, onlineStore])).toMatchObject({ id: ONLINE_STORE });
    // …by its channel name when the catalog is called something else.
    expect(
      pickOnlineStorePublication([pos, { ...onlineStore, catalogTitle: 'Home' }]),
    ).toMatchObject({ id: ONLINE_STORE });
  });

  it('refuses to guess when the store has several and none, or two, carry that name', () => {
    const none = pickOnlineStorePublication([pos, buyButton]);
    expect(none.problem).toContain('cannot tell which publication is the Online Store');
    expect(none.problem).toContain(POS);
    expect(none.problem).toContain(BUY_BUTTON);
    expect(none.problem).toContain('--publication <id>');

    const two = pickOnlineStorePublication([onlineStore, { ...onlineStore, id: BUY_BUTTON }]);
    expect(two.problem).toContain('cannot tell which publication is the Online Store');
  });

  it('an asked-for publication the token cannot see is a problem, with the list to choose from', () => {
    const choice = pickOnlineStorePublication([onlineStore, pos], 'gid://shopify/Publication/404');

    expect(choice.problem).toContain('--publication gid://shopify/Publication/404 is not a publication this token can see');
    expect(choice.problem).toContain(POS);
  });

  it('no publication at all is a problem, not a publication with an empty id', () => {
    expect(pickOnlineStorePublication([]).problem).toContain('the token cannot see any publication');
  });

  it('narrows the query answer to what the choice depends on', () => {
    const candidates = publicationCandidates(
      publications([
        onlineStoreNode(),
        { id: POS, catalog: null, channels: { nodes: [{ name: 7 }, { handle: 'pos' }] } },
      ]),
    );

    expect(candidates).toEqual([
      { id: ONLINE_STORE, catalogTitle: 'Online Store', channelNames: ['Online Store'] },
      { id: POS, catalogTitle: null, channelNames: [] },
    ]);
  });
});

// ── collections ────────────────────────────────────────────────────────────

const collection = (over = {}) => ({
  source_id: 3,
  handle: 'bracelets',
  title: 'Bracelets',
  parent_id: null,
  product_handles: ['lake-bracelet', 'cord-bracelet'],
  ...over,
});
const GID = 'gid://shopify/Collection/31';
const created = (id = GID) => ({
  collectionCreate: { collection: { id }, userErrors: [] },
});
const createFails = (message) => ({ collectionCreate: { collection: null, userErrors: [{ field: ['title'], message }] } });
const publishOk = { publishablePublish: { userErrors: [] } };
const publishFails = (message) => ({
  publishablePublish: { userErrors: [{ field: ['input', '0', 'publicationId'], message }] },
});
const published = (yes = true) => ({ collection: { publishedOnPublication: yes } });

/** Lookups for the given handles, in order. */
const lookups = (ids) => ids.map((id) => (id === null ? notFound : found(id)));

/** One collection from nothing to published-and-verified. */
const wholeCollection = (id = GID) => [
  publications(),
  ...lookups([PRODUCT, OTHER_PRODUCT]),
  created(id),
  publishOk,
  published(),
];

describe('the collections phase', () => {
  it('creates a collection together with its whole membership in ONE write, then publishes it and reads that back', async () => {
    const run = script([...wholeCollection()]);

    const result = await runCollectionsPhase({ rows: [collection()], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    expect(result).toMatchObject({ applied: 1, failed: 0, pending: 0 });
    const create = run.calls.find((c) => c.query === COLLECTION_CREATE_MUTATION);
    expect(create.variables).toEqual({
      input: {
        handle: 'bracelets',
        title: 'Bracelets',
        sources: [
          {
            source: {
              title: 'Bracelets',
              inclusion: { selections: [{ productId: PRODUCT }, { productId: 'gid://shopify/Product/10' }] },
            },
          },
        ],
      },
    });
    run.calls.forEach(expectMatchesDocument);
  });

  it('creates, publishes, and only then calls the collection done', async () => {
    // "The created collection is unpublished by default": a collection that is
    // only created sits in the admin where customers never see it.
    const checkpoint = {};
    const run = script([...wholeCollection()]);
    const saves = [];

    const result = await runCollectionsPhase({
      rows: [collection()],
      checkpoint,
      dryRun: false,
      graphql: run.graphql,
      save: () => saves.push(Object.values(checkpoint).filter(isSettled).length),
      log,
    });

    expect(result.applied).toBe(1);
    expect(run.calls.map((c) => c.query)).toEqual([
      PUBLICATIONS_QUERY,
      PRODUCT_BY_IDENTIFIER_QUERY,
      PRODUCT_BY_IDENTIFIER_QUERY,
      COLLECTION_CREATE_MUTATION,
      PUBLISHABLE_PUBLISH_MUTATION,
      COLLECTION_PUBLISHED_QUERY,
    ]);
    expect(run.calls[4].variables).toEqual({ id: GID, input: [{ publicationId: ONLINE_STORE }] });
    expect(run.calls[5].variables).toEqual({ id: GID, publicationId: ONLINE_STORE });
    // Settled (a count of 1) only on the save after the read-back.
    expect(saves).toEqual([0, 1]);
    expect(checkpoint).toEqual({ 3: GID });
  });

  it('a settled collection is never touched again — and the publications are not even asked for', async () => {
    const checkpoint = {};
    await runCollectionsPhase({
      rows: [collection()],
      checkpoint,
      dryRun: false,
      graphql: script([...wholeCollection()]).graphql,
      log,
    });
    expect(checkpoint).toEqual({ 3: GID });

    const run2 = script([]);
    const result = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(result).toMatchObject({ applied: 0, skipped: 1 });
    expect(run2.calls).toHaveLength(0);
  });

  it('is NOT done when the publish was accepted but the collection does not read as published', async () => {
    const checkpoint = {};
    const run1 = script([publications(), ...lookups([PRODUCT, OTHER_PRODUCT]), created(), publishOk, published(false)]);

    const first = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    expect(first).toMatchObject({ applied: 0, failed: 1 });
    expect(checkpoint[3]).toBe(
      createdUnpublished(GID, 'publish was accepted, but the collection does not read as published to the Online Store'),
    );
    expect(isSettled(checkpoint[3])).toBe(false);

    // The next run publishes it — and does not create a second one.
    const run2 = script([publications(), publishOk, published()]);
    const second = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, failed: 0 });
    expect(run2.calls.some((c) => c.query === COLLECTION_CREATE_MUTATION)).toBe(false);
    expect(checkpoint[3]).toBe(GID);
  });

  it('a publish that returned userErrors keeps the GID, and the next run publishes instead of creating again', async () => {
    const checkpoint = {};
    const run1 = script([
      publications(),
      ...lookups([PRODUCT, OTHER_PRODUCT]),
      created(),
      publishFails('Publication does not exist or is not publishable'),
    ]);

    const first = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    expect(first).toMatchObject({ applied: 0, failed: 1 });
    expect(checkpoint[3]).toBe(
      createdUnpublished(GID, 'not published: Publication does not exist or is not publishable'),
    );

    const run2 = script([publications(), publishOk, published()]);
    const second = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, failed: 0 });
    expect(run2.calls.some((c) => c.query === COLLECTION_CREATE_MUTATION)).toBe(false); // no duplicate
    expect(run2.calls.find((c) => c.query === PUBLISHABLE_PUBLISH_MUTATION).variables.id).toBe(GID);
    expect(checkpoint[3]).toBe(GID);
  });

  it('a create that returned userErrors is recorded as ERROR and RETRIED whole on the next run', async () => {
    const checkpoint = {};
    const run1 = script([publications(), ...lookups([PRODUCT, OTHER_PRODUCT]), createFails('handle has already been taken')]);

    const first = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    // The old phase recorded the collection BEFORE connecting its products, so
    // a failure after that point left a "finished" collection with no members.
    expect(first).toMatchObject({ applied: 0, failed: 1 });
    expect(checkpoint[3]).toBe('ERROR: handle has already been taken');
    expect(isSettled(checkpoint[3])).toBe(false);

    const run2 = script([...wholeCollection()]);
    const second = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, failed: 0, skipped: 0 });
    // The retry carries the full membership again.
    const create = run2.calls.find((c) => c.query === COLLECTION_CREATE_MUTATION);
    expect(create.variables.input.sources[0].source.inclusion.selections).toHaveLength(2);
    expect(checkpoint[3]).toBe(GID);
  });

  it('does not create a collection whose product is missing, and creates it once the product is', async () => {
    const checkpoint = {};
    const run1 = script([publications(), ...lookups([PRODUCT, null])]);

    const first = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    // No half-filled collection: nothing was created.
    expect(run1.calls.some((c) => c.query === COLLECTION_CREATE_MUTATION)).toBe(false);
    expect(first.failed).toBe(1);
    expect(checkpoint[3]).toBe('ERROR: product not found: cord-bracelet');

    const run2 = script([...wholeCollection()]);
    const second = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second.applied).toBe(1);
    expect(checkpoint[3]).toBe(GID);
  });

  it('creates NOTHING when it cannot tell which publication is the Online Store', async () => {
    // An unpublished collection is invisible to customers, so a collection that
    // could not be published must not be created either.
    const checkpoint = {};
    const lines = [];
    // Two publications, neither named "Online Store": not something to guess between.
    const run = script([
      publications([
        { id: POS, catalog: null, channels: { nodes: [] } },
        { id: BUY_BUTTON, catalog: null, channels: { nodes: [] } },
      ]),
    ]);
    const rows = [collection(), collection({ source_id: 4, handle: 'featured', title: 'Featured' })];

    const result = await runCollectionsPhase({
      rows,
      checkpoint,
      dryRun: false,
      graphql: run.graphql,
      log: (message) => lines.push(message),
    });

    expect(result).toMatchObject({ total: 2, applied: 0, failed: 2 });
    expect(run.calls).toHaveLength(1); // the publications query only
    expect(Object.values(checkpoint).every((v) => v.startsWith('ERROR: not created:'))).toBe(true);
    expect(lines.join('\n')).toContain('cannot tell which publication is the Online Store');
    expect(lines.join('\n')).toContain('--publication <id>');
  });

  it('publishes to the publication asked for', async () => {
    const run = script([publications([onlineStoreNode(), { id: POS, catalog: null, channels: { nodes: [] } }]), ...wholeCollection().slice(1)]);

    await runCollectionsPhase({ rows: [collection()], checkpoint: {}, dryRun: false, graphql: run.graphql, publication: POS, log });

    expect(run.calls[0].query).toBe(PUBLICATIONS_QUERY);
    expect(run.calls.find((c) => c.query === PUBLISHABLE_PUBLISH_MUTATION).variables.input).toEqual([{ publicationId: POS }]);
  });

  it('asks for the publications once per run, and looks a product shared by two collections up once', async () => {
    const run = script([
      // The second collection's product was looked up for the first one.
      ...wholeCollection(),
      created('gid://shopify/Collection/32'),
      publishOk,
      published(),
    ]);

    await runCollectionsPhase({
      rows: [collection(), collection({ source_id: 4, handle: 'featured', title: 'Featured', product_handles: ['lake-bracelet'] })],
      checkpoint: {},
      dryRun: false,
      graphql: run.graphql,
      log,
    });

    expect(run.calls.filter((c) => c.query === PUBLICATIONS_QUERY)).toHaveLength(1);
    expect(run.calls.filter((c) => c.query === PRODUCT_BY_IDENTIFIER_QUERY)).toHaveLength(2);
  });

  it('a dry run lists the collection, sends nothing, records nothing', async () => {
    const checkpoint = {};
    const run = script([]);
    const lines = [];

    const result = await runCollectionsPhase({ rows: [collection()], checkpoint, dryRun: true, graphql: run.graphql, log: (m) => lines.push(m) });

    expect(result).toMatchObject({ applied: 1, pending: 0 });
    expect(run.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});
    expect(lines).toEqual([
      '[dry-run] collectionCreate bracelets (2 product(s)), then publish it to the Online Store',
    ]);
  });

  it('a collection with no products is created with no sources', () => {
    expect(collectionCreateInput(collection({ product_handles: [] }), [])).toEqual({ handle: 'bracelets', title: 'Bracelets' });
    // A handle listed twice is one selection.
    expect(collectionCreateInput(collection(), [PRODUCT, PRODUCT]).sources[0].source.inclusion.selections).toEqual([
      { productId: PRODUCT },
    ]);
  });
});

// ── pages ──────────────────────────────────────────────────────────────────

const page = (over = {}) => ({ key: 'pg_1', handle: 'shipping', title: 'Shipping', bodyHtml: '<p>Ship</p>', ...over });
const okPage = { pageCreate: { page: { id: 'gid://shopify/Page/5' }, userErrors: [] } };

describe('the pages phase', () => {
  it('creates a page through the `page` argument, with the documented field names', async () => {
    const run = script([okPage]);

    const result = await runPagesPhase({ rows: [page()], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    expect(result).toMatchObject({ applied: 1, failed: 0, pending: 0 });
    expect(run.calls[0].query).toBe(PAGE_CREATE_MUTATION);
    expect(run.calls[0].variables).toEqual({
      page: { title: 'Shipping', handle: 'shipping', body: '<p>Ship</p>', isPublished: true },
    });
    expectMatchesDocument(run.calls[0]);
  });

  it('retries a page that returned userErrors', async () => {
    const checkpoint = {};
    await runPagesPhase({
      rows: [page()],
      checkpoint,
      dryRun: false,
      graphql: script([{ pageCreate: { page: null, userErrors: [{ field: ['handle'], message: 'taken' }] } }]).graphql,
      log,
    });
    expect(checkpoint.pg_1).toBe('ERROR: taken');

    const run2 = script([okPage]);
    const second = await runPagesPhase({ rows: [page()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second.applied).toBe(1);
    expect(checkpoint.pg_1).toBe('gid://shopify/Page/5');
  });

  it('a dry run sends nothing and records nothing', async () => {
    const checkpoint = {};
    const run = script([]);

    const result = await runPagesPhase({ rows: [page()], checkpoint, dryRun: true, graphql: run.graphql, log });

    expect(result.applied).toBe(1);
    expect(run.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});
  });
});

// ── redirects ──────────────────────────────────────────────────────────────

const okRedirect = { urlRedirectCreate: { urlRedirect: { id: 'gid://shopify/UrlRedirect/8' }, userErrors: [] } };

describe('the redirects phase', () => {
  it('creates a URL redirect with path and target', async () => {
    const run = script([okRedirect]);

    const result = await runRedirectsPhase({
      rows: [{ from: '/products/old', to: '/products/new' }],
      checkpoint: {},
      dryRun: false,
      graphql: run.graphql,
      log,
    });

    expect(result).toMatchObject({ applied: 1, failed: 0, pending: 0 });
    expect(run.calls[0].query).toBe(URL_REDIRECT_CREATE_MUTATION);
    expect(run.calls[0].variables).toEqual({ urlRedirect: { path: '/products/old', target: '/products/new' } });
    expectMatchesDocument(run.calls[0]);
  });

  it('retries a redirect that returned userErrors; a self-redirect is never sent', async () => {
    const checkpoint = {};
    const rows = [{ from: '/a', to: '/b' }, { from: '/same', to: '/same' }];
    const fail = () => ({ urlRedirectCreate: { urlRedirect: null, userErrors: [{ field: ['path'], message: 'already exists' }] } });

    const first = await runRedirectsPhase({ rows, checkpoint, dryRun: false, graphql: script([fail()]).graphql, log });

    expect(first).toMatchObject({ applied: 0, failed: 1, pending: 0, skipped: 1 });
    expect(checkpoint['/a']).toBe('ERROR: already exists');

    const run2 = script([okRedirect]);
    const second = await runRedirectsPhase({ rows, checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second.applied).toBe(1);
    expect(checkpoint['/a']).toBe('gid://shopify/UrlRedirect/8');
  });

  it('says why a redirect is not sent, instead of counting it as skipped', async () => {
    const run = script([okRedirect]);
    const lines = [];

    const result = await runRedirectsPhase({
      rows: [{ from: '/same', to: '/same' }, { from: '/a', to: '/b' }],
      checkpoint: {},
      dryRun: false,
      graphql: run.graphql,
      log: (message) => lines.push(message),
    });

    expect(result).toMatchObject({ applied: 1, skipped: 1 });
    expect(lines).toEqual(['warning: redirect /same points at itself — not sent']);
  });

  it('a dry run sends nothing and records nothing', async () => {
    const checkpoint = {};
    const run = script([]);

    const result = await runRedirectsPhase({ rows: [{ from: '/a', to: '/b' }], checkpoint, dryRun: true, graphql: run.graphql, log });

    expect(result.applied).toBe(1);
    expect(run.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});
  });
});

// ── customers ──────────────────────────────────────────────────────────────

const consent = (over = {}) => ({ email: 'ada@example.com', emailMarketing: true, smsMarketing: false, ...over });
const CUSTOMER = 'gid://shopify/Customer/4';
const customerFound = { customerByIdentifier: { id: CUSTOMER } };
const emailOk = { customerEmailMarketingConsentUpdate: { customer: { id: CUSTOMER }, userErrors: [] } };
const smsOk = { customerSmsMarketingConsentUpdate: { customer: { id: CUSTOMER }, userErrors: [] } };

describe('the customers phase', () => {
  it('records consent through the DEDICATED mutations, with `customerId` inside the input', async () => {
    // customerUpdate's own page: "To set marketing consent, use the
    // `customerEmailMarketingConsentUpdate` or `customerSmsMarketingConsentUpdate`
    // mutations instead." The CLI used to send it through customerUpdate.
    const run = script([customerFound, emailOk, smsOk]);

    const result = await runCustomersPhase({
      rows: [consent({ smsMarketing: true })],
      checkpoint: {},
      dryRun: false,
      graphql: run.graphql,
      log,
    });

    expect(result).toMatchObject({ applied: 1, failed: 0, pending: 0 });
    expect(run.calls[0].query).toBe(CUSTOMER_BY_EMAIL_QUERY);
    expect(run.calls[0].variables).toEqual({ identifier: { emailAddress: 'ada@example.com' } });
    expect(run.calls[1].query).toBe(CUSTOMER_EMAIL_CONSENT_MUTATION);
    expect(run.calls[1].variables).toEqual({
      input: { customerId: CUSTOMER, emailMarketingConsent: { marketingState: 'SUBSCRIBED' } },
    });
    expect(run.calls[2].query).toBe(CUSTOMER_SMS_CONSENT_MUTATION);
    expect(run.calls[2].variables).toEqual({
      input: { customerId: CUSTOMER, smsMarketingConsent: { marketingState: 'SUBSCRIBED' } },
    });
    run.calls.forEach(expectMatchesDocument);
    expect(run.calls.some((c) => /customerUpdate\(/.test(c.query))).toBe(false);
  });

  it('sends only the consent that was given', async () => {
    const run = script([customerFound, emailOk]);

    await runCustomersPhase({ rows: [consent()], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    expect(run.calls.map((c) => c.query)).toEqual([CUSTOMER_BY_EMAIL_QUERY, CUSTOMER_EMAIL_CONSENT_MUTATION]);
  });

  it('does not touch a customer who asked for no marketing', async () => {
    const run = script([]);

    const result = await runCustomersPhase({ rows: [consent({ emailMarketing: false })], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    expect(result).toMatchObject({ total: 1, applied: 0, pending: 0, skipped: 1 });
    expect(run.calls).toHaveLength(0);
  });

  it('leaves a customer not on Shopify yet unrecorded — and counts that consent as NOT migrated', async () => {
    const checkpoint = {};
    const run1 = script([{ customerByIdentifier: null }]);
    const first = await runCustomersPhase({ rows: [consent()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    expect(first).toMatchObject({ applied: 0, failed: 0, pending: 1, skipped: 0 });
    expect(run1.calls).toHaveLength(1); // the lookup only
    expect(checkpoint).toEqual({});

    const run2 = script([customerFound, emailOk]);
    const second = await runCustomersPhase({ rows: [consent()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, pending: 0 });
    expect(checkpoint['ada@example.com']).toBe(CUSTOMER);
  });

  it('records a consent that returned userErrors as ERROR and retries it', async () => {
    const checkpoint = {};
    const run1 = script([customerFound, { customerEmailMarketingConsentUpdate: { customer: null, userErrors: [{ field: ['customerId'], message: 'nope' }] } }]);
    const first = await runCustomersPhase({ rows: [consent()], checkpoint, dryRun: false, graphql: run1.graphql, log });

    expect(first).toMatchObject({ failed: 1, pending: 0 });
    expect(checkpoint['ada@example.com']).toBe('ERROR: nope');

    const run2 = script([customerFound, emailOk]);
    const second = await runCustomersPhase({ rows: [consent()], checkpoint, dryRun: false, graphql: run2.graphql, log });

    expect(second).toMatchObject({ applied: 1, failed: 0 });
    expect(checkpoint['ada@example.com']).toBe(CUSTOMER);
  });

  it('stops at the first refused consent, so a refused email consent does not also send the SMS one', async () => {
    const run = script([
      customerFound,
      { customerEmailMarketingConsentUpdate: { customer: null, userErrors: [{ field: null, message: 'no address' }] } },
    ]);

    const result = await runCustomersPhase({ rows: [consent({ smsMarketing: true })], checkpoint: {}, dryRun: false, graphql: run.graphql, log });

    expect(result.failed).toBe(1);
    expect(run.calls).toHaveLength(2); // lookup, email consent — no SMS call
  });

  it('a dry run sends nothing and records nothing', async () => {
    const checkpoint = {};
    const run = script([]);

    const result = await runCustomersPhase({ rows: [consent()], checkpoint, dryRun: true, graphql: run.graphql, log });

    expect(result.applied).toBe(1);
    expect(run.calls).toHaveLength(0);
    expect(checkpoint).toEqual({});
  });
});

// ── products ───────────────────────────────────────────────────────────────

describe('the products phase', () => {
  const shopHolds = (count) => ({ products: { nodes: Array.from({ length: count }, (_, i) => ({ id: i })) } });

  it('reports products missing from the store as pending, not as nothing to do', async () => {
    const lines = [];
    const run = script([shopHolds(3)]);

    const result = await runProductsPhase({ expected: 5, dryRun: false, graphql: run.graphql, log: (m) => lines.push(m) });

    expect(result).toMatchObject({ total: 5, applied: 0, failed: 0, pending: 2, skipped: 3 });
    expect(run.calls[0].query).toBe(PRODUCTS_LIST_QUERY);
    expect(run.calls[0].variables).toEqual({ first: 250 });
    expect(lines.join('\n')).toContain('2 not imported yet');
  });

  it('a store that holds every product reads as complete', async () => {
    const exact = await runProductsPhase({ expected: 3, dryRun: false, graphql: script([shopHolds(3)]).graphql, log });
    expect(exact).toMatchObject({ pending: 0, skipped: 3 });

    // Products the store already had do not count against the CSV.
    const more = await runProductsPhase({ expected: 2, dryRun: false, graphql: script([shopHolds(5)]).graphql, log });
    expect(more).toMatchObject({ pending: 0, skipped: 2 });
  });

  it('a full page cannot be counted, and says so instead of claiming a number', async () => {
    const lines = [];
    const run = script([shopHolds(250)]);

    const result = await runProductsPhase({ expected: 300, dryRun: false, graphql: run.graphql, log: (m) => lines.push(m) });

    expect(result).toMatchObject({ pending: 0, skipped: 300 });
    expect(lines.join('\n')).toContain('the count was not checked');
  });

  it('a dry run sends nothing', async () => {
    const run = script([]);

    const result = await runProductsPhase({ expected: 4, dryRun: true, graphql: run.graphql, log });

    expect(result).toMatchObject({ total: 4, applied: 0 });
    expect(run.calls).toHaveLength(0);
  });
});

// ── saving the checkpoint ───────────────────────────────────────────────────

/**
 * A request can THROW — a dropped connection, a GraphQL error, an exhausted
 * retry — and that ends the run (the client rethrows; the entry point exits
 * non-zero). Whatever landed before it has to be on disk by then, or the
 * re-run sends those writes again and a create lands twice. So each phase is
 * run with three items, and a `save` that notes how many requests had been
 * made when it was called; `itemEnds` is the call at which each item becomes
 * complete.
 */
describe('the checkpoint is saved by the end of every completed item', () => {
  const foundCustomer = customerFound;
  const okCustomer = emailOk;
  const died = () => {
    throw new Error('connection reset');
  };
  const threeCollections = [1, 2, 3].map((n) => collection({ source_id: n, handle: `c${n}`, title: `C${n}`, product_handles: ['lake-bracelet'] }));

  const PHASES = [
    {
      name: 'pages',
      write: PAGE_CREATE_MUTATION,
      answers: [okPage, okPage, okPage],
      rerunAnswers: [okPage],
      itemEnds: [1, 2, 3],
      run: (graphql, save, checkpoint) =>
        runPagesPhase({
          rows: [1, 2, 3].map((n) => page({ key: `pg_${n}`, handle: `p${n}` })),
          checkpoint,
          dryRun: false,
          graphql,
          save,
          log,
        }),
    },
    {
      name: 'redirects',
      write: URL_REDIRECT_CREATE_MUTATION,
      answers: [okRedirect, okRedirect, okRedirect],
      rerunAnswers: [okRedirect],
      itemEnds: [1, 2, 3],
      run: (graphql, save, checkpoint) =>
        runRedirectsPhase({
          rows: [1, 2, 3].map((n) => ({ from: `/old-${n}`, to: `/new-${n}` })),
          checkpoint,
          dryRun: false,
          graphql,
          save,
          log,
        }),
    },
    {
      name: 'customers',
      write: CUSTOMER_EMAIL_CONSENT_MUTATION,
      answers: [foundCustomer, okCustomer, foundCustomer, okCustomer, foundCustomer, okCustomer],
      rerunAnswers: [foundCustomer, okCustomer],
      // A lookup, then the write.
      itemEnds: [2, 4, 6],
      run: (graphql, save, checkpoint) =>
        runCustomersPhase({
          rows: [1, 2, 3].map((n) => consent({ email: `c${n}@example.com` })),
          checkpoint,
          dryRun: false,
          graphql,
          save,
          log,
        }),
    },
    {
      name: 'collections',
      // A re-run publishes the third collection; it must not create it again.
      write: PUBLISHABLE_PUBLISH_MUTATION,
      answers: [
        publications(),
        found(),
        created('gid://shopify/Collection/31'),
        publishOk,
        published(),
        created('gid://shopify/Collection/32'),
        publishOk,
        published(),
        created('gid://shopify/Collection/33'),
        publishOk,
        published(),
      ],
      rerunAnswers: [publications(), publishOk, published()],
      // The shared product is looked up once (for the first collection); each
      // collection is complete at its read-back.
      itemEnds: [5, 8, 11],
      run: (graphql, save, checkpoint) =>
        runCollectionsPhase({
          rows: threeCollections,
          checkpoint,
          dryRun: false,
          graphql,
          save,
          log,
        }),
    },
    {
      name: 'metafields',
      write: METAFIELDS_SET_MUTATION,
      answers: [found(), setOk, setOk, setOk],
      rerunAnswers: [found(), setOk],
      itemEnds: [2, 3, 4],
      run: (graphql, save, checkpoint) =>
        runMetafieldsPhase({
          rows: ['a', 'b', 'c'].map((key) => metafield({ key })),
          checkpoint,
          dryRun: false,
          graphql,
          save,
          log,
        }),
    },
  ];

  for (const phase of PHASES) {
    it(`${phase.name}: each item is on disk by the end of its last request, before the next one starts`, async () => {
      const run = script([...phase.answers]);
      const savedAfterCalls = [];
      const checkpoint = {};

      await phase.run(run.graphql, () => savedAfterCalls.push(run.calls.length), checkpoint);

      for (const end of phase.itemEnds) {
        expect(savedAfterCalls, `item ending at call ${end}`).toContain(end);
      }
      expect(Object.values(checkpoint).filter(isSettled)).toHaveLength(3);
    });

    it(`${phase.name}: when the last request throws, the two items before it are already saved — and not sent again`, async () => {
      const run = script([...phase.answers.slice(0, -1), died]);
      const checkpoint = {};
      const snapshots = [];

      await expect(
        phase.run(run.graphql, () => snapshots.push({ ...checkpoint }), checkpoint),
      ).rejects.toThrow('connection reset');

      // What is on disk is what the last save wrote: two items settled.
      const onDisk = snapshots.at(-1);
      expect(Object.values(onDisk).filter(isSettled)).toHaveLength(2);

      // The re-run starts from that and sends ONE write.
      const rerun = script([...phase.rerunAnswers]);
      const result = await phase.run(rerun.graphql, () => undefined, onDisk);

      expect(result).toMatchObject({ applied: 1, failed: 0, skipped: 2 });
      expect(rerun.calls.filter((c) => c.query === phase.write)).toHaveLength(1);
    });
  }
});

// ── orders ─────────────────────────────────────────────────────────────────

describe('the orders phase', () => {
  it('cannot run against the pinned API version, and cannot send anything', async () => {
    // It takes no client, so there is no way to reach Shopify from it.
    const outcome = await runOrdersPhase();

    expect(outcome).toEqual({ unavailable: ORDERS_PHASE_UNAVAILABLE });
    expect(ORDERS_PHASE_UNAVAILABLE).toContain('OrderCreateOrderInput has no totalShipping / totalDiscount / currencyCode');
    expect(ORDERS_PHASE_UNAVAILABLE).toContain('a FINANCIAL write');
    expect(ORDERS_PHASE_UNAVAILABLE).toContain('no order was created');
  });
});
