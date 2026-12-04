import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DISPLAY_SETTINGS_KEY } from '../lib/display-settings';
import { useDisplaySettings } from './useDisplaySettings';

/** A stand-in for the system's dark-colours setting that a test can flip. */
function fakeSystemSetting() {
  let listener: (() => void) | undefined;
  const query = {
    matches: false,
    addEventListener: (_type: string, next: () => void) => {
      listener = next;
    },
    removeEventListener: () => {
      listener = undefined;
    },
  };
  vi.stubGlobal('matchMedia', () => query);
  return {
    change(matches: boolean) {
      query.matches = matches;
      listener?.();
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useDisplaySettings', () => {
  it('follows a change in the system setting while the theme is Match system', () => {
    window.localStorage.setItem(
      DISPLAY_SETTINGS_KEY,
      JSON.stringify({ font: 'serif', theme: 'system' }),
    );
    const system = fakeSystemSetting();
    const { result } = renderHook(() => useDisplaySettings());
    expect(result.current.theme).toBe('light');

    act(() => system.change(true));
    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => system.change(false));
    expect(result.current.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
