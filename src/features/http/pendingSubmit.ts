/**
 * Pending state + double-submit guard for native (full-navigation) forms,
 * installed once by both layouts so every server-rendered form gets it
 * without per-page wiring: cart-page updates, search, account, checkout
 * payment buttons, and the ~74 Admin save forms (a double-clicked
 * "create product" must not create two).
 *
 * Fetch-intercepted forms are left alone: their handlers preventDefault()
 * during dispatch, and the deferred check below sees that and stands down
 * (they own their in-flight state — cart drawer, add-on bar, settings
 * inline save, Admin confirm dialog). The flag is still set synchronously
 * so a second submit in the same tick is refused, then cleared for
 * intercepted forms so they can submit again once their fetch settles.
 *
 * Disabling is deferred a tick (same reason as checkout.astro): disabling
 * the submitter during dispatch can drop its name/value from the posted
 * entry list. aria-busy is the visual hook — base.css dims busy buttons —
 * and the marker attribute lets a bfcache restore undo exactly what this
 * guard applied. Forms whose response is not a navigation (download,
 * new tab) opt out with data-no-pending; target=_blank is skipped
 * automatically.
 */
export function installPendingSubmitGuard(): void {
  document.addEventListener('submit', (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.hasAttribute('data-no-pending')) return;
    if (form.target && form.target !== '_self') return;
    if (form.dataset.pendingSubmit) {
      event.preventDefault();
      return;
    }
    form.dataset.pendingSubmit = '1';
    const submitter = event.submitter instanceof HTMLElement ? event.submitter : null;
    setTimeout(() => {
      if (event.defaultPrevented) {
        delete form.dataset.pendingSubmit;
        return;
      }
      const buttons = submitter
        ? [submitter]
        : [...form.querySelectorAll<HTMLElement>('button[type="submit"], input[type="submit"]')];
      for (const button of buttons) {
        if (button instanceof HTMLButtonElement || button instanceof HTMLInputElement) {
          button.disabled = true;
          button.setAttribute('aria-busy', 'true');
          button.dataset.pendingApplied = '1';
        }
      }
    }, 0);
  });

  // Back/forward-cache restore resurrects the page as it was mid-submit;
  // without this the shopper returns to a permanently dimmed, disabled
  // button. Only undo what the guard itself applied.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    for (const form of document.querySelectorAll<HTMLFormElement>('form[data-pending-submit]')) {
      delete form.dataset.pendingSubmit;
    }
    for (const button of document.querySelectorAll<HTMLElement>('[data-pending-applied]')) {
      if (button instanceof HTMLButtonElement || button instanceof HTMLInputElement) {
        button.disabled = false;
      }
      button.removeAttribute('aria-busy');
      delete button.dataset.pendingApplied;
    }
  });
}
