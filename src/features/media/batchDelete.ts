/**
 * Confirmation copy for the media batch delete. The count and the first few
 * names are the point: ticking one wrong box and ticking a full page must not
 * produce identical dialogs (audit ㉑), because the delete is permanent and
 * there is no undo. Pure so the wording is unit-tested; the admin page feeds
 * it the live checkbox state.
 */
export function batchDeleteConfirm(names: readonly string[], zh: boolean): string {
  if (names.length === 0) {
    return zh
      ? '尚未勾选任何文件。先勾选下方未引用文件再批量删除。'
      : 'No files are selected yet. Tick unused files below first.';
  }
  const shown = names.slice(0, 3).join(zh ? '、' : ', ');
  const rest = names.length - Math.min(names.length, 3);
  const list = rest > 0 ? (zh ? `${shown} 等 ${names.length} 个文件` : `${shown} and ${rest} more`) : shown;
  return zh
    ? `永久删除勾选的 ${names.length} 个未引用文件（${list}）？仍被引用的会被跳过，删除无法恢复。`
    : `Permanently delete the ${names.length} selected unused file${names.length === 1 ? '' : 's'} (${list})? Anything still referenced is skipped. This cannot be undone.`;
}
