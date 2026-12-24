interface SessionOptions {
  onApprove(data: { orderId: string }): Promise<void>;
  onCancel(): Promise<void>;
  onError(): void;
  onComplete(): void;
}

interface PaymentSession {
  start(options: { presentationMode: 'auto' }, order: Promise<{ orderId: string }>): Promise<unknown>;
}

interface PayPalSdk {
  createInstance(options: { clientId: string; components: string[]; pageType: string }): Promise<{
    findEligibleMethods(options: { currencyCode: string }): Promise<{ isEligible(method: string): boolean }>;
    createPayPalOneTimePaymentSession(options: SessionOptions): PaymentSession;
    createPayPalGuestOneTimePaymentSession(options: SessionOptions): PaymentSession;
  }>;
}

interface PaymentResult {
  status: string;
  orderId?: string;
  confirmation?: string;
  error?: string;
}

const form = document.querySelector<HTMLFormElement>('#paypal-checkout');
if (form) setupCheckout(form);

function setupCheckout(form: HTMLFormElement) {
  const shipping = form.querySelector('[name="shipping"]') as unknown as HTMLSelectElement | null;
  const country = form.querySelector('[name="country"]') as unknown as HTMLSelectElement | null;
  const totals = document.querySelector<HTMLElement>('#checkout-totals')!;
  const shippingCost = document.querySelector<HTMLElement>('#checkout-shipping-cost')!;
  const subtotal = document.querySelector<HTMLElement>('#checkout-subtotal')!;
  const total = document.querySelector<HTMLElement>('#checkout-total')!;
  const estimate = document.querySelector<HTMLElement>('#shipping-estimate');
  const quoteStatus = document.querySelector<HTMLElement>('#shipping-update');
  const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const format = (cents: number) => money.format(cents / 100);
  let quoteRequest: AbortController | undefined;

  function updateTotal() {
    const selected = shipping?.selectedOptions[0];
    const amount = shipping ? selected?.dataset.cost : '0';
    const cents = Number(totals.dataset.subtotal);
    subtotal.textContent = format(cents);
    shippingCost.textContent = amount === undefined ? 'Unavailable' : format(Number(amount));
    total.textContent = amount === undefined ? '—' : format(cents + Number(amount));
    if (estimate) estimate.hidden = !/standard|^free shipping$/i.test(selected?.value ?? '');
  }

  const addressRules = () => {
    for (const [name, label, requiredCountries] of [
      ['state', 'State / Province', form.dataset.regionRequired],
      ['postal', 'ZIP / Postal code', form.dataset.postalRequired],
    ]) {
      const input = form.querySelector<HTMLInputElement>(`[name="${name}"]`);
      const caption = form.querySelector<HTMLElement>(`[data-field-label="${name}"]`);
      if (input && caption) {
        input.required = requiredCountries?.split(',').includes(country?.value ?? '') ?? false;
        caption.textContent = label + (input.required ? '' : ' (optional)');
      }
    }
  };

  country?.addEventListener('change', async () => {
    if (!shipping || !quoteStatus) return;
    addressRules();
    quoteRequest?.abort();
    const controller = new AbortController();
    quoteRequest = controller;
    shipping.disabled = true;
    shipping.replaceChildren(new Option('Checking delivery options…', ''));
    quoteStatus.textContent = '';
    updateTotal();
    const body = new FormData();
    body.set('country', country.value);
    try {
      const response = await fetch('/api/paypal/quote', { method: 'POST', body, signal: controller.signal });
      if (!response.ok) throw new Error('Shipping quote unavailable');
      const quote = await response.json() as { options: { label: string; amountCents: number }[]; subtotal: number };
      if (controller.signal.aborted) return;
      totals.dataset.subtotal = String(quote.subtotal);
      shipping.replaceChildren(...quote.options.map(({ label, amountCents }) => {
        const option = new Option(`${label} · ${format(amountCents)}`, label);
        option.dataset.cost = String(amountCents);
        return option;
      }));
      shipping.disabled = !quote.options.length;
      if (shipping.disabled) shipping.add(new Option('No delivery method available', ''));
    } catch {
      if (controller.signal.aborted) return;
      shipping.replaceChildren(new Option('Unavailable', ''));
      quoteStatus.textContent = 'Shipping could not be updated. Select your country again or reload checkout.';
    }
    updateTotal();
  });
  shipping?.addEventListener('change', updateTotal);

  form.addEventListener('submit', (event) => event.preventDefault());
  const { sdk: sdkUrl, clientId } = form.dataset;
  if (!sdkUrl || !clientId) return;

  const message = document.querySelector<HTMLElement>('#paypal-message')!;
  const buttons = document.querySelector<HTMLElement>('#paypal-buttons')!;
  const wallet = document.querySelector<HTMLElement>('#paypal-wallet')!;
  const card = document.querySelector<HTMLElement>('#paypal-card')!;
  const recover = document.querySelector<HTMLButtonElement>('#paypal-recover')!;
  const cancel = document.querySelector<HTMLButtonElement>('#paypal-cancel')!;
  let busy = false;
  let needsCheck = !!form.dataset.existing && form.dataset.existing !== 'pending';
  let orderId: string | undefined;
  const unknown = 'We could not confirm the payment. Check its status before trying again.';
  const incomplete = 'Your payment was not completed. Your cart and checkout details are still here.';

  const setBusy = (value: boolean) => {
    busy = value;
    buttons.setAttribute('aria-busy', String(value));
    buttons.inert = value || needsCheck;
    recover.disabled = value;
    cancel.disabled = value;
  };

  const show = (text: string) => { message.textContent = text; };

  async function send(action: string, body = new FormData()): Promise<PaymentResult> {
    const response = await fetch(`/api/paypal/${action}`, {
      method: 'POST', body, signal: AbortSignal.timeout(45_000),
    });
    const result = await response.json() as PaymentResult;
    if (!response.ok) throw new Error(result.error ?? unknown);
    return result;
  }

  function updatePayment(result: PaymentResult) {
    if (result.confirmation) {
      needsCheck = true;
      window.location.assign(result.confirmation);
      return;
    }
    orderId = result.orderId ?? undefined;
    needsCheck = result.status === 'processing';
    recover.hidden = result.status !== 'pending' && !needsCheck;
    cancel.hidden = result.status !== 'pending';
    show(needsCheck
      ? 'PayPal is processing the payment. Check its status before starting another payment.'
      : result.status === 'pending'
        ? 'Payment has not been completed. Continue with PayPal or cancel the pending payment.'
        : result.status === 'failed'
          ? 'PayPal did not complete this payment. Your cart and delivery details are saved. You can try again.'
          : incomplete);
  }

  async function checkPayment(id?: string) {
    show('Checking your payment with PayPal…');
    const body = new FormData();
    if (id) body.set('orderId', id);
    try {
      updatePayment(await send('capture-order', body));
    } catch (error) {
      needsCheck = true;
      recover.hidden = false;
      show(error instanceof Error ? error.message : unknown);
    }
  }

  async function cancelPayment() {
    const body = new FormData();
    if (orderId) body.set('orderId', orderId);
    try {
      updatePayment(await send('cancel-order', body));
    } catch {
      recover.hidden = false;
      show(unknown);
    }
  }

  recover.addEventListener('click', async () => {
    setBusy(true);
    await checkPayment(orderId);
    setBusy(false);
  });
  cancel.addEventListener('click', async () => {
    setBusy(true);
    await cancelPayment();
    setBusy(false);
  });

  const callbacks: SessionOptions = {
    onApprove: ({ orderId: id }) => checkPayment(id),
    onCancel: async () => { await cancelPayment(); setBusy(false); },
    onError: () => {
      if (orderId) {
        needsCheck = true;
        recover.hidden = false;
        show(unknown);
      }
      setBusy(false);
    },
    onComplete: () => setBusy(false),
  };

  function bindButton(element: Element, session: PaymentSession) {
    element.addEventListener('click', async () => {
      if (busy || needsCheck || !form.reportValidity()) return;
      if (shipping && (shipping.disabled || !shipping.value)) {
        show('Choose an available delivery method before paying.');
        message.focus();
        return;
      }
      setBusy(true);
      show('Opening PayPal checkout…');
      const order = send('create-order', new FormData(form)).then((result) => {
        if (result.confirmation || result.status === 'processing') {
          updatePayment(result);
          throw new Error('This checkout already has a payment.');
        }
        if (!result.orderId) throw new Error('PayPal checkout is temporarily unavailable.');
        orderId = result.orderId;
        recover.hidden = false;
        cancel.hidden = false;
        return { orderId };
      });
      try {
        await session.start({ presentationMode: 'auto' }, order);
      } catch (error) {
        recover.hidden = false;
        cancel.hidden = false;
        show(error instanceof Error ? error.message : unknown);
        setBusy(false);
      }
    });
  }

  const script = document.createElement('script');
  script.src = sdkUrl;
  script.onerror = () => show('PayPal could not load. Please reload checkout to try again.');
  script.onload = async () => {
    try {
      const paypal = (window as Window & { paypal?: PayPalSdk }).paypal;
      if (!paypal) throw new Error('SDK did not load');
      const sdk = await paypal.createInstance({
        clientId, components: ['paypal-payments', 'paypal-guest-payments'], pageType: 'checkout',
      });
      const eligible = await sdk.findEligibleMethods({ currencyCode: 'USD' });
      const walletAvailable = eligible.isEligible('paypal');
      const cardAvailable = eligible.isEligible('card');
      if (walletAvailable) {
        bindButton(wallet, sdk.createPayPalOneTimePaymentSession(callbacks));
        wallet.hidden = false;
      }
      if (cardAvailable) {
        bindButton(card.querySelector('paypal-basic-card-button')!, sdk.createPayPalGuestOneTimePaymentSession(callbacks));
        card.hidden = false;
      }
      setBusy(false);
      if (!walletAvailable && !cardAvailable) show('PayPal is unavailable for this checkout.');
      else if (!form.dataset.existing) show('');
    } catch {
      show('PayPal could not load. Please reload checkout to try again.');
    }
  };
  document.head.appendChild(script);
}
