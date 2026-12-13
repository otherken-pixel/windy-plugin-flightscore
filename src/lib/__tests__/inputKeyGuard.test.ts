import { describe, expect, it, vi } from 'vitest';
import {
  guardPluginInputKeyEvent,
  isEditableTarget,
  sanitizeAirportCodeInput,
} from '../inputKeyGuard';

describe('inputKeyGuard (Windy global hotkey isolation)', () => {
  it('stops propagation for F, f, Space, and arrow keys inside plugin inputs (e.g. typing KFTW)', () => {
    for (const key of ['f', 'F', ' ', 'ArrowRight', 'm', 'r', 'w']) {
      const stopPropagation = vi.fn();
      const target = { tagName: 'INPUT' } as unknown as EventTarget;
      const isolated = guardPluginInputKeyEvent({ target, key, stopPropagation });
      expect(isolated).toBe(true);
      expect(stopPropagation).toHaveBeenCalledTimes(1);
    }
  });

  it('stops propagation and blurs input on Escape', () => {
    const stopPropagation = vi.fn();
    const blur = vi.fn();
    const target = { tagName: 'INPUT', blur } as unknown as EventTarget;
    expect(guardPluginInputKeyEvent({ target, key: 'Escape', stopPropagation })).toBe(true);
    expect(stopPropagation).toHaveBeenCalledTimes(1);
    expect(blur).toHaveBeenCalledTimes(1);
  });

  it('does not block Windy hotkeys when focus is on a non-editable element (e.g. map or button)', () => {
    const stopPropagation = vi.fn();
    const target = { tagName: 'BUTTON' } as unknown as EventTarget;
    expect(isEditableTarget(target)).toBe(false);
    expect(guardPluginInputKeyEvent({ target, key: 'f', stopPropagation })).toBe(false);
    expect(stopPropagation).not.toHaveBeenCalled();
  });

  it('sanitizes pasted or lowercase airport codes cleanly', () => {
    expect(sanitizeAirportCodeInput(' kftw ')).toBe('KFTW');
    expect(sanitizeAirportCodeInput('KFTW - Fort Worth')).toBe('KFTW');
    expect(sanitizeAirportCodeInput('ftw')).toBe('FTW');
    expect(sanitizeAirportCodeInput('  ')).toBe('');
  });
});
