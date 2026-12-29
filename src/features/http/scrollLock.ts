/**
 * Background scroll lock for modal overlays.
 *
 * A native <dialog>.showModal() makes the page inert but does NOT stop it
 * scrolling behind the backdrop (wheel/touch over the backdrop chains to
 * the document), and the custom cart drawer has the same problem. Every
 * modal surface therefore locks both roots — iOS Safari honours the
 * document element where other browsers honour <body> (the gallery
 * lightbox established this) — and restores whatever inline overflow was
 * there before, instead of blanking a value another overlay set.
 *
 * Reference-counted: nested/stacked overlays (a confirm opened from a
 * picker) each lock once and only the last unlock restores scrolling.
 */
let depth = 0;
let previousRootOverflow = '';
let previousBodyOverflow = '';

export function lockScroll(): void {
  if (depth === 0) {
    previousRootOverflow = document.documentElement.style.overflow;
    previousBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  depth += 1;
}

export function unlockScroll(): void {
  if (depth === 0) return;
  depth -= 1;
  if (depth === 0) {
    document.documentElement.style.overflow = previousRootOverflow;
    document.body.style.overflow = previousBodyOverflow;
  }
}
