import { beforeEach, describe, expect, it, vi } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';

/**
 * Renders the admin order/customer/dashboard templates through AstroContainer
 * with their D1 readers mocked. Each string asserted here is interface copy a
 * merchant of that language actually sees; the mock data (buyer email, product
 * name, notes) is deliberately left untranslated.
 */

const mocks = vi.hoisted(() => ({
  listOrders: vi.fn(),
  countOrders: vi.fn(),
  getOrder: vi.fn(),
  getOrderByPublicId: vi.fn(),
  listUnresolvedInventoryExceptions: vi.fn(),
  listOrderItemsWithImages: vi.fn(),
  listOrderInventoryExceptions: vi.fn(),
  orderStats: vi.fn(),
  dailyOrderTotals: vi.fn(),
  dashboardTodoCounts: vi.fn(),
  listUnmatchedRefundEvents: vi.fn(),
  getCustomerSummary: vi.fn(),
  getCustomerOrders: vi.fn(),
  hasCustomerAccount: vi.fn(),
  countCustomers: vi.fn(),
  countAllProducts: vi.fn(),
  lowStockProducts: vi.fn(),
  countLowStockProducts: vi.fn(),
  getSecret: vi.fn(),
  getEmailProvider: vi.fn(),
  getStoreSettings: vi.fn(),
  getSetting: vi.fn(),
  getCheckoutNote: vi.fn(),
  orderPublicIdsWithNotes: vi.fn(),
  getLabelRecord: vi.fn(),
  isPurchaseStale: vi.fn(),
  listLabelAttempts: vi.fn(),
  listOrderNotifications: vi.fn(),
}));

vi.mock('../../layouts/AdminLayout.astro', async () => {
  const stub = await import('./fixtures/AdminLayoutStub.astro');
  return { default: stub.default };
});
vi.mock('../refunds/RefundPanel.astro', async () => {
  const stub = await import('./fixtures/RefundPanelStub.astro');
  return { default: stub.default };
});
vi.mock('../orders/db', () => ({
  listOrders: mocks.listOrders,
  countOrders: mocks.countOrders,
  getOrder: mocks.getOrder,
  getOrderByPublicId: mocks.getOrderByPublicId,
  listUnresolvedInventoryExceptions: mocks.listUnresolvedInventoryExceptions,
  listOrderItemsWithImages: mocks.listOrderItemsWithImages,
  listOrderInventoryExceptions: mocks.listOrderInventoryExceptions,
  orderStats: mocks.orderStats,
  dailyOrderTotals: mocks.dailyOrderTotals,
  dashboardTodoCounts: mocks.dashboardTodoCounts,
}));
vi.mock('../refunds/db', () => ({ listUnmatchedRefundEvents: mocks.listUnmatchedRefundEvents }));
vi.mock('../customers/db', () => ({
  getCustomerSummary: mocks.getCustomerSummary,
  getCustomerOrders: mocks.getCustomerOrders,
  hasCustomerAccount: mocks.hasCustomerAccount,
  countCustomers: mocks.countCustomers,
}));
vi.mock('../products/db', () => ({
  countAllProducts: mocks.countAllProducts,
  lowStockProducts: mocks.lowStockProducts,
  countLowStockProducts: mocks.countLowStockProducts,
}));
vi.mock('../secrets/store', () => ({ getSecret: mocks.getSecret }));
vi.mock('../email', () => ({ getEmailProvider: mocks.getEmailProvider }));
vi.mock('../settings/db', () => ({
  getStoreSettings: mocks.getStoreSettings,
  getSetting: mocks.getSetting,
}));
vi.mock('../orders/checkoutNote', () => ({
  getCheckoutNote: mocks.getCheckoutNote,
  orderPublicIdsWithNotes: mocks.orderPublicIdsWithNotes,
}));
vi.mock('../email/outboxStore', () => ({ listOrderNotifications: mocks.listOrderNotifications }));
vi.mock('../shipping/labelStore', () => ({
  getLabelRecord: mocks.getLabelRecord,
  isPurchaseStale: mocks.isPurchaseStale,
  listLabelAttempts: mocks.listLabelAttempts,
}));

import Dashboard from '../../pages/admin/index.astro';
import OrdersIndex from '../../pages/admin/orders/index.astro';
import OrderDetail from '../../pages/admin/orders/[id].astro';
import CustomerDetail from '../../pages/admin/customers/[email].astro';

const ORDER_TOKEN = 'aaaaaaaaaa';
const ORDER_PUBLIC_ID = `ord_${ORDER_TOKEN}`;

const order = (over: Record<string, unknown> = {}) => ({
  id: 7,
  public_id: ORDER_PUBLIC_ID,
  email: 'buyer@example.com',
  amount_total_cents: 11850,
  currency: 'usd',
  status: 'paid',
  fulfillment_status: 'unfulfilled',
  created_at: '2026-01-02 03:04:05',
  fulfilled_at: null,
  shipping_cents: 500,
  discount_cents: 100,
  tax_cents: 50,
  shipping_label: null,
  shipping_weight_grams: null,
  provider_session_id: 'cs_test_123',
  provider_payment_id: null,
  provider_refunded_cents: 0,
  external_refunded_cents: 0,
  refunded_cents: 0,
  refund_review_reason: null,
  refund_reviewed_at: null,
  payment_method: 'stripe',
  delivery_method: 'shipping',
  ship_address: null,
  tracking_carrier: null,
  tracking_number: null,
  label_url: null,
  ...over,
});

const otherOrder = order({
  id: 8,
  public_id: 'ord_bbbbbbbbbb',
  amount_total_cents: 5000,
  status: 'refunded',
  fulfillment_status: 'fulfilled',
  payment_method: 'lightning',
  shipping_cents: 0,
  discount_cents: 0,
  tax_cents: 0,
});

const settings = { timeZone: 'UTC', weightUnit: 'g', setupComplete: true };

/** Rendered text with tags stripped, for sentences a link splits in the HTML. */
const plain = (html: string) => html.replace(/<[^>]+>/g, '');

const render = async (
  Component: unknown,
  options: { path: string; locale: 'en' | 'zh-CN'; params?: Record<string, string> },
) => {
  const container = await AstroContainer.create();
  return container.renderToString(Component as never, {
    request: new Request(`http://localhost${options.path}`, {
      headers: { cookie: `locale=${options.locale}` },
    }),
    params: options.params,
    locals: { settings } as never,
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listOrders.mockResolvedValue([order(), otherOrder]);
  mocks.countOrders.mockResolvedValue(2);
  mocks.getOrder.mockImplementation(async (_db: unknown, id: number) =>
    id === 7 ? order() : id === 8 ? otherOrder : null,
  );
  mocks.getOrderByPublicId.mockResolvedValue(order());
  mocks.listUnresolvedInventoryExceptions.mockResolvedValue([]);
  mocks.listOrderItemsWithImages.mockResolvedValue([
    {
      product_id: 1,
      product_public_id: 'prod_aaaaaaaaaa',
      name: 'Merino Wool Beanie',
      price_cents: 5700,
      quantity: 2,
      note: 'Gift wrap please',
    },
  ]);
  mocks.listOrderInventoryExceptions.mockResolvedValue([]);
  mocks.orderStats.mockResolvedValue({ revenue_cents: 11850, refunded_cents: 500, count: 2, demo_count: 0 });
  mocks.dashboardTodoCounts.mockResolvedValue({ unfulfilled: 0, refundReview: 0, deadNotifications: 0 });
  mocks.dailyOrderTotals.mockResolvedValue([]);
  mocks.listUnmatchedRefundEvents.mockResolvedValue([]);
  mocks.getCustomerSummary.mockResolvedValue({ orders: 2, lifetime_cents: 17345 });
  mocks.hasCustomerAccount.mockResolvedValue(true);
  mocks.getCustomerOrders.mockResolvedValue([
    order({ amount_total_cents: 12345 }),
    otherOrder,
  ]);
  mocks.countCustomers.mockResolvedValue(1);
  mocks.countAllProducts.mockResolvedValue(3);
  mocks.lowStockProducts.mockResolvedValue([]);
  mocks.countLowStockProducts.mockResolvedValue(0);
  mocks.getSecret.mockResolvedValue(null);
  mocks.getEmailProvider.mockResolvedValue(null);
  mocks.getStoreSettings.mockResolvedValue({});
  mocks.getSetting.mockResolvedValue(null);
  mocks.getCheckoutNote.mockResolvedValue(null);
  mocks.orderPublicIdsWithNotes.mockResolvedValue(new Set([ORDER_PUBLIC_ID]));
  mocks.getLabelRecord.mockResolvedValue(null);
  mocks.isPurchaseStale.mockReturnValue(false);
  mocks.listLabelAttempts.mockResolvedValue([]);
  mocks.listOrderNotifications.mockResolvedValue([
    { kind: 'customer-receipt', state: 'dead', attempts: 5, last_error: 'Mailbox full', sent_at: null, created_at: '2026-01-02 03:04:05' },
    { kind: 'owner-notification', state: 'sent', attempts: 1, last_error: null, sent_at: '2026-01-02 03:05:05', created_at: '2026-01-02 03:04:05' },
  ]);
});

describe('orders list', () => {
  it('renders Chinese lookup, filter, inventory and refund wording for zh-CN', async () => {
    mocks.listUnresolvedInventoryExceptions.mockResolvedValue([
      { order_public_id: ORDER_PUBLIC_ID, shortfall_qty: 2 },
    ]);
    mocks.listUnmatchedRefundEvents.mockResolvedValue([
      {
        provider_event_id: 'evt_unmatched',
        provider_payment_id: 'pi_unknown',
        cumulative_refunded_cents: 1200,
        currency: 'usd',
        created_at: '2026-01-02 03:04:05',
        order_id: null,
        last_error: null,
      },
      {
        provider_event_id: 'evt_conflict',
        provider_payment_id: 'pi_known',
        cumulative_refunded_cents: 1200,
        currency: 'usd',
        created_at: '2026-01-02 03:04:05',
        order_id: 7,
        last_error: 'currency_mismatch',
      },
    ]);

    const html = await render(OrdersIndex, {
      path: '/admin/orders?q=zzz&status=paid',
      locale: 'zh-CN',
    });

    expect(html).toContain('没有匹配“zzz”的订单。');
    expect(html).toContain('1 个库存异常需要处理');
    expect(html).toContain(`订单 #${ORDER_TOKEN}`);
    expect(html).toContain('超售 2 件');
    expect(html).toContain('2 笔退款需要处理');
    expect(html).toContain('没有订单记录该笔付款');
    expect(plain(html)).toContain(`与订单 #${ORDER_TOKEN}（币种不匹配）`);
    expect(html).toContain('币种不匹配');
    expect(html).toContain('忽略');
    expect(html).toContain('重试');
    expect(html).toContain('2 条订单');
    expect(html).toContain('已支付');
    expect(html).toContain('data-label="总计"');
    // Nothing from the English branch, and merchant data left as recorded.
    for (const english of [
      'No order matches',
      'inventory exception',
      'refunds need attention',
      'Conflicts with',
      'currency mismatch',
      'data-label="Total"',
      '2 orders',
    ]) {
      expect(html).not.toContain(english);
    }
    expect(html).toContain('buyer@example.com');
    // The noted order is badged in the list; the other row is not.
    expect(html).toContain('买家留了备注');
    expect(html.match(/>备注</g)).toHaveLength(1);
  });

  it('keeps the English wording for en', async () => {
    mocks.listUnresolvedInventoryExceptions.mockResolvedValue([
      { order_public_id: ORDER_PUBLIC_ID, shortfall_qty: 2 },
    ]);
    mocks.listUnmatchedRefundEvents.mockResolvedValue([
      {
        provider_event_id: 'evt_conflict',
        provider_payment_id: 'pi_known',
        cumulative_refunded_cents: 1200,
        currency: 'usd',
        created_at: '2026-01-02 03:04:05',
        order_id: 7,
        last_error: 'currency_mismatch',
      },
    ]);

    const html = await render(OrdersIndex, {
      path: '/admin/orders?q=zzz&status=paid',
      locale: 'en',
    });

    expect(html).toContain('No order matches “zzz”.');
    expect(html).toContain('1 inventory exception needs attention');
    expect(html).toContain(`Order #${ORDER_TOKEN}`);
    expect(html).toContain('2 units oversold');
    expect(html).toContain('1 refund needs attention');
    expect(plain(html)).toContain(`Conflicts with order #${ORDER_TOKEN} — currency mismatch`);
    expect(html).toContain('2 orders');
    expect(html).not.toContain('没有匹配');
    expect(html).not.toContain('币种不匹配');
  });

  it('keeps the singular/plural forms for the empty and unfiltered states', async () => {
    mocks.countOrders.mockResolvedValue(0);
    mocks.listOrders.mockResolvedValue([]);
    const zh = await render(OrdersIndex, { path: '/admin/orders', locale: 'zh-CN' });
    expect(zh).toContain('暂无订单。');

    const en = await render(OrdersIndex, { path: '/admin/orders', locale: 'en' });
    expect(en).toContain('No orders yet.');
  });
});

describe('order detail', () => {
  const attempts = [
    {
      outcome: 'purchased',
      provider: 'USPS',
      service: 'Priority',
      amount_cents: 850,
      tracking_number: '9400100000000000000001',
      transaction_id: 'trx_1',
      error: null,
      label_url: null,
      settled_at: '2026-01-02 04:05:00',
    },
    {
      outcome: 'force_discarded',
      provider: 'USPS',
      service: 'Ground',
      amount_cents: null,
      tracking_number: null,
      transaction_id: null,
      error: 'Shippo answered 500.',
      label_url: null,
      settled_at: '2026-01-02 05:05:00',
    },
    {
      outcome: 'failed',
      provider: 'UPS',
      service: 'Ground',
      amount_cents: null,
      tracking_number: null,
      transaction_id: null,
      error: 'Selected rate no longer offered.',
      label_url: null,
      settled_at: '2026-01-02 06:05:00',
    },
  ];

  beforeEach(() => {
    mocks.listLabelAttempts.mockResolvedValue(attempts);
    mocks.listOrderItemsWithImages.mockResolvedValue([
      {
        product_id: 1,
        product_public_id: 'prod_aaaaaaaaaa',
        name: 'Merino Wool Beanie',
        price_cents: 5700,
        quantity: 2,
        note: 'Gift wrap please',
      },
    ]);
  });

  it('localizes the table labels, carrier option, label history and stored diagnostics for zh-CN', async () => {
    mocks.getCheckoutNote.mockResolvedValue('Leave at the door');
    const html = await render(OrderDetail, {
      path: `/admin/orders/${ORDER_PUBLIC_ID}`,
      params: { id: ORDER_PUBLIC_ID },
      locale: 'zh-CN',
    });

    expect(html).toContain('data-label="单价"');
    expect(html).toContain('data-label="数量"');
    expect(html).toContain('data-label="小计"');
    expect(html).toContain('商品备注：');
    expect(html).toContain('其他');
    expect(html).toContain('已购买');
    expect(html).toContain('已强制丢弃');
    expect(html).toContain('失败');
    expect(html).toContain('Shippo 返回状态 500。');
    expect(html).toContain('所选运费已不再提供。');
    expect(html).toContain('订单备注');
    expect(html).toContain('Leave at the door');
    expect(html).toContain('邮件投递');
    expect(html).toContain('客户确认信');
    expect(html).toContain('发送失败（已放弃）');
    expect(html).toContain('Mailbox full');

    for (const english of [
      'data-label="Unit price"',
      'data-label="Qty"',
      'data-label="Line total"',
      'Force-discarded',
      '>Other<',
      'Selected rate no longer offered.',
      'Shippo answered 500.',
      'Item note:',
      'Order note',
    ]) {
      expect(html).not.toContain(english);
    }
    // Merchant-authored / provider content is not translated.
    expect(html).toContain('Merino Wool Beanie');
    expect(html).toContain('USPS Priority');
  });

  it('keeps the English table labels, outcomes and carrier names for en', async () => {
    const html = await render(OrderDetail, {
      path: `/admin/orders/${ORDER_PUBLIC_ID}`,
      params: { id: ORDER_PUBLIC_ID },
      locale: 'en',
    });
    expect(html).toContain('data-label="Unit price"');
    expect(html).toContain('data-label="Qty"');
    expect(html).toContain('data-label="Line total"');
    expect(html).toContain('>Other<');
    expect(html).toContain('Force-discarded');
    expect(html).toContain('Failed');
    expect(html).toContain('Purchased');
    expect(html).toContain('Shippo answered 500.');
    expect(html).toContain('Selected rate no longer offered.');
    expect(html).toContain('Email delivery');
    expect(html).toContain('Customer receipt');
    expect(html).toContain('Failed (gave up)');
    expect(html).not.toContain('data-label="单价"');
    expect(html).not.toContain('已强制丢弃');
  });
});

describe('customer detail', () => {
  it('localizes the back link, summary and known order statuses for zh-CN', async () => {
    const html = await render(CustomerDetail, {
      path: '/admin/customers/buyer%40example.com',
      params: { email: 'buyer%40example.com' },
      locale: 'zh-CN',
    });
    expect(html).toContain('返回客户列表');
    expect(html).toContain('2 个订单 · 累计消费 $173.45');
    expect(html).toContain('已注册账户');
    expect(html).toContain('href="mailto:buyer@example.com"');
    expect(html).toContain('发送邮件');
    expect(html).toContain('已支付');
    expect(html).toContain('已退款');
    expect(html).not.toContain('Back to customers');
    expect(html).not.toContain('orders ·');
    expect(html).not.toContain('>paid<');
    expect(html).not.toContain('>refunded<');
    // The merchant's customer identifier is not translated.
    expect(html).toContain('buyer@example.com');
  });

  it('keeps English wording and status values for en', async () => {
    const html = await render(CustomerDetail, {
      path: '/admin/customers/buyer%40example.com',
      params: { email: 'buyer%40example.com' },
      locale: 'en',
    });
    expect(html).toContain('Back to customers');
    expect(html).toContain('2 orders · $173.45 lifetime');
    expect(html).toContain('Registered account');
    expect(html).toContain('href="mailto:buyer@example.com"');
    expect(html).toContain('Email customer');
    expect(html).toContain('>paid<');
    expect(html).toContain('>refunded<');
    expect(html).not.toContain('返回客户列表');
  });

  it('uses the singular order form in English', async () => {
    mocks.getCustomerSummary.mockResolvedValue({ orders: 1, lifetime_cents: 5000 });
    mocks.getCustomerOrders.mockResolvedValue([otherOrder]);
    mocks.hasCustomerAccount.mockResolvedValue(false);
    const html = await render(CustomerDetail, {
      path: '/admin/customers/buyer%40example.com',
      params: { email: 'buyer%40example.com' },
      locale: 'en',
    });
    expect(html).toContain('1 order · $50.00 lifetime');
    expect(html).toContain('Guest checkout (no registered account)');
  });
});

describe('dashboard', () => {
  it('localizes the low-stock count for zh-CN', async () => {
    mocks.lowStockProducts.mockResolvedValue([
      { public_id: 'prod_aaaaaaaaaa', name: 'Last one', stock: 0, pool_stock: 2 },
    ]);
    const html = await render(Dashboard, { path: '/admin', locale: 'zh-CN' });
    expect(html).toContain('订单总额（含运费/税）减退款');
    expect(html).toContain('库存紧张');
    expect(html).toContain('剩 2 件');
    expect(html).not.toContain('2 left');
  });

  it('shows the todo strip and demo-exclusion note', async () => {
    mocks.orderStats.mockResolvedValue({
      revenue_cents: 11850,
      refunded_cents: 500,
      count: 2,
      demo_count: 3,
    });
    mocks.dashboardTodoCounts.mockResolvedValue({
      unfulfilled: 2,
      oldestUnfulfilledDays: 4,
      refundReview: 1,
      deadNotifications: 1,
    });
    const html = await render(Dashboard, { path: '/admin', locale: 'en' });
    expect(html).toContain('Needs attention');
    expect(html).toContain('2 orders to fulfill (oldest waiting 4d)');
    expect(html).toContain('1 refund to review');
    expect(html).toContain('1 order email failed to send');
    expect(html).toContain('Order totals (incl. shipping &amp; tax) minus refunds');
    expect(html).toContain('Excludes 3 demo orders');
    expect(html).toContain('Avg order $59.25');
    expect(html).toContain('4% refund rate');
    expect(html).toContain('Demo checkout is still on');
  });

  it('keeps the English low-stock count for en', async () => {
    mocks.lowStockProducts.mockResolvedValue([
      { public_id: 'prod_aaaaaaaaaa', name: 'Last one', stock: 0, pool_stock: 2 },
    ]);
    const html = await render(Dashboard, { path: '/admin', locale: 'en' });
    expect(html).toContain('Low stock');
    expect(html).toContain('2 left');
  });
});
