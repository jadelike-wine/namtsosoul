import { lockScroll, unlockScroll } from '../http/scrollLock';

/** Ask for confirmation using the shared admin dialog, falling back if unavailable. */
export function confirmAdmin(message: string): Promise<boolean> {
  const dialog = document.querySelector<HTMLDialogElement>('[data-admin-confirm]');
  if (!dialog || typeof dialog.showModal !== 'function') return Promise.resolve(window.confirm(message));
  if (dialog.open) return Promise.resolve(false);

  const text = dialog.querySelector<HTMLElement>('[data-confirm-message]')!;
  const accept = dialog.querySelector<HTMLButtonElement>('[data-confirm-accept]')!;
  const cancelButtons = dialog.querySelectorAll<HTMLButtonElement>('[data-confirm-cancel]');
  text.textContent = message;
  dialog.returnValue = '';
  return new Promise((resolve) => {
    const acceptAction = () => dialog.close('accept');
    const cancelAction = () => dialog.close();
    // A click on the backdrop reports as a click on the dialog element
    // itself; treat it as Cancel (never as accept) like Escape does.
    const backdropAction = (event: MouseEvent) => {
      if (event.target === dialog) dialog.close();
    };
    accept.addEventListener('click', acceptAction);
    cancelButtons.forEach((button) => button.addEventListener('click', cancelAction));
    dialog.addEventListener('click', backdropAction);
    dialog.addEventListener('close', () => {
      accept.removeEventListener('click', acceptAction);
      cancelButtons.forEach((button) => button.removeEventListener('click', cancelAction));
      dialog.removeEventListener('click', backdropAction);
      unlockScroll();
      resolve(dialog.returnValue === 'accept');
    }, { once: true });
    // showModal makes the page inert but does not stop it scrolling
    // behind the backdrop.
    lockScroll();
    dialog.showModal();
    cancelButtons[cancelButtons.length - 1]?.focus();
  });
}
