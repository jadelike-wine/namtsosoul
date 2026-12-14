import { describe, expect, it } from 'vitest';
import { parseProductAssurance } from '../settings/productAssurance';
import { buildProductAssurance } from './productAssurance';

const options = { imageBaseUrl: '' };

const parsed = (config: Record<string, unknown>) => parseProductAssurance(JSON.stringify(config));

const base = {
  schema: 1,
  trustEnabled: true,
  trustTitle: 'What to expect',
  trustItems: [
    { icon: 'shipping', title: 'Sent from the studio', body: 'Orders leave in two to three working days.' },
    { icon: 'care', title: 'Care notes', body: 'Keep the piece dry.' },
  ],
  faqEnabled: true,
  faqTitle: 'Questions',
  faqItems: [
    { question: 'Can I combine orders?', answer: 'Yes — **when placed together**.' },
    { question: 'Do you gift wrap?', answer: 'Ask before ordering.' },
  ],
};

describe('buildProductAssurance', () => {
  it('returns null for absent, invalid, or disabled content', () => {
    expect(buildProductAssurance(null, options)).toBeNull();
    expect(buildProductAssurance(undefined, options)).toBeNull();
    expect(buildProductAssurance({ status: 'invalid', error: 'broken' }, options)).toBeNull();
    const disabled = parsed({ ...base, trustEnabled: false, faqEnabled: false });
    expect(buildProductAssurance(disabled, options)).toBeNull();
  });

  it('builds both sections with merchant titles and kept order', () => {
    const model = buildProductAssurance(parsed(base), options);
    expect(model?.trust?.title).toBe('What to expect');
    expect(model?.trust?.items.map((item) => item.title)).toEqual(['Sent from the studio', 'Care notes']);
    expect(model?.faq?.title).toBe('Questions');
    expect(model?.faq?.items.map((item) => item.question)).toEqual([
      'Can I combine orders?',
      'Do you gift wrap?',
    ]);
  });

  it('lets either section stand alone when the other is switched off', () => {
    const trustOnly = buildProductAssurance(parsed({ ...base, faqEnabled: false }), options);
    expect(trustOnly?.trust?.items).toHaveLength(2);
    expect(trustOnly?.faq).toBeNull();

    const faqOnly = buildProductAssurance(parsed({ ...base, trustEnabled: false }), options);
    expect(faqOnly?.trust).toBeNull();
    expect(faqOnly?.faq?.items).toHaveLength(2);
  });

  it('hides an enabled section that has no renderable items', () => {
    const empty = parsed({
      ...base,
      trustItems: [{ icon: 'shipping', title: '', body: '' }],
      faqItems: [{ question: 'Only a question', answer: '' }],
    });
    // Half-filled items make the stored document invalid, so the builder fails
    // closed rather than rendering one half of a pair.
    expect(empty.status).toBe('invalid');
    expect(buildProductAssurance(empty, options)).toBeNull();

    const blank = parsed({ ...base, trustItems: [], faqItems: [] });
    expect(buildProductAssurance(blank, options)).toBeNull();
  });

  it('renders FAQ answers through the sanitized Markdown boundary', () => {
    const model = buildProductAssurance(
      parsed({
        ...base,
        faqItems: [
          {
            question: 'Is raw HTML safe?',
            answer: 'Yes — `<b>not markup</b>`.\n\n[Bad link](javascript:alert(1))\n\n<script>alert(1)</script>',
          },
        ],
      }),
      options,
    );
    const html = model?.faq?.items[0]?.answerHtml ?? '';
    expect(html).toContain('<code>&lt;b&gt;not markup&lt;/b&gt;</code>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
  });

  it('keeps a card body as plain text, never Markdown markup', () => {
    const model = buildProductAssurance(
      parsed({ ...base, trustItems: [{ icon: 'general', title: 'Plain', body: '**not bold**' }], faqEnabled: false }),
      options,
    );
    expect(model?.trust?.items[0]?.body).toBe('**not bold**');
  });

  it('turns a blank section title into null and omits an empty body', () => {
    const model = buildProductAssurance(
      parsed({
        ...base,
        trustTitle: '   ',
        faqTitle: '',
        trustItems: [{ icon: 'general', title: 'Only a title', body: '   ' }],
        faqItems: [{ question: 'Q', answer: 'A' }],
      }),
      options,
    );
    expect(model?.trust?.title).toBeNull();
    expect(model?.trust?.items[0]?.body).toBeNull();
    expect(model?.faq?.title).toBeNull();
  });

  it('never emits an item whose title or pair is incomplete', () => {
    const model = buildProductAssurance(
      parsed({
        ...base,
        trustItems: [{ icon: 'general', title: '', body: '' }, { icon: 'shipping', title: 'Shown', body: '' }],
        faqItems: [{ question: 'Shown question', answer: 'Shown answer' }],
      }),
      options,
    );
    expect(model?.trust?.items).toHaveLength(1);
    expect(model?.faq?.items).toHaveLength(1);
  });
});
