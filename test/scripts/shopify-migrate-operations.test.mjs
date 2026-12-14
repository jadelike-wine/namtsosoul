import { describe, expect, it } from 'vitest';
import {
  COLLECTION_CREATE_MUTATION,
  COLLECTION_PUBLISHED_QUERY,
  CUSTOMER_BY_EMAIL_QUERY,
  CUSTOMER_EMAIL_CONSENT_MUTATION,
  CUSTOMER_SMS_CONSENT_MUTATION,
  METAFIELDS_SET_MUTATION,
  OPERATIONS,
  PAGE_CREATE_MUTATION,
  PRODUCT_BY_IDENTIFIER_QUERY,
  PRODUCTS_LIST_QUERY,
  PUBLICATIONS_QUERY,
  PUBLISHABLE_PUBLISH_MUTATION,
  URL_REDIRECT_CREATE_MUTATION,
  assertOperationDocument,
  declaredVariables,
  identifyOperation,
  operationDocumentProblems,
  usedVariables,
} from '../../tools/shopify-migrate/operations.ts';

/**
 * What the CLI sends IS its contract with Shopify, so the documents are pinned
 * here against the Admin GraphQL reference for the pinned version (read
 * 2026-12-13). Two layers:
 *
 *   - the exact operation each document must be (argument names, the fields
 *     selected), transcribed from that reference;
 *   - structural rules that reject a document which looks right and is not.
 *
 * Neither proves a real store accepts the request — only a development store
 * can — but together they fail the review that let a broken lookup through:
 * the previous lookup declared `$handle`, typed it INSIDE a string literal,
 * and matched no product, while every test that covered it only compared it
 * with itself.
 */

const MUTATIONS = [
  COLLECTION_CREATE_MUTATION,
  PUBLISHABLE_PUBLISH_MUTATION,
  CUSTOMER_EMAIL_CONSENT_MUTATION,
  CUSTOMER_SMS_CONSENT_MUTATION,
  PAGE_CREATE_MUTATION,
  METAFIELDS_SET_MUTATION,
  URL_REDIRECT_CREATE_MUTATION,
];

describe('the structural rules', () => {
  it('accept every document the CLI sends', () => {
    for (const [name, doc] of Object.entries(OPERATIONS)) {
      expect(operationDocumentProblems(doc), name).toEqual([]);
      expect(() => assertOperationDocument(doc), name).not.toThrow();
    }
  });

  it('reject the lookup the CLI used to send: a variable typed inside a string', () => {
    // `$handle` is inside the search string, so GraphQL never substitutes it:
    // Shopify searched for the literal text "$handle" and the declared variable
    // was never used.
    const old = `query($handle: String!) {
      products(first: 1, query: "product_handle:$handle") { nodes { id } } }`;
    const problems = operationDocumentProblems(old);

    expect(problems).toContain('$handle appears inside a string literal, where GraphQL never substitutes a variable');
    expect(problems).toContain('variable $handle is declared but never used');
    expect(() => assertOperationDocument(old)).toThrow(/invalid GraphQL document/);
  });

  it('reject a variable that is declared but never referenced', () => {
    const doc = 'query($handle: String!) { productByIdentifier(identifier: { handle: "x" }) { id } }';

    expect(operationDocumentProblems(doc)).toEqual(['variable $handle is declared but never used']);
  });

  it('reject a JavaScript interpolation left inside the document', () => {
    const doc = 'query { products(first: 1, query: "product_handle:${handle}") { id } }';

    expect(operationDocumentProblems(doc)).toEqual([
      expect.stringContaining('JavaScript `${…}` placeholder'),
    ]);
  });

  it('reject a variable that is used but never declared', () => {
    const doc = 'query { productByIdentifier(identifier: $identifier) { id } }';

    expect(operationDocumentProblems(doc)).toEqual(['variable $identifier is used but never declared']);
  });

  it('do not mistake a `$name` in a string for a use, nor an escaped quote for the end of one', () => {
    expect(usedVariables('query($a: String) { x(field: $a, note: "costs $a") { id } }')).toEqual(['a']);
    // The escaped quote does not close the string, so `$b` is still inside it.
    expect(
      operationDocumentProblems('query($b: String) { x(note: "say \\"hi\\" $b") { id } }'),
    ).toContain('variable $b is declared but never used');
  });

  it('reject text that is not an operation', () => {
    expect(operationDocumentProblems('{ products { id } }')).toEqual([
      'a document must start with `query` or `mutation`',
    ]);
  });
});

describe('the operations, transcribed from the Admin GraphQL reference', () => {
  it('list products with the connection argument the reference documents', () => {
    expect(PRODUCTS_LIST_QUERY).toContain('products(first: $first) { nodes { id handle title } }');
  });

  it('look a product up by productByIdentifier, the variable passed as an input object', () => {
    // productByHandle still resolves in this version but is deprecated there
    // in favour of productByIdentifier.
    expect(PRODUCT_BY_IDENTIFIER_QUERY).toContain('productByIdentifier(identifier: $identifier) { id }');
    expect(PRODUCT_BY_IDENTIFIER_QUERY).not.toContain('productByHandle');
    expect(PRODUCT_BY_IDENTIFIER_QUERY).not.toContain('products(');
    expect(declaredVariables(PRODUCT_BY_IDENTIFIER_QUERY)).toEqual(['identifier']);
  });

  it('look a customer up by customerByIdentifier', () => {
    expect(CUSTOMER_BY_EMAIL_QUERY).toContain('customerByIdentifier(identifier: $identifier) { id }');
    expect(CUSTOMER_BY_EMAIL_QUERY).not.toContain('customerByEmail');
  });

  it('create a collection through the `collection` argument, not the deprecated `input`', () => {
    expect(COLLECTION_CREATE_MUTATION).toContain('collectionCreate(collection: $input) {');
    expect(COLLECTION_CREATE_MUTATION).not.toContain('collectionCreate(input:');
  });

  it('create a page through the `page` argument, not `input`', () => {
    expect(PAGE_CREATE_MUTATION).toContain('pageCreate(page: $page) {');
    expect(PAGE_CREATE_MUTATION).not.toContain('pageCreate(input:');
  });

  it('create a redirect with urlRedirectCreate; redirectCreate no longer exists', () => {
    expect(URL_REDIRECT_CREATE_MUTATION).toContain('urlRedirectCreate(urlRedirect: $urlRedirect) {');
    expect(URL_REDIRECT_CREATE_MUTATION).not.toContain('redirectCreate(');
  });

  it('set metafields with ONE list argument — ownerId is not a mutation argument', () => {
    expect(METAFIELDS_SET_MUTATION).toContain('metafieldsSet(metafields: $metafields)');
    expect(METAFIELDS_SET_MUTATION).not.toMatch(/ownerId:\s*\$/);
    expect(METAFIELDS_SET_MUTATION).toContain('$metafields: [MetafieldsSetInput!]!');
    expect(declaredVariables(METAFIELDS_SET_MUTATION)).toEqual(['metafields']);
  });

  it('record email marketing consent through its own mutation, not customerUpdate', () => {
    // customerUpdate's page: "To set marketing consent, use the
    // `customerEmailMarketingConsentUpdate` or `customerSmsMarketingConsentUpdate`
    // mutations instead." The CLI used to send consent through customerUpdate.
    expect(CUSTOMER_EMAIL_CONSENT_MUTATION).toContain(
      'customerEmailMarketingConsentUpdate(input: $input) {',
    );
    expect(CUSTOMER_EMAIL_CONSENT_MUTATION).toContain('$input: CustomerEmailMarketingConsentUpdateInput!');
  });

  it('record SMS marketing consent through its own mutation', () => {
    expect(CUSTOMER_SMS_CONSENT_MUTATION).toContain('customerSmsMarketingConsentUpdate(input: $input) {');
    expect(CUSTOMER_SMS_CONSENT_MUTATION).toContain('$input: CustomerSmsMarketingConsentUpdateInput!');
  });

  it('send nothing through customerUpdate', () => {
    for (const [name, doc] of Object.entries(OPERATIONS)) {
      expect(doc, name).not.toMatch(/customer(Update|Create)\(/);
    }
  });

  it('list publications by id, catalog title and channel name — `Publication.name` is deprecated', () => {
    // No field identifies the Online Store, so the choice is made on these.
    // The only `name` selected belongs to the channel, which is not deprecated.
    expect(PUBLICATIONS_QUERY).toContain('publications(first: $first) {');
    expect(PUBLICATIONS_QUERY).toContain(
      'nodes { id catalog { title status } channels(first: 1) { nodes { name } } } } }',
    );
    expect(PUBLICATIONS_QUERY).not.toContain('nodes { id name');
    expect(declaredVariables(PUBLICATIONS_QUERY)).toEqual(['first']);
  });

  it('publish with publishablePublish, naming the publication inside the input list', () => {
    expect(PUBLISHABLE_PUBLISH_MUTATION).toContain('publishablePublish(id: $id, input: $input) {');
    expect(PUBLISHABLE_PUBLISH_MUTATION).toContain('$input: [PublicationInput!]!');
    expect(declaredVariables(PUBLISHABLE_PUBLISH_MUTATION)).toEqual(['id', 'input']);
  });

  it('read back whether a collection is published to one publication', () => {
    expect(COLLECTION_PUBLISHED_QUERY).toContain(
      'collection(id: $id) { publishedOnPublication(publicationId: $publicationId) }',
    );
    expect(declaredVariables(COLLECTION_PUBLISHED_QUERY)).toEqual(['id', 'publicationId']);
  });

  it('read userErrors on every mutation, so a failed write can be told from a successful one', () => {
    for (const mutation of MUTATIONS) {
      expect(mutation, mutation).toContain('userErrors { field message }');
    }
  });

  it('declare exactly the variables they use, and no others', () => {
    for (const [name, doc] of Object.entries(OPERATIONS)) {
      expect(usedVariables(doc).sort(), name).toEqual(declaredVariables(doc).sort());
    }
  });
});

describe('identifyOperation', () => {
  it('names each reviewed document, whatever its whitespace', () => {
    expect(identifyOperation(OPERATIONS.metafieldsSet)).toBe('metafieldsSet');
    expect(identifyOperation(`  ${OPERATIONS.productByIdentifier.replace(/\n/g, '  ')} \n`)).toBe(
      'productByIdentifier',
    );
    for (const [name, doc] of Object.entries(OPERATIONS)) {
      expect(identifyOperation(doc), name).toBe(name);
    }
  });

  it('refuses a well-formed document nobody reviewed', () => {
    // This is why `--mock` is a check now: an invented query used to get a
    // canned success like any other.
    expect(() => identifyOperation('query { shop { name } }')).toThrow(/unreviewed GraphQL document/);
  });

  it('refuses the broken lookup before even asking whether it was reviewed', () => {
    expect(() =>
      identifyOperation('query($handle: String!) { products(first: 1, query: "product_handle:$handle") { id } }'),
    ).toThrow(/invalid GraphQL document/);
  });
});
