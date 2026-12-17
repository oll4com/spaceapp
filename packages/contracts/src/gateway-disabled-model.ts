/** A bare model ID also covers provider prefixes and dated releases, never other variants. */
export function gatewayModelDisabled(id: unknown, disabled: readonly string[] = []): boolean {
  if (typeof id !== 'string' || !disabled.length) return false;
  const qualified = id.trim().toLowerCase();
  const undated = qualified.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  return disabled.some(value => {
    const name = value.toLowerCase();
    return [qualified, undated].some(model => model === name || model.endsWith(`/${name}`) || model.endsWith(`:${name}`));
  });
}
