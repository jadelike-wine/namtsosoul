/**
 * Wrap a gallery position into `0..total-1`, so previous/next at either end
 * loops instead of dead-ending. Pure and shared by the lightbox script and its
 * unit tests.
 */
export function wrapImageIndex(index: number, delta: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 0;
  const base = Number.isFinite(index) ? Math.trunc(index) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return (((base + step) % total) + total) % total;
}

const initialized = new WeakSet<HTMLDialogElement>();

/** Bind zoom controls on the initial gallery and on server-rendered replacements. */
export function connectGalleryLightboxes(scope: ParentNode = document): void {
  for (const dialog of scope.querySelectorAll('[data-gallery-lightbox]')) {
    if (!(dialog instanceof HTMLDialogElement) || typeof dialog.showModal !== 'function') continue;
    const root = dialog.closest('[data-gallery-root]');
    if (!(root instanceof HTMLElement) || initialized.has(dialog)) continue;

    const triggers = Array.from(root.querySelectorAll('[data-gallery-zoom]'));
    const slides = Array.from(dialog.querySelectorAll<HTMLElement>('[data-gallery-lightbox-slide]'));
    if (triggers.length === 0 || slides.length === 0) continue;
    initialized.add(dialog);

    const count = dialog.querySelector('[data-gallery-lightbox-count]');
    const announcer = dialog.querySelector('[data-gallery-lightbox-announcer]');
    const positionTemplate =
      dialog.dataset.galleryPositionTemplate || 'Image {current} of {total}';
    const closeButton = dialog.querySelector('[data-gallery-lightbox-close]');
    const previousButton = dialog.querySelector('[data-gallery-lightbox-prev]');
    const nextButton = dialog.querySelector('[data-gallery-lightbox-next]');
    const stage = dialog.querySelector('[data-gallery-lightbox-stage]');
    let current = 0;
    let activeTrigger: HTMLButtonElement | null = null;
    let previousRootOverflow = '';
    let previousBodyOverflow = '';

    // Slides are all in the markup; only one is ever unhidden, so moving
    // between photos never fetches or rewrites a URL.
    const show = (index: number) => {
      current = wrapImageIndex(index, 0, slides.length);
      for (const [i, slide] of slides.entries()) slide.hidden = i !== current;
      if (count) count.textContent = `${current + 1} / ${slides.length}`;
      // The visible counter is aria-hidden; this localized sentence is what
      // screen readers announce when the position changes.
      if (announcer) {
        announcer.textContent = positionTemplate
          .replace('{current}', String(current + 1))
          .replace('{total}', String(slides.length));
      }
    };
    const open = (index: number, trigger: HTMLButtonElement) => {
      if (dialog.open) return;
      activeTrigger = trigger;
      show(index);
      // Lock both roots: the cart drawer already locks <body>, while iOS
      // Safari also honours the document element for a modal overlay.
      previousRootOverflow = document.documentElement.style.overflow;
      previousBodyOverflow = document.body.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      dialog.showModal();
    };
    const close = () => {
      if (dialog.open) dialog.close();
    };

    // The zoom buttons exist for script only: revealing them here keeps the
    // no-JS product page exactly as it was, with no dead control.
    for (const trigger of triggers) {
      if (!(trigger instanceof HTMLButtonElement)) continue;
      trigger.hidden = false;
      trigger.addEventListener('click', () =>
        open(Number(trigger.dataset.galleryIndex) || 0, trigger),
      );
    }
    closeButton?.addEventListener('click', close);
    previousButton?.addEventListener('click', () => show(current - 1));
    nextButton?.addEventListener('click', () => show(current + 1));
    // Clicking the dark area around the photo closes, matching the backdrop
    // convention; a click on the image itself does not.
    stage?.addEventListener('click', (event) => {
      if (event.target === stage) close();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        show(current - 1);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        show(current + 1);
      }
    });
    dialog.addEventListener('close', () => {
      document.documentElement.style.overflow = previousRootOverflow;
      document.body.style.overflow = previousBodyOverflow;
      if (activeTrigger instanceof HTMLElement) activeTrigger.focus();
      activeTrigger = null;
    });
  }
}
