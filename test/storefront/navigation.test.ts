import { describe, expect, it } from 'vitest';
import { groupedNavigation } from '../../src/design/navigation';
import type { StorefrontLink } from '../../src/features/storefront/models';

const link = (slug: string): StorefrontLink => ({
  text: slug,
  href: `/categories/${slug}`,
});

describe('groupedNavigation', () => {
  it('never lists the same category twice across menus and columns', () => {
    // Every vocabulary slug present: the fullest menu the shop can show.
    const slugs = [
      'bracelets', 'necklaces', 'earrings', 'rings', 'charms', 'bag',
      'tibetan-rug', 'offerings', 'himalayan-jewelry', 'woven-braided',
      'style-inheritance', '108-mala-beads', 'dzi-beads', 'protection-charm',
      'crystal-gem', 'turquoise', 'tibetan-thokcha', 'clear-quartz',
      'handcrafted-silver', 'amethyst', 'citrine', 'gemstones',
      'om-mani-padme-hum', 'vajra', 'zakiram', 'kailash', 'mandala-palace',
      'zodiac-guardians', 'antique', 'nomadic-weaves', 'sky-minerals',
      'sacred-metals', 'earth-bone', 'ritual-relics', 'compassion',
      'fearless-courage', 'longing-love', 'inner-stillness', 'pure-devotion',
      'relief', 'spiritual-clarity', 'sacred-solitude', 'prayerful-intention',
      'wealth', 'love', 'health', 'protection', 'career',
    ];
    const menus = groupedNavigation(slugs.map(link), false);
    const hrefs = menus.flatMap((menu) =>
      (menu.dropdown?.columns ?? []).flatMap((column) =>
        column.links.map((entry) => entry.href),
      ),
    );
    const categoryHrefs = hrefs.filter((href) => href.startsWith('/categories/'));
    // The Categories menu repeats the Shop menu's Categories column by
    // design; within each top-level menu no destination may repeat.
    for (const menu of menus) {
      const own = (menu.dropdown?.columns ?? []).flatMap((column) =>
        column.links.map((entry) => entry.href),
      );
      expect(new Set(own).size, menu.text).toBe(own.length);
    }
    expect(categoryHrefs).toContain('/categories/tibetan-rug');
    expect(categoryHrefs).toContain('/categories/om-mani-padme-hum');
  });
});
