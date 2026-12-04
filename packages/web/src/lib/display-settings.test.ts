import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DISPLAY_SETTINGS,
  DISPLAY_SETTINGS_KEY,
  readDisplaySettings,
  resolveTheme,
  saveDisplaySettings,
  type SettingsStorage,
} from './display-settings';

function memoryStorage(initial?: string): SettingsStorage & { saved: Map<string, string> } {
  const saved = new Map<string, string>();
  if (initial !== undefined) saved.set(DISPLAY_SETTINGS_KEY, initial);
  return {
    saved,
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => void saved.set(key, value),
  };
}

describe('readDisplaySettings', () => {
  it('defaults to the serif font and the light theme when nothing is stored', () => {
    expect(readDisplaySettings(memoryStorage())).toEqual({ font: 'serif', theme: 'light' });
  });

  it('reads settings that saveDisplaySettings stored', () => {
    const storage = memoryStorage();
    saveDisplaySettings(storage, { font: 'manrope', theme: 'dark' });
    expect(readDisplaySettings(storage)).toEqual({ font: 'manrope', theme: 'dark' });
  });

  it('falls back to the default font when the stored font is not one it knows', () => {
    const storage = memoryStorage(JSON.stringify({ font: 'comic-sans', theme: 'system' }));
    expect(readDisplaySettings(storage)).toEqual({ font: 'serif', theme: 'system' });
  });

  it('falls back to the default theme when the stored theme is not one it knows', () => {
    const storage = memoryStorage(JSON.stringify({ font: 'inter', theme: 'sepia' }));
    expect(readDisplaySettings(storage)).toEqual({ font: 'inter', theme: 'light' });
  });

  it('falls back to the defaults when the stored text is not JSON', () => {
    expect(readDisplaySettings(memoryStorage('{not json'))).toEqual(DEFAULT_DISPLAY_SETTINGS);
  });

  it('falls back to the defaults when the browser gives no storage', () => {
    expect(readDisplaySettings(undefined)).toEqual(DEFAULT_DISPLAY_SETTINGS);
  });
});

describe('saveDisplaySettings', () => {
  it('keeps working when the browser refuses to store the settings', () => {
    const refusing: SettingsStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => saveDisplaySettings(refusing, { font: 'inter', theme: 'dark' })).not.toThrow();
  });
});

describe('resolveTheme', () => {
  it('follows the system when the reader picks Match system', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('ignores the system when the reader picks a theme', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});
