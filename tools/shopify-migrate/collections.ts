/**
 * The collections phase: create each collection WITH its whole membership,
 * then publish it, and believe it is done only when it reads as published.
 *
 * Two properties of `collectionCreate` shape this phase.
 *
 * One write per collection. `collectionCreate` takes the collection and its
 * "sources" together — a manual member is a `selection` on a source — so
 * membership is not a second step that can half-fail. The phase this replaced
 * created the collection, recorded it as done, and only then connected its
 * products one by one; a failed connect left a collection that was checkpointed
 * as finished and never revisited. (That connect mutation no longer exists in
 * the pinned API version either: since 2026-07 a collection's membership is
 * defined by its sources.)
 *
 * And "the created collection is unpublished by default": a collection that is
 * created but not published to the Online Store exists in the admin and is
 * invisible to customers. So a collection counts as settled only after
 * `publishablePublish` succeeded AND the collection reads back as published.
 *
 * The rules that follow:
 *   - all-or-nothing on membership: every product handle is resolved BEFORE
 *     anything is created, and a collection with a missing product is not
 *     created at all;
 *   - the publication is identified before anything is created too — a
 *     collection that could not be published must not be created;
 *   - a collection is recorded as settled only when the create AND the publish
 *     both landed. In between, the checkpoint says `CREATED_UNPUBLISHED <gid>`,
 *     which is not settled: the next run publishes THAT collection instead of
 *     creating a second one.
 *
 * Shapes checked 2026-12-13 against the Admin GraphQL reference for
 * mutations/collectionCreate (`collection` argument), input-objects
 * CollectionCreateInput, CollectionCreateSourceTargetInput,
 * CollectionCreateConditionsSourceInput, CollectionCreateSourceInclusionInput,
 * CollectionInclusionProductSelectionInput; mutations/publishablePublish and
 * input-objects/PublicationInput; queries/publications, objects/Publication,
 * interfaces/Catalog and objects/Channel; queries/collection and
 * Collection.publishedOnPublication.
 */

import {
  COLLECTION_CREATE_MUTATION,
  COLLECTION_PUBLISHED_QUERY,
  PRODUCT_BY_IDENTIFIER_QUERY,
  PUBLICATIONS_QUERY,
  PUBLISHABLE_PUBLISH_MUTATION,
} from './operations.ts';
import { createdUnpublished, createdUnpublishedGid, isSettled } from './checkpoint.ts';
import { createdId, userErrorsOf, type PhaseDeps, type PhaseResult } from './phases.ts';

/** One entry of collections.json (see features/shopify mapping.ts). */
export interface ExportCollection {
  source_id: number;
  handle: string;
  title: string;
  /** Carried by the export for a nested-collections step this CLI does not perform. */
  parent_id: number | null;
  product_handles: string[];
}

/** The `CollectionCreateInput` the phase sends. */
export interface CollectionCreateInput {
  handle: string;
  title: string;
  /** Omitted for a collection with no products: an empty source list adds nothing. */
  sources?: Array<{
    source: {
      title: string;
      inclusion: { selections: Array<{ productId: string }> };
    };
  }>;
}

/**
 * The collection and its members as one argument. Members are explicit
 * selections with no conditions — exactly the membership the export records —
 * rather than a rule, because the export lists product handles and a guessed
 * rule (the old phase assumed every product was tagged with its category's
 * name) would silently match the wrong products or none.
 */
export function collectionCreateInput(c: ExportCollection, productGids: string[]): CollectionCreateInput {
  const selections = [...new Set(productGids)].map((productId) => ({ productId }));
  return {
    handle: c.handle,
    title: c.title,
    ...(selections.length > 0 ? { sources: [{ source: { title: c.title, inclusion: { selections } } }] } : {}),
  };
}

// ── Which publication is the Online Store ──────────────────────────────────

export interface PublicationCandidate {
  id: string;
  catalogTitle: string | null;
  channelNames: string[];
}

export type PublicationChoice = { id: string; how: string } | { problem: string };

/**
 * No field identifies the Online Store, and `Publication.name` is deprecated:
 * this display name is the only thing to match on. It is relied on ONLY when
 * exactly one publication carries it.
 */
const ONLINE_STORE = 'Online Store';

/** The publications query's answer, narrowed to what the choice depends on. */
export function publicationCandidates(res: unknown): PublicationCandidate[] {
  const nodes =
    (res as { publications?: { nodes?: Array<Record<string, unknown>> } } | null)?.publications?.nodes ?? [];
  return nodes.map((node) => {
    const catalog = node.catalog as { title?: unknown } | null | undefined;
    const channels = node.channels as { nodes?: Array<{ name?: unknown }> } | undefined;
    return {
      id: String(node.id),
      catalogTitle: typeof catalog?.title === 'string' ? catalog.title : null,
      channelNames: (channels?.nodes ?? []).flatMap((c) => (typeof c.name === 'string' ? [c.name] : [])),
    };
  });
}

/**
 * Which publication collections must be published to for customers to see
 * them. Chosen only when there is nothing to choose between: the one asked
 * for, the only one on the store, or the only one named "Online Store". Any
 * other case is a problem, not a guess — publishing to the wrong channel puts
 * a collection in front of the wrong customers, or in front of none.
 */
export function pickOnlineStorePublication(
  candidates: PublicationCandidate[],
  requested?: string | null,
): PublicationChoice {
  const listed =
    candidates.map((c) => `${c.id} (${c.catalogTitle ?? c.channelNames[0] ?? 'unnamed'})`).join(', ') || 'none';
  if (requested) {
    const chosen = candidates.find((c) => c.id === requested);
    return chosen
      ? { id: chosen.id, how: 'the one given with --publication' }
      : { problem: `--publication ${requested} is not a publication this token can see. Publications on the store: ${listed}.` };
  }
  if (candidates.length === 1) return { id: candidates[0].id, how: 'the only publication on the store' };
  if (candidates.length === 0) {
    return { problem: 'the token cannot see any publication — the custom app needs the read_publications scope.' };
  }
  const named = candidates.filter((c) => c.catalogTitle === ONLINE_STORE || c.channelNames.includes(ONLINE_STORE));
  if (named.length === 1) return { id: named[0].id, how: 'the one publication named "Online Store"' };
  return {
    problem:
      `cannot tell which publication is the Online Store (publications on the store: ${listed}). ` +
      'Pass --publication <id> to choose one.',
  };
}

/** Ask the store for its publications, then choose. */
export async function findOnlineStorePublication(
  graphql: PhaseDeps<never>['graphql'],
  requested: string | null | undefined,
): Promise<PublicationChoice> {
  return pickOnlineStorePublication(publicationCandidates(await graphql(PUBLICATIONS_QUERY, { first: 50 })), requested);
}

/**
 * Publish one collection and read it back: null when it is published, else why
 * not. "Accepted" is not "published" — the read-back is what makes a settled
 * collection one customers can actually see.
 */
async function publishCollection(
  graphql: PhaseDeps<never>['graphql'],
  gid: string,
  publicationId: string,
): Promise<string | null> {
  const res = await graphql(PUBLISHABLE_PUBLISH_MUTATION, { id: gid, input: [{ publicationId }] });
  const errors = userErrorsOf(res, 'publishablePublish');
  if (errors.length > 0) return `not published: ${errors.join('; ')}`;
  const check = (await graphql(COLLECTION_PUBLISHED_QUERY, { id: gid, publicationId })) as {
    collection?: { publishedOnPublication?: boolean } | null;
  };
  return check.collection?.publishedOnPublication === true
    ? null
    : 'publish was accepted, but the collection does not read as published to the Online Store';
}

// ── The phase ──────────────────────────────────────────────────────────────

export async function runCollectionsPhase(
  deps: PhaseDeps<ExportCollection> & { publication?: string | null },
): Promise<PhaseResult> {
  const log = deps.log ?? (() => undefined);
  const result: PhaseResult = { total: deps.rows.length, applied: 0, failed: 0, pending: 0, skipped: 0 };
  // A product in several collections resolves to the same GID; look it up once.
  const gidByHandle = new Map<string, string | null>();
  // Asked for once per run, and only when there is a collection to publish.
  let publication: PublicationChoice | null = null;

  for (const c of deps.rows) {
    const key = String(c.source_id);
    // Settled means "created together with every member AND published" — there
    // is no half-created or invisible collection to come back for.
    if (isSettled(deps.checkpoint[key])) {
      result.skipped++;
      continue;
    }
    if (deps.dryRun) {
      log(
        `[dry-run] collectionCreate ${c.handle} (${c.product_handles.length} product(s)), ` +
          'then publish it to the Online Store',
      );
      result.applied++;
      continue;
    }

    if (!publication) {
      publication = await findOnlineStorePublication(deps.graphql, deps.publication);
      log(
        'problem' in publication
          ? `collections: ${publication.problem}`
          : `collections: publishing to the Online Store — ${publication.id} (${publication.how})`,
      );
    }
    if ('problem' in publication) {
      // Nothing is created: it would exist in the admin and be invisible to customers.
      deps.checkpoint[key] = 'ERROR: not created: the Online Store publication is not identified (reason in the log)';
      result.failed++;
      deps.save?.();
      continue;
    }

    let gid = createdUnpublishedGid(deps.checkpoint[key]);
    if (!gid) {
      const missing: string[] = [];
      const gids: string[] = [];
      for (const handle of c.product_handles) {
        if (!gidByHandle.has(handle)) {
          const found = (await deps.graphql(PRODUCT_BY_IDENTIFIER_QUERY, {
            identifier: { handle },
          })) as { productByIdentifier?: { id: string } | null };
          gidByHandle.set(handle, found.productByIdentifier?.id ?? null);
        }
        const productGid = gidByHandle.get(handle);
        if (productGid) gids.push(productGid);
        else missing.push(handle);
      }
      if (missing.length > 0) {
        // Nothing was created. Creating the collection without these products
        // would be the "finished but incomplete" state this phase exists to rule out.
        deps.checkpoint[key] = `ERROR: product not found: ${missing.join(', ')}`;
        result.failed++;
        deps.save?.();
        log(
          `collection "${c.handle}": ${missing.length} product(s) not on Shopify yet (${missing.join(', ')}) — ` +
            'not created; import products.csv and re-run.',
        );
        continue;
      }

      const res = await deps.graphql(COLLECTION_CREATE_MUTATION, {
        input: collectionCreateInput(c, gids),
      });
      const errors = userErrorsOf(res, 'collectionCreate');
      if (errors.length > 0) {
        deps.checkpoint[key] = `ERROR: ${errors.join('; ')}`;
        result.failed++;
        deps.save?.();
        log(`collection "${c.handle}": ${errors.join('; ')} (recorded; the next run retries)`);
        continue;
      }
      gid = createdId(res, 'collectionCreate', 'collection');
      // Saved BEFORE the publish is sent. If the run dies in between, the next
      // run publishes this collection instead of creating a second one.
      deps.checkpoint[key] = createdUnpublished(gid);
      deps.save?.();
    }

    const problem = await publishCollection(deps.graphql, gid, publication.id);
    if (problem) {
      // Keeps the GID: the collection exists, so the retry must publish it — not create it again.
      deps.checkpoint[key] = createdUnpublished(gid, problem);
      result.failed++;
      deps.save?.();
      log(`collection "${c.handle}": ${problem} (it exists on Shopify; the next run publishes it)`);
      continue;
    }
    deps.checkpoint[key] = gid;
    result.applied++;
    deps.save?.();
    if (result.applied % 20 === 0) log(`collections: ${result.applied} published`);
  }
  return result;
}
