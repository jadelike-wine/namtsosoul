import { describe, it, expect } from 'vitest';
import {
  displayMaterialTags,
  materialTagList,
  parseMaterialTags,
  parseProductForm,
  parseSpecsForm,
  parseSpecsJson,
  localizedSpecs,
} from './form';
import { toGrams } from '../shipping/weight';
import { validateVariantForm, validateVariantWeights } from './variants';

function form(data: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
}

/** Multi-value field appender for the specs editor's aligned arrays. */
function specForm(rows: Array<[string, string]>): FormData {
  const f = new FormData();
  f.set('name', 'X');
  f.set('price', '5');
  f.set('stock', '1');
  f.set('specs_editor', '1'); // the editor's presence marker
  for (const [name, value] of rows) {
    f.append('spec_name', name);
    f.append('spec_value', value);
  }
  return f;
}

describe('parseProductForm', () => {
  it('parses valid input and converts dollars → cents', () => {
    const r = parseProductForm(
      form({ name: 'Tee', price: '25.00', stock: '10', currency: 'USD', active: 'on' }),
    );
    expect('data' in r).toBe(true);
    if ('data' in r) {
      expect(r.data.name).toBe('Tee');
      expect(r.data.price_cents).toBe(2500);
      expect(r.data.stock).toBe(10);
      expect(r.data.currency).toBe('usd');
      expect(r.data.active).toBe(1);
    }
  });

  it('treats an absent checkbox as active=0', () => {
    const r = parseProductForm(form({ name: 'Tee', price: '5', stock: '1' }));
    if ('data' in r) expect(r.data.active).toBe(0);
  });

  it('rounds fractional cents', () => {
    const r = parseProductForm(form({ name: 'X', price: '9.999', stock: '1' }));
    if ('data' in r) expect(r.data.price_cents).toBe(1000);
  });

  it('normalizes a blank description to null', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', description: '   ' }));
    if ('data' in r) expect(r.data.description).toBeNull();
  });

  it('rejects an empty name', () => {
    expect('error' in parseProductForm(form({ name: '  ', price: '5', stock: '1' }))).toBe(true);
  });

  it('rejects a negative price', () => {
    expect('error' in parseProductForm(form({ name: 'X', price: '-5', stock: '1' }))).toBe(true);
  });

  it('rejects non-integer stock', () => {
    expect('error' in parseProductForm(form({ name: 'X', price: '5', stock: '1.5' }))).toBe(true);
  });

  it('defaults to requiring shipping with an unknown weight', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1' }));
    if ('data' in r) {
      expect(r.data.weight_grams).toBeNull();
      // Absent checkbox = 0, which is why the product FORM must always submit it
      // (see the hidden field in admin/products/[id].astro).
      expect(r.data.requires_shipping).toBe(0);
    }
  });

  it('converts weight from the store display unit to grams', () => {
    const r = parseProductForm(
      form({ name: 'X', price: '5', stock: '1', weight: '2.4', requires_shipping: 'on' }),
      { unit: 'kg' },
    );
    if ('data' in r) {
      expect(r.data.weight_grams).toBe(2400);
      expect(r.data.requires_shipping).toBe(1);
    }
  });

  it('keeps an explicit zero weight distinct from blank', () => {
    const zero = parseProductForm(form({ name: 'X', price: '5', stock: '1', weight: '0' }));
    if ('data' in zero) expect(zero.data.weight_grams).toBe(0);
    const blank = parseProductForm(form({ name: 'X', price: '5', stock: '1', weight: '' }));
    if ('data' in blank) expect(blank.data.weight_grams).toBeNull();
  });

  it('rejects a malformed weight', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', weight: 'heavy' }));
    expect('error' in r).toBe(true);
  });

  it('requires a weight only when a missing one would block sales', () => {
    const fields = { name: 'X', price: '5', stock: '1', active: 'on', requires_shipping: 'on' };
    expect('error' in parseProductForm(form(fields), { requireWeight: true })).toBe(true);
    // Same product with a flat fallback available: blank stays legal.
    expect('data' in parseProductForm(form(fields), { requireWeight: false })).toBe(true);
    // A digital product is never blocked by weight pricing.
    const digital = { name: 'X', price: '5', stock: '1', active: 'on' };
    expect('data' in parseProductForm(form(digital), { requireWeight: true })).toBe(true);
  });

  // ── Per-product content fields (short description / tags / specs / story) ──

  it('stores all four content fields on create', () => {
    const r = parseProductForm(
      form({
        name: 'Lake Bracelet',
        price: '5',
        stock: '1',
        short_description: 'Blue-green stones on a warm woven cord.',
        tags: 'Turquoise\nCotton Cord',
        design_story: '## Inspiration\n\nA still lake at dusk.',
        spec_name: 'Item Type',
        specs_editor: '1',
        spec_value: 'Bracelet',
      }),
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBe('Blue-green stones on a warm woven cord.');
    expect(r.data.tags).toBe('Turquoise, Cotton Cord');
    expect(r.data.specs_json).toBe('[{"name":"Item Type","value":"Bracelet"}]');
    expect(r.data.design_story).toBe('## Inspiration\n\nA still lake at dusk.');
    // The old description was not set here — the new fields must not have
    // pulled it in or fabricated anything.
    expect(r.data.description).toBeNull();
  });

  it('normalizes blank content fields to null so old products keep rendering', () => {
    const r = parseProductForm(
      form({
        name: 'X',
        price: '5',
        stock: '1',
        short_description: '   ',
        tags: '\n \n',
        spec_name: '',
        specs_editor: '1',
        spec_value: '',
        design_story: '',
      }),
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBeNull();
    expect(r.data.tags).toBeNull();
    expect(r.data.specs_json).toBeNull();
    expect(r.data.design_story).toBeNull();
  });

  it('clears content fields when the form posts them empty', () => {
    // Same shape as the edit form: every textarea submits, blank = cleared.
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', design_story: '' }));
    if ('error' in r) throw new Error(r.error);
    expect(r.data.design_story).toBeNull();
  });

  it('rejects an over-long short description', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', short_description: 'a'.repeat(351) }));
    expect('error' in r).toBe(true);
    if ('error' in r) expect(r.error).toMatch(/Short description/);
  });

  it('accepts a short description at the limit', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', short_description: 'a'.repeat(350) }));
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toHaveLength(350);
  });

  it('rejects values without a name and skips empty values', () => {
    const noName = parseProductForm(specForm([['', 'Bracelet']]));
    expect('error' in noName && noName.error).toMatch(/Spec name is required/);
    const noValue = parseProductForm(specForm([['Material', '']]));
    expect('data' in noValue && noValue.data.specs_json).toBeNull();
  });

  it('rejects over-long spec text and too many specs', () => {
    expect('error' in parseProductForm(specForm([['a'.repeat(61), 'v']]))).toBe(true);
    expect('error' in parseProductForm(specForm([['n', 'v'.repeat(301)]]))).toBe(true);
    const tooMany = parseProductForm(
      specForm(Array.from({ length: 21 }, (_, i) => [`n${i}`, `v${i}`] as [string, string])),
    );
    expect('error' in tooMany && tooMany.error).toMatch(/20 specs or fewer/);
  });

  it('rejects over-long and over-many tags', () => {
    const longTag = parseProductForm(form({ name: 'X', price: '5', stock: '1', tags: 'a'.repeat(61) }));
    expect('error' in longTag && longTag.error).toMatch(/60 characters or fewer/);
    const many = parseProductForm(
      form({ name: 'X', price: '5', stock: '1', tags: Array.from({ length: 25 }, (_, i) => `tag${i}`).join('\n') }),
    );
    expect('error' in many && many.error).toMatch(/24 material tags or fewer/);
  });
});

describe('parseProductForm — absent vs submitted content fields', () => {
  // What an edit endpoint passes: the row it is about to overwrite.
  const existingContent = {
    short_description: 'Saved intro.',
    tags: 'Turquoise, Cotton Cord',
    specs_json: '[{"name":"Item Type","value":"Bracelet"}]',
    design_story: 'Saved story.',
  };

  it('a partial update preserves omitted content fields', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1' }), { existing: existingContent });
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBe('Saved intro.');
    expect(r.data.tags).toBe('Turquoise, Cotton Cord');
    expect(r.data.specs_json).toBe('[{"name":"Item Type","value":"Bracelet"}]');
    expect(r.data.design_story).toBe('Saved story.');
  });

  it('absent content fields on a create fall back to null', () => {
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1' }));
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBeNull();
    expect(r.data.tags).toBeNull();
    expect(r.data.specs_json).toBeNull();
    expect(r.data.design_story).toBeNull();
  });

  it('submitting empty content fields clears them (the admin form always submits)', () => {
    const r = parseProductForm(
      form({
        name: 'X',
        price: '5',
        stock: '1',
        short_description: '',
        tags: '',
        design_story: '',
        spec_name: '',
        specs_editor: '1',
        spec_value: '',
      }),
      { existing: existingContent },
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBeNull();
    expect(r.data.tags).toBeNull();
    expect(r.data.specs_json).toBeNull();
    expect(r.data.design_story).toBeNull();
  });

  it('submitting a value replaces the stored one', () => {
    const r = parseProductForm(
      form({
        name: 'X',
        price: '5',
        stock: '1',
        short_description: 'New intro.',
        tags: 'New Tag',
        design_story: 'New story.',
        specs_editor: '1',
        spec_name: 'Size',
        spec_value: 'Adjustable',
      }),
      { existing: existingContent },
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.data.short_description).toBe('New intro.');
    expect(r.data.tags).toBe('New Tag');
    expect(r.data.specs_json).toBe('[{"name":"Size","value":"Adjustable"}]');
    expect(r.data.design_story).toBe('New story.');
  });

  it('the specs_editor marker without spec rows clears specs (JavaScript row removal)', () => {
    // With JS, the merchant deletes every row: the form submits the marker but
    // NO spec fields — that must clear, not preserve.
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1', specs_editor: '1' }), {
      existing: existingContent,
    });
    if ('error' in r) throw new Error(r.error);
    expect(r.data.specs_json).toBeNull();
    // The other content fields were not submitted, so they stay.
    expect(r.data.short_description).toBe('Saved intro.');
  });

  it('without the editor marker, submitted spec fields do not overwrite', () => {
    const r = parseProductForm(
      form({ name: 'X', price: '5', stock: '1', spec_name: 'Hacked', spec_value: 'nope' }),
      { existing: existingContent },
    );
    if ('error' in r) throw new Error(r.error);
    expect(r.data.specs_json).toBe('[{"name":"Item Type","value":"Bracelet"}]');
  });

  it('skips content-field validation for fields the request does not submit', () => {
    // An over-limit value in an absent field cannot fail a request that never
    // sent it — only submitted fields are parsed and validated.
    const stored = { ...existingContent, tags: 'a'.repeat(200) };
    const r = parseProductForm(form({ name: 'X', price: '5', stock: '1' }), { existing: stored });
    if ('error' in r) throw new Error(r.error);
    expect(r.data.tags).toBe(stored.tags);
    const badSpecs = { ...existingContent, specs_json: 'not json' };
    const r2 = parseProductForm(form({ name: 'X', price: '5', stock: '1' }), { existing: badSpecs });
    if ('error' in r2) throw new Error(r2.error);
    expect(r2.data.specs_json).toBe('not json'); // carried as-is; the read side is tolerant
  });
});

describe('parseMaterialTags', () => {
  it('splits on newlines and commas and normalizes whitespace', () => {
    expect(parseMaterialTags('Turquoise\nCotton Cord,\n  Handwoven  ')).toEqual({
      tags: ['Turquoise', 'Cotton Cord', 'Handwoven'],
    });
    expect(parseMaterialTags('Blue   stone')).toEqual({ tags: ['Blue stone'] });
  });

  it('drops blank pieces and case-insensitive duplicates', () => {
    expect(parseMaterialTags('Turquoise\n\nturquoise\nTURQUOISE')).toEqual({ tags: ['Turquoise'] });
    expect(parseMaterialTags('\n  \n')).toEqual({ tags: [] });
  });
});

describe('materialTagList', () => {
  it('reads the stored comma-separated column back as chips', () => {
    expect(materialTagList('Turquoise, Cotton Cord')).toEqual(['Turquoise', 'Cotton Cord']);
    expect(materialTagList(null)).toEqual([]);
    expect(materialTagList('')).toEqual([]);
    expect(materialTagList(' , , ')).toEqual([]);
  });
});

describe('displayMaterialTags', () => {
  it('filters curation markers, keeps material tags', () => {
    expect(displayMaterialTags('featured, Turquoise, Cotton Cord')).toEqual(['Turquoise', 'Cotton Cord']);
    expect(displayMaterialTags('Selection, 精选, New, 新品, New Arrival, New Arrivals, Agate')).toEqual(['Agate']);
    expect(displayMaterialTags('FEATURED, agate')).toEqual(['agate']);
    expect(displayMaterialTags(null)).toEqual([]);
  });

  it('leaves materialTagList unfiltered for selection detection', () => {
    expect(materialTagList('featured, Turquoise')).toEqual(['featured', 'Turquoise']);
  });
});

describe('parseSpecsJson', () => {
  it('round-trips the stored JSON', () => {
    const stored = JSON.stringify([
      { name: 'Item Type', value: 'Bracelet' },
      { name: 'Material', value: 'Turquoise, Cotton Cord' },
    ]);
    expect(parseSpecsJson(stored)).toEqual([
      { name: 'Item Type', value: 'Bracelet' },
      { name: 'Material', value: 'Turquoise, Cotton Cord' },
    ]);
  });

  it('degrades malformed or unexpected values to no specs (never throws)', () => {
    expect(parseSpecsJson(null)).toEqual([]);
    expect(parseSpecsJson('')).toEqual([]);
    expect(parseSpecsJson('not json at all')).toEqual([]);
    expect(parseSpecsJson('{"name":"a"}')).toEqual([]); // object, not array
    expect(parseSpecsJson('[1, "x", null]')).toEqual([]); // no usable rows
    expect(parseSpecsJson('[{"name":"", "value":"v"}]')).toEqual([]); // no label → no row
    expect(parseSpecsJson('[{"name":"Size","value":42}]')).toEqual([]);
  });
});

describe('parseSpecsForm', () => {
  it('retains per-row Chinese translations when rows are reordered', () => {
    const f = specForm([['Material', 'Turquoise'], ['Item Type', 'Earrings']]);
    f.append('spec_name_zh', '材质');
    f.append('spec_value_zh', '绿松石');
    f.append('spec_name_zh', '商品类型');
    f.append('spec_value_zh', '耳环');
    const result = parseSpecsForm(f);
    if ('error' in result) throw new Error(result.error);
    expect(parseSpecsJson(result.specs_json)).toEqual([
      { name: 'Material', value: 'Turquoise', name_zh: '材质', value_zh: '绿松石' },
      { name: 'Item Type', value: 'Earrings', name_zh: '商品类型', value_zh: '耳环' },
    ]);
  });
  it('requires the three standard fields when the editor opts in', () => {
    const f = specForm([['Item Type', 'Earrings'], ['Material', 'Turquoise'], ['Craft', '']]);
    f.set('specs_requirements', '1');
    expect(parseSpecsForm(f)).toEqual({ error: 'Spec the package includes is required.' });
    f.append('spec_name', 'The Package Includes');
    f.append('spec_value', 'One pair of earrings');
    const result = parseSpecsForm(f);
    expect('specs' in result && result.specs.map((s) => s.name)).toEqual(['Item Type', 'Material', 'The Package Includes']);
  });
  it('skips fully blank rows (the no-JS delete) and keeps the rest in order', () => {
    const r = parseSpecsForm(specForm([['Item Type', 'Bracelet'], ['', ''], ['Size', 'Adjustable']]));
    if ('error' in r) throw new Error(r.error);
    expect(r.specs).toEqual([
      { name: 'Item Type', value: 'Bracelet' },
      { name: 'Size', value: 'Adjustable' },
    ]);
    expect(r.specs_json).toBe('[{"name":"Item Type","value":"Bracelet"},{"name":"Size","value":"Adjustable"}]');
  });

  it('serializes an all-blank editor to null', () => {
    const r = parseSpecsForm(specForm([['', ''], ['', '']]));
    if ('error' in r) throw new Error(r.error);
    expect(r.specs_json).toBeNull();
  });

  it('refuses a form whose name/value arrays do not align', () => {
    const f = specForm([['n', 'v']]);
    f.delete('spec_value');
    expect('error' in parseSpecsForm(f)).toBe(true);
  });
});

describe('localizedSpecs', () => {
  it('shows Chinese where present and otherwise falls back to the English source', () => {
    const specs = [{ name: 'Material', value: 'Turquoise', name_zh: '材质', value_zh: '绿松石' }, { name: 'Care', value: 'Keep dry' }];
    expect(localizedSpecs(specs, 'zh-CN')).toEqual([{ name: '材质', value: '绿松石' }, { name: 'Care', value: 'Keep dry' }]);
    expect(localizedSpecs(specs, 'en')).toEqual([{ name: 'Material', value: 'Turquoise' }, { name: 'Care', value: 'Keep dry' }]);
  });
});

describe('validateVariantWeights', () => {
  // The route runs this BEFORE its first write; a mid-save failure left the
  // image/product/category changes committed behind an error page.
  const withWeights = (...weights: string[]) => {
    const f = new FormData();
    for (const w of weights) f.append('v_weight', w);
    return f;
  };
  it('refuses the inputs that used to be silently discarded', () => {
    expect(validateVariantWeights(withWeights('heavy'), 'g')).toMatch(/must be a number/);
    expect(validateVariantWeights(withWeights('-1'), 'g')).toMatch(/negative/);
    expect(validateVariantWeights(withWeights('0.5'), 'g')).toMatch(/decimal places/);
    expect(validateVariantWeights(withWeights('2000'), 'kg')).toMatch(/too heavy/);
  });
  it('names the offending row', () => {
    expect(validateVariantWeights(withWeights('1', 'heavy'), 'g')).toMatch(/^Variant 2:/);
  });
  it('accepts blank (inherit), zero, and ordinary values', () => {
    expect(validateVariantWeights(withWeights('', '0', '250'), 'g')).toBeNull();
    expect(validateVariantWeights(new FormData(), 'g')).toBeNull();
  });
  it('parses with the same rules as toGrams', () => {
    expect(toGrams('', 'g')).toEqual({ status: 'blank' });
    expect(toGrams('0', 'g')).toEqual({ status: 'ok', grams: 0 });
  });
});

describe('validateVariantForm', () => {
  const rows = (data: Record<string, string[]>) => {
    const f = new FormData();
    for (const [k, vs] of Object.entries(data)) for (const v of vs) f.append(k, v);
    return f;
  };
  it('refuses variant prices/stock that used to silently become 0', () => {
    expect(validateVariantForm(rows({ v_id: ['1'], v_label: ['Large'], v_price: ['12a'], v_stock: ['3'] })))
      .toMatch(/^Variant 1: price/);
    expect(validateVariantForm(rows({ v_id: ['1'], v_label: ['Large'], v_price: ['-5'], v_stock: ['3'] })))
      .toMatch(/price must be a non-negative number/);
    expect(validateVariantForm(rows({ v_id: ['1'], v_label: ['Large'], v_price: ['5'], v_stock: ['1.5'] })))
      .toMatch(/stock must be a non-negative whole number/);
    expect(validateVariantForm(rows({ v_id: [''], v_label: ['New'], v_price: ['5'], v_stock: ['-2'] })))
      .toMatch(/stock/);
  });
  it('refuses add-on prices that used to silently become 0', () => {
    expect(validateVariantForm(rows({ e_id: ['2'], e_label: ['Gift wrap'], e_price: ['free'] })))
      .toMatch(/^Add-on 1: price/);
    expect(validateVariantForm(rows({ e_id: [''], e_label: ['Gift wrap'], e_price: ['-1'] })))
      .toMatch(/price/);
  });
  it('refuses a cleared label on an existing row instead of ignoring it', () => {
    expect(validateVariantForm(rows({ v_id: ['1'], v_label: ['  '], v_price: ['5'], v_stock: ['3'] })))
      .toMatch(/label cannot be blank/);
    expect(validateVariantForm(rows({ e_id: ['2'], e_label: [''], e_price: ['5'] })))
      .toMatch(/label cannot be blank/);
  });
  it('accepts blank price/stock (stored as 0), zero, and ordinary values', () => {
    expect(validateVariantForm(rows({
      v_id: ['1', ''], v_label: ['Large', 'Small'], v_price: ['', '0'], v_stock: ['0', ''],
      e_id: ['2'], e_label: ['Gift wrap'], e_price: [''],
    }))).toBeNull();
    expect(validateVariantForm(new FormData())).toBeNull();
  });
  it('ignores blank new rows and rows marked for removal', () => {
    expect(validateVariantForm(rows({ v_id: [''], v_label: [''], v_price: ['junk'], v_stock: ['junk'] }))).toBeNull();
    expect(validateVariantForm(rows({
      v_id: ['1'], v_label: [''], v_price: ['junk'], v_stock: ['junk'], v_remove: ['1'],
    }))).toBeNull();
  });
  it('localizes through the tr callback', () => {
    const zh = (_en: string, text: string) => text;
    expect(validateVariantForm(rows({ v_id: ['1'], v_label: ['大号'], v_price: ['x'], v_stock: ['1'] }), zh))
      .toMatch(/价格必须是非负数字/);
  });
});
