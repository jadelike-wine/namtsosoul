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
    accept.addEventListener('click', acceptAction);
    cancelButtons.forEach((button) => button.addEventListener('click', cancelAction));
    dialog.addEventListener('close', () => {
      accept.removeEventListener('click', acceptAction);
      cancelButtons.forEach((button) => button.removeEventListener('click', cancelAction));
      resolve(dialog.returnValue === 'accept');
    }, { once: true });
    dialog.showModal();
    cancelButtons[cancelButtons.length - 1]?.focus();
  });
}
