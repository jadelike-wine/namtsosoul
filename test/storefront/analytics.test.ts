import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import Analytics from '../../src/features/analytics/Analytics.astro';

const render = async (props: Record<string, string | undefined>) => {
  const container = await AstroContainer.create();
  return container.renderToString(Analytics, { props });
};

describe('analytics consent', () => {
  it('renders nothing without a valid measurement id', async () => {
    for (const measurementId of [undefined, '', 'not-a-tag']) {
      const html = await render({ measurementId, locale: 'en', path: '/' });
      expect(html).not.toContain('data-analytics');
      expect(html).not.toContain('Cookie settings');
    }
  });

  it('keeps Google off private and token-bearing pages', async () => {
    for (const path of ['/cart', '/checkout', '/order/abc', '/pay/xyz', '/account']) {
      const html = await render({ measurementId: 'G-TEST123', locale: 'en', path });
      expect(html).not.toContain('data-analytics');
      expect(html).not.toContain('googletagmanager.com');
    }
  });

  it('renders a compact, localized settings trigger alongside the consent panel', async () => {
    const english = await render({ measurementId: 'G-TEST123', locale: 'en', path: '/' });
    expect(english).toContain('data-analytics-id="G-TEST123"');
    expect(english).toContain('data-analytics-consent');
    expect(english).toContain('data-analytics-settings');
    expect(english).toContain('>Cookie settings</button>');
    expect(english).not.toContain('Analytics cookie settings');

    const chinese = await render({ measurementId: 'G-TEST123', locale: 'zh-CN', path: '/' });
    expect(chinese).toContain('>Cookie 设置</button>');
  });

  it('wires consent-gated GA4 ecommerce events on public pages', async () => {
    const html = await render({ measurementId: 'G-TEST123', locale: 'en', path: '/products/x' });
    expect(html).toContain("sendEvent('view_item', pageItem(null))");
    expect(html).toContain("action !== 'add_to_cart' && action !== 'begin_checkout'");
    // Notes/custom sizes must never be read into an analytics payload.
    expect(html).not.toContain('item_note');
    expect(html).not.toContain('custom_size');
  });
});
