/**
 * Every GraphQL document the migration CLI sends, in one place.
 *
 * A request is the document AND its variables, so both are pinned here and in
 * the phase modules, and nothing else in the CLI builds a document. That is
 * what makes "verified against the official schema" a checkable statement
 * rather than a hope: each document below was read against the Admin GraphQL
 * reference for the pinned version (see API_VERSION in client.ts) on
 * 2026-12-13, the structural rules at the bottom reject the ways a hand-edited
 * document can silently stop meaning what it looks like, and the mock transport
 * refuses to answer any document that is not one of these.
 *
 * Documents never interpolate values with JavaScript. Every value travels as a
 * declared variable.
 */

// ── Queries ────────────────────────────────────────────────────────────────

/** shopify.dev → Admin GraphQL → queries/products. */
export const PRODUCTS_LIST_QUERY = `query($first: Int!) {
  products(first: $first) { nodes { id handle title } } }`;

/**
 * One product by its handle. `productByHandle` still resolves but is
 * deprecated in the pinned version in favour of this query, so this is the one
 * to build on. Returns null when no product has the handle.
 * shopify.dev → Admin GraphQL → queries/productByIdentifier,
 * input-objects/ProductIdentifierInput.
 */
export const PRODUCT_BY_IDENTIFIER_QUERY = `query($identifier: ProductIdentifierInput!) {
  productByIdentifier(identifier: $identifier) { id } }`;

/**
 * One customer by email; null when the customer is not on the store yet.
 * shopify.dev → Admin GraphQL → queries/customerByIdentifier,
 * input-objects/CustomerIdentifierInput.
 */
export const CUSTOMER_BY_EMAIL_QUERY = `query($identifier: CustomerIdentifierInput!) {
  customerByIdentifier(identifier: $identifier) { id } }`;

/** shopify.dev → Admin GraphQL → queries/publications, objects/Publication,
 *  interfaces/Catalog, objects/Channel. */
export const PUBLICATIONS_QUERY = `query($first: Int!) {
  publications(first: $first) {
    nodes { id catalog { title status } channels(first: 1) { nodes { name } } } } }`;

/** shopify.dev → Admin GraphQL → queries/collection, objects/Collection
 *  (`publishedOnPublication`). */
export const COLLECTION_PUBLISHED_QUERY = `query($id: ID!, $publicationId: ID!) {
  collection(id: $id) { publishedOnPublication(publicationId: $publicationId) } }`;

// ── Mutations ──────────────────────────────────────────────────────────────

/**
 * shopify.dev → Admin GraphQL → mutations/collectionCreate (the `collection`
 * argument; the older `input` argument and its ruleSet are deprecated there).
 */
export const COLLECTION_CREATE_MUTATION = `mutation($input: CollectionCreateInput!) {
  collectionCreate(collection: $input) {
    collection { id }
    userErrors { field message } } }`;

/**
 * "The created collection is unpublished by default." A collection is invisible
 * to customers until it is published to the Online Store.
 * shopify.dev → Admin GraphQL → mutations/publishablePublish,
 * input-objects/PublicationInput (`publicationId`; `channelId` is deprecated).
 */
export const PUBLISHABLE_PUBLISH_MUTATION = `mutation($id: ID!, $input: [PublicationInput!]!) {
  publishablePublish(id: $id, input: $input) {
    userErrors { field message } } }`;

/**
 * Marketing consent has its own mutations. The customerUpdate page says: "To
 * set marketing consent, use the `customerEmailMarketingConsentUpdate` or
 * `customerSmsMarketingConsentUpdate` mutations instead." This CLI used to send
 * it through customerUpdate, so a customer could read as imported while the
 * subscription was never recorded.
 * shopify.dev → Admin GraphQL → mutations/customerEmailMarketingConsentUpdate,
 * input-objects/CustomerEmailMarketingConsentUpdateInput,
 * CustomerEmailMarketingConsentInput (SUBSCRIBED / UNSUBSCRIBED / PENDING are
 * the accepted input states).
 */
export const CUSTOMER_EMAIL_CONSENT_MUTATION = `mutation($input: CustomerEmailMarketingConsentUpdateInput!) {
  customerEmailMarketingConsentUpdate(input: $input) {
    customer { id }
    userErrors { field message } } }`;

/**
 * The SMS counterpart. "The customer must have a phone number on their account
 * to receive SMS marketing" — without one this answers with a userError, which
 * is recorded and reported rather than dropped.
 * shopify.dev → Admin GraphQL → mutations/customerSmsMarketingConsentUpdate,
 * input-objects/CustomerSmsMarketingConsentUpdateInput,
 * CustomerSmsMarketingConsentInput.
 */
export const CUSTOMER_SMS_CONSENT_MUTATION = `mutation($input: CustomerSmsMarketingConsentUpdateInput!) {
  customerSmsMarketingConsentUpdate(input: $input) {
    customer { id }
    userErrors { field message } } }`;

/** shopify.dev → Admin GraphQL → mutations/pageCreate (`page`, not `input`). */
export const PAGE_CREATE_MUTATION = `mutation($page: PageCreateInput!) {
  pageCreate(page: $page) {
    page { id }
    userErrors { field message } } }`;

/**
 * ONE list argument; `ownerId` belongs inside each MetafieldsSetInput.
 * shopify.dev → Admin GraphQL → mutations/metafieldsSet.
 */
export const METAFIELDS_SET_MUTATION = `mutation($metafields: [MetafieldsSetInput!]!) {
  metafieldsSet(metafields: $metafields) {
    metafields { id }
    userErrors { field message } } }`;

/**
 * shopify.dev → Admin GraphQL → mutations/urlRedirectCreate,
 * input-objects/UrlRedirectInput (`path` and `target`; there is no
 * permanent/temporary flag on this input).
 */
export const URL_REDIRECT_CREATE_MUTATION = `mutation($urlRedirect: UrlRedirectInput!) {
  urlRedirectCreate(urlRedirect: $urlRedirect) {
    urlRedirect { id }
    userErrors { field message } } }`;

// ── Registry ───────────────────────────────────────────────────────────────

/** Every document the CLI may send. The mock transport answers ONLY these. */
export const OPERATIONS = {
  productsList: PRODUCTS_LIST_QUERY,
  productByIdentifier: PRODUCT_BY_IDENTIFIER_QUERY,
  customerByIdentifier: CUSTOMER_BY_EMAIL_QUERY,
  publications: PUBLICATIONS_QUERY,
  collectionPublished: COLLECTION_PUBLISHED_QUERY,
  collectionCreate: COLLECTION_CREATE_MUTATION,
  publishablePublish: PUBLISHABLE_PUBLISH_MUTATION,
  customerEmailConsent: CUSTOMER_EMAIL_CONSENT_MUTATION,
  customerSmsConsent: CUSTOMER_SMS_CONSENT_MUTATION,
  pageCreate: PAGE_CREATE_MUTATION,
  metafieldsSet: METAFIELDS_SET_MUTATION,
  urlRedirectCreate: URL_REDIRECT_CREATE_MUTATION,
} as const;

export type OperationName = keyof typeof OPERATIONS;

// ── Structural checks ──────────────────────────────────────────────────────

/**
 * Blank out the contents of every string literal (keeping the text's length,
 * so offsets still line up) and return those contents. A `$name` inside a
 * string is text, never a variable reference — GraphQL does not substitute
 * into strings — so the caller must look for variables outside them.
 */
function scanStrings(doc: string): { masked: string; literals: string[] } {
  let masked = '';
  const literals: string[] = [];
  let i = 0;
  while (i < doc.length) {
    if (doc[i] !== '"') {
      masked += doc[i];
      i += 1;
      continue;
    }
    const block = doc.startsWith('"""', i);
    const open = block ? 3 : 1;
    let j = i + open;
    while (j < doc.length) {
      if (!block && doc[j] === '\\') {
        j += 2; // an escaped character cannot close the string
        continue;
      }
      if (block ? doc.startsWith('"""', j) : doc[j] === '"') break;
      j += 1;
    }
    literals.push(doc.slice(i + open, Math.min(j, doc.length)));
    const width = Math.min(j + open, doc.length) - i;
    masked += ' '.repeat(width);
    i += width;
  }
  return { masked, literals };
}

function unique(names: string[]): string[] {
  return [...new Set(names)];
}

const VARIABLE = /\$([A-Za-z_][A-Za-z0-9_]*)/g;

/** Where the operation's variable definitions end: the `{` that opens the selection set. */
function selectionSetStart(masked: string): number {
  const keyword = /^(?:query|mutation)\b/.exec(masked);
  return keyword ? masked.indexOf('{', keyword[0].length) : -1;
}

/** Variables the operation DECLARES, in declaration order. */
export function declaredVariables(doc: string): string[] {
  const { masked } = scanStrings(doc.trim());
  const start = selectionSetStart(masked);
  return unique([...masked.slice(0, start < 0 ? masked.length : start).matchAll(VARIABLE)].map((m) => m[1]));
}

/** Variables the operation USES — outside its definitions and outside strings. */
export function usedVariables(doc: string): string[] {
  const { masked } = scanStrings(doc.trim());
  const start = selectionSetStart(masked);
  return unique([...masked.slice(start < 0 ? 0 : start).matchAll(VARIABLE)].map((m) => m[1]));
}

/**
 * Everything wrong with a document that can be told without a server: the
 * ways it can look right and be rejected, or silently match nothing.
 *
 * These are NOT a GraphQL parser. They are the exact failure shapes this CLI
 * has actually produced — a variable declared but never used, a `$variable`
 * typed inside a string literal (so the server searched for the literal text
 * `$handle`), and a JavaScript interpolation leaked into the document.
 */
export function operationDocumentProblems(doc: string): string[] {
  const trimmed = doc.trim();
  const problems: string[] = [];
  if (!/^(?:query|mutation)\b/.test(trimmed)) {
    return ['a document must start with `query` or `mutation`'];
  }
  if (trimmed.includes('${')) {
    problems.push('contains a JavaScript `${…}` placeholder: pass the value as a declared variable instead');
  }

  const { masked, literals } = scanStrings(trimmed);
  for (const literal of literals) {
    const inside = [...literal.matchAll(VARIABLE)].map((m) => `$${m[1]}`);
    if (inside.length > 0) {
      problems.push(
        `${inside.join(', ')} appear${inside.length === 1 ? 's' : ''} inside a string literal, ` +
          'where GraphQL never substitutes a variable',
      );
    }
  }

  const declared = unique([...masked.slice(0, Math.max(selectionSetStart(masked), 0)).matchAll(VARIABLE)].map((m) => m[1]));
  const start = selectionSetStart(masked);
  const used = unique([...masked.slice(Math.max(start, 0)).matchAll(VARIABLE)].map((m) => m[1]));
  for (const name of declared) {
    if (!used.includes(name)) problems.push(`variable $${name} is declared but never used`);
  }
  for (const name of used) {
    if (!declared.includes(name)) problems.push(`variable $${name} is used but never declared`);
  }
  return problems;
}

/** Throw if a document has any structural problem. */
export function assertOperationDocument(doc: string): void {
  const problems = operationDocumentProblems(doc);
  if (problems.length > 0) {
    throw new Error(`invalid GraphQL document: ${problems.join('; ')}\n${doc.trim()}`);
  }
}

const normalize = (doc: string) => doc.trim().replace(/\s+/g, ' ');

/**
 * The registry name of a document, or a throw. Used by the mock transport so
 * that `--mock` can only ever answer a document that has been reviewed and
 * added here — a made-up or hand-edited document fails instead of silently
 * getting a canned success.
 */
export function identifyOperation(doc: string): OperationName {
  assertOperationDocument(doc);
  const wanted = normalize(doc);
  const match = (Object.keys(OPERATIONS) as OperationName[]).find((name) => normalize(OPERATIONS[name]) === wanted);
  if (!match) {
    throw new Error(
      'unreviewed GraphQL document: the mock transport only answers the documents in operations.ts\n' + doc.trim(),
    );
  }
  return match;
}
