/**
 * Keyboard isolation & airport code sanitization helpers for the Windy.com plugin.
 *
 * Windy.com binds global single-letter hotkeys (`f` for favorites/fullscreen, `m`, `r`, `w`,
 * `Space`, arrows, digits) on `document`/`window`. Without stopping propagation on editable
 * controls inside the plugin pane, typing airports like `KFTW` triggers Windy's `f` hotkey.
 */

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

/**
 * Stop key events originating in editable plugin fields from bubbling to Windy.com's
 * global hotkey handlers (`F`, `M`, `R`, `W`, `Space`, arrows, etc.).
 * Returns `true` when propagation was stopped.
 */
export function guardPluginInputKeyEvent(
  e: Pick<KeyboardEvent, 'target' | 'key' | 'stopPropagation'>,
): boolean {
  if (!isEditableTarget(e.target)) return false;
  e.stopPropagation();
  if (e.key === 'Escape') {
    const blurFn = (e.target as { blur?: () => void } | null)?.blur;
    if (typeof blurFn === 'function') blurFn.call(e.target);
  }
  return true;
}

/**
 * Sanitize typed or pasted airport identifiers (e.g. `" kftw "` or `"KFTW - Fort Worth"` -> `"KFTW"`).
 */
export function sanitizeAirportCodeInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const firstToken = trimmed.split(/[\s,/-]+/)[0] ?? '';
  return firstToken.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 5);
}
