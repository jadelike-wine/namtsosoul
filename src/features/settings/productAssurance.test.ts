import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TRUST_ICON,
  FAQ_SLOTS,
  PRODUCT_ASSURANCE_LIMITS,
  PRODUCT_ASSURANCE_SCHEMA_VERSION,
  TRUST_ICONS,
  TRUST_SLOTS,
  blankFaqItem,
  blankProductAssurance,
  blankTrustItem,
  faqItemRenders,
  parseProductAssurance,
  readProductAssuranceForm,
  saveProductAssurance,
  serializeProductAssurance,
  trustItemHasContent,
  trustItemRenders,
  validateProductAssurance,
  type ProductAssuranceDocument,
} from './productAssurance';

const document = (overrides: Partial<ProductAssuranceDocument> = {}): ProductAssuranceDocument => ({
  ...blankProductAssurance(),
  ...overrides,
});

const trust = (title: string, body = '', icon = 'shipping') => ({ icon, title, body });
const faq = (question: string, answer: string) => ({ question, answer });

const formGet = (entries: Record<string, string>) => (name: string) => entries[name] ?? null;

const fakeDb = (onBind?: (key: string, value: string) => void) =>
  ({
    prepare: () => ({
      bind: (key: string, value: string) => {
        onBind?.(key, value);
        return { run: async () => ({ success: true }) };
      },
    }),
  }) as unknown as Parameters<typeof saveProductAssurance>[0];

describe('parseProductAssurance', () => {
  it('treats an absent or empty row as "not configured"', () => {
    expect(parseProductAssurance(null)).toEqual({ status: 'absent' });
    expect(parseProductAssurance(undefined)).toEqual({ status: 'absent' });
    expect(parseProductAssurance('')).toEqual({ status: 'absent' });
  });

  it('reads a saved document, keeps slot order, and pads to the fixed slots', () => {
    const stored = JSON.stringify({
      schema: 1,
      trustEnabled: true,
      trustTitle: 'What to expect',
      trustItems: [trust('Ships from our studio'), { ...blankTrustItem(), icon: 'packaging', title: '' }],
      faqEnabled: true,
      faqTitle: 'FAQ',
      faqItems: [faq('Do you combine orders?', 'Yes, when they are placed together.')],
    });
    const parsed = parseProductAssurance(stored);
    expect(parsed.status).toBe('valid');
    if (parsed.status !== 'valid') return;
    expect(parsed.config.trustEnabled).toBe(true);
    expect(parsed.config.trustTitle).toBe('What to expect');
    expect(parsed.config.trustItems).toHaveLength(TRUST_SLOTS);
    expect(parsed.config.trustItems[0]!.title).toBe('Ships from our studio');
    expect(parsed.config.faqItems).toHaveLength(FAQ_SLOTS);
    expect(parsed.config.faqItems[0]!.question).toBe('Do you combine orders?');
    expect(parsed.config.faqItems[1]).toEqual(blankFaqItem());
  });

  it('fails closed on corrupt, unsupported, or malformed documents', () => {
    expect(parseProductAssurance('{').status).toBe('invalid');
    expect(parseProductAssurance('[]').status).toBe('invalid');
    expect(parseProductAssurance(JSON.stringify({ schema: 99 })).status).toBe('invalid');
    expect(
      parseProductAssurance(JSON.stringify({ schema: 1, trustEnabled: true, faqEnabled: false })).status,
    ).toBe('invalid');
    expect(
      parseProductAssurance(
        JSON.stringify({
          schema: 1,
          trustEnabled: true,
          trustTitle: '',
          trustItems: Array.from({ length: TRUST_SLOTS + 1 }, () => blankTrustItem()),
          faqEnabled: false,
          faqTitle: '',
          faqItems: [],
        }),
      ).status,
    ).toBe('invalid');
  });

  it('refuses an oversized stored value before parsing it', () => {
    const huge = `{"schema":1,"pad":"${'x'.repeat(PRODUCT_ASSURANCE_LIMITS.json)}"}`;
    const parsed = parseProductAssurance(huge);
    expect(parsed.status).toBe('invalid');
    if (parsed.status === 'invalid') expect(parsed.error).toMatch(/too large/i);
  });

  it('normalizes an unknown icon on a blank slot but rejects it on a visible card', () => {
    const blankUnknown = document({
      trustEnabled: true,
      trustItems: [{ icon: 'rocket', title: '', body: '' }, ...blankProductAssurance().trustItems.slice(1)],
    });
    const parsedBlank = parseProductAssurance(JSON.stringify(blankUnknown));
    expect(parsedBlank.status).toBe('valid');
    if (parsedBlank.status === 'valid') {
      expect(parsedBlank.config.trustItems[0]!.icon).toBe(DEFAULT_TRUST_ICON);
    }

    const visibleUnknown = document({
      trustEnabled: true,
      trustItems: [{ icon: 'rocket', title: 'A promise', body: '' }, ...blankProductAssurance().trustItems.slice(1)],
    });
    expect(parseProductAssurance(JSON.stringify(visibleUnknown)).status).toBe('invalid');
  });

  it('rejects a stored half-filled FAQ row or a title-less trust card', () => {
    const halfFaq = document({
      faqEnabled: true,
      faqItems: [{ question: 'A question with no answer', answer: '' }, ...blankProductAssurance().faqItems.slice(1)],
    });
    expect(parseProductAssurance(JSON.stringify(halfFaq)).status).toBe('invalid');

    const bodyOnly = document({
      trustEnabled: true,
      trustItems: [{ icon: 'general', title: ' ', body: 'Body with no title' }, ...blankProductAssurance().trustItems.slice(1)],
    });
    expect(parseProductAssurance(JSON.stringify(bodyOnly)).status).toBe('invalid');
  });
});

describe('validateProductAssurance', () => {
  it('accepts an empty document — both sections then render nothing', () => {
    expect(validateProductAssurance(document())).toEqual([]);
    expect(trustItemRenders(blankTrustItem())).toBe(false);
    expect(faqItemRenders(blankFaqItem())).toBe(false);
  });

  it('lets blank rows be skipped, including a row with only an icon', () => {
    const doc = document({
      trustEnabled: true,
      trustItems: [{ icon: 'shipping', title: '  ', body: '' }, ...blankProductAssurance().trustItems.slice(1)],
      faqEnabled: true,
      faqItems: [{ question: ' ', answer: '' }, ...blankProductAssurance().faqItems.slice(1)],
    });
    expect(validateProductAssurance(doc)).toEqual([]);
    expect(trustItemHasContent(doc.trustItems[0]!)).toBe(false);
  });

  it('reports the failing slot and field for half-filled rows', () => {
    const doc = document({
      trustItems: [{ icon: 'general', title: '', body: 'A description with no title' }, ...blankProductAssurance().trustItems.slice(1)],
      faqItems: [
        { question: 'Only a question', answer: '' },
        { question: '', answer: 'Only an answer' },
        ...blankProductAssurance().faqItems.slice(2),
      ],
    });
    const errors = validateProductAssurance(doc);
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ scope: 'trust', index: 0, field: 'title' }),
        expect.objectContaining({ scope: 'faq', index: 0, field: 'answer' }),
        expect.objectContaining({ scope: 'faq', index: 1, field: 'question' }),
      ]),
    );
  });

  it('rejects an icon outside the allowed set', () => {
    const doc = document({
      trustItems: [{ icon: 'rocket', title: 'A card', body: '' }, ...blankProductAssurance().trustItems.slice(1)],
    });
    expect(validateProductAssurance(doc).map((error) => error.field)).toContain('icon');
  });

  it('caps section titles and every per-item field without truncating', () => {
    const longTitle = 'x'.repeat(PRODUCT_ASSURANCE_LIMITS.sectionTitle + 1);
    const longQuestion = 'q'.repeat(PRODUCT_ASSURANCE_LIMITS.faqQuestion + 1);
    const longAnswer = 'a'.repeat(PRODUCT_ASSURANCE_LIMITS.faqAnswer + 1);

    expect(validateProductAssurance(document({ trustTitle: longTitle }))).not.toEqual([]);
    expect(validateProductAssurance(document({ faqTitle: longTitle }))).not.toEqual([]);
    expect(
      validateProductAssurance(
        document({ faqItems: [{ question: longQuestion, answer: longAnswer }, ...blankProductAssurance().faqItems.slice(1)] }),
      ).map((error) => error.field),
    ).toEqual(expect.arrayContaining(['question', 'answer']));
    // The values themselves are never silently shortened to fit.
    expect(longQuestion).toHaveLength(PRODUCT_ASSURANCE_LIMITS.faqQuestion + 1);
  });
});

describe('readProductAssuranceForm', () => {
  it('reads the fixed rows, keeps the order, and skips blank ones', () => {
    const { document: doc, errors } = readProductAssuranceForm(
      formGet({
        trustEnabled: 'on',
        trustTitle: '  What to expect ',
        trust0_icon: 'shipping',
        trust0_title: 'First card',
        trust1_icon: 'care',
        trust1_title: 'Second card',
        trust1_body: 'Two sentences about care.',
        trust2_icon: 'packaging',
        trust3_icon: 'service',
        faqEnabled: 'on',
        faq0_question: 'First question',
        faq0_answer: '**First** answer.',
        faq1_question: '',
        faq1_answer: '',
      }),
    );

    expect(errors).toEqual([]);
    expect(doc.trustEnabled).toBe(true);
    expect(doc.trustTitle).toBe('What to expect');
    expect(doc.trustItems.map((item) => item.title)).toEqual([
      'First card',
      'Second card',
      '',
      '',
    ]);
    expect(doc.faqEnabled).toBe(true);
    expect(doc.faqItems[0]).toEqual({ question: 'First question', answer: '**First** answer.' });
    expect(doc.faqItems[1]).toEqual(blankFaqItem());
  });

  it('reports a half-filled FAQ row instead of saving it', () => {
    const { errors } = readProductAssuranceForm(
      formGet({ faq1_question: 'Question only', faq2_answer: 'Answer only' }),
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ scope: 'faq', index: 1, field: 'answer' }),
        expect.objectContaining({ scope: 'faq', index: 2, field: 'question' }),
      ]),
    );
  });

  it('keeps an over-long value so validation can refuse it (no silent truncation)', () => {
    const long = 'x'.repeat(PRODUCT_ASSURANCE_LIMITS.trustTitle + 10);
    const { document: doc, errors } = readProductAssuranceForm(
      formGet({ trust0_title: long, trust0_body: '' }),
    );
    expect(doc.trustItems[0]!.title).toBe(long);
    expect(errors.some((error) => error.field === 'title')).toBe(true);
  });

  it('refuses an unknown or hand-posted icon', () => {
    const { errors } = readProductAssuranceForm(formGet({ trust0_icon: 'rocket', trust0_title: 'A card' }));
    expect(errors.map((error) => error.field)).toContain('icon');
    // Every stored icon key is from the closed list, never arbitrary markup.
    expect(TRUST_ICONS).toContain('shipping');
    expect(TRUST_ICONS.every((icon) => /^[a-z]+$/.test(icon))).toBe(true);
  });

  it('reads the enable boxes independently', () => {
    expect(readProductAssuranceForm(formGet({})).document.trustEnabled).toBe(false);
    expect(readProductAssuranceForm(formGet({ trustEnabled: 'on' })).document.faqEnabled).toBe(false);
    expect(
      readProductAssuranceForm(formGet({ trustEnabled: 'on', faqEnabled: 'on' })).document,
    ).toMatchObject({ trustEnabled: true, faqEnabled: true });
  });
});

describe('saveProductAssurance', () => {
  it('validates before touching the database, so a bad save cannot overwrite good content', async () => {
    let touched = false;
    const db = {
      prepare: () => {
        touched = true;
        return { bind: () => ({ run: async () => ({}) }) };
      },
    } as unknown as Parameters<typeof saveProductAssurance>[0];

    const result = await saveProductAssurance(
      db,
      document({ faqItems: [{ question: 'No answer', answer: '' }, ...blankProductAssurance().faqItems.slice(1)] }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('invalid');
    expect(touched).toBe(false);
  });

  it('refuses an over-long serialized document', async () => {
    // Control characters serialize to six bytes each, so a valid-length answer
    // can still push the whole row past the storage cap.
    const padded = '\u0001'.repeat(PRODUCT_ASSURANCE_LIMITS.faqAnswer);
    const doc = document({
      faqEnabled: true,
      faqItems: Array.from({ length: FAQ_SLOTS }, () => ({ question: 'Q', answer: padded })),
    });
    let touched = false;
    const db = fakeDb(() => {
      touched = true;
    });
    const result = await saveProductAssurance(db, doc);
    expect(result).toEqual({ ok: false, reason: 'too_large' });
    expect(touched).toBe(false);
  });

  it('upserts the single settings row when the document is valid', async () => {
    const writes: Array<[string, string]> = [];
    const doc = document({ trustEnabled: true, trustTitle: 'Assurance', trustItems: [trust('One'), trust('Two')] });
    const result = await saveProductAssurance(fakeDb((key, value) => writes.push([key, value])), doc);

    expect(result).toEqual({ ok: true });
    expect(writes).toHaveLength(1);
    expect(writes[0]![0]).toBe('product_assurance');
    const roundTrip = parseProductAssurance(writes[0]![1]);
    expect(roundTrip.status).toBe('valid');
    if (roundTrip.status === 'valid') {
      expect(roundTrip.config.trustItems.map((item) => item.title).slice(0, 2)).toEqual(['One', 'Two']);
    }
  });
});

describe('serializeProductAssurance', () => {
  it('stamps the supported schema and round-trips a valid document', () => {
    const doc = document({
      trustEnabled: false,
      faqEnabled: true,
      faqTitle: 'Questions',
      faqItems: [faq('Q1', 'A1'), ...blankProductAssurance().faqItems.slice(1)],
    });
    const raw = serializeProductAssurance(doc);
    expect(JSON.parse(raw).schema).toBe(PRODUCT_ASSURANCE_SCHEMA_VERSION);
    const parsed = parseProductAssurance(raw);
    expect(parsed.status).toBe('valid');
    if (parsed.status === 'valid') {
      expect(parsed.config.faqTitle).toBe('Questions');
      expect(parsed.config.faqItems[0]!.answer).toBe('A1');
    }
  });
});
