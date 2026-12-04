/** The fonts a reader can pick for the document's text. */
export const DOCUMENT_FONTS = ['serif', 'inter', 'manrope'] as const;
export type DocumentFont = (typeof DOCUMENT_FONTS)[number];

/** The themes a reader can pick. `system` follows the operating system's setting. */
export const THEME_CHOICES = ['light', 'dark', 'system'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];

export interface DisplaySettings {
  font: DocumentFont;
  theme: ThemeChoice;
}

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = { font: 'serif', theme: 'light' };

/** The key the browser keeps the settings under, the same for every review. */
export const DISPLAY_SETTINGS_KEY = 'doc-review.display';

/** The storage the settings live in. `window.localStorage` fits it. */
export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem'>;

/**
 * Read the reader's settings. A setting that's missing or that this version
 * doesn't know falls back to its default, and so does every setting when the
 * storage can't be read.
 */
export function readDisplaySettings(storage: SettingsStorage | undefined): DisplaySettings {
  let stored: unknown;
  try {
    stored = JSON.parse(storage?.getItem(DISPLAY_SETTINGS_KEY) ?? 'null');
  } catch {
    return DEFAULT_DISPLAY_SETTINGS;
  }
  if (typeof stored !== 'object' || stored === null) return DEFAULT_DISPLAY_SETTINGS;
  const { font, theme } = stored as Record<string, unknown>;
  return {
    font: DOCUMENT_FONTS.includes(font as DocumentFont)
      ? (font as DocumentFont)
      : DEFAULT_DISPLAY_SETTINGS.font,
    theme: THEME_CHOICES.includes(theme as ThemeChoice)
      ? (theme as ThemeChoice)
      : DEFAULT_DISPLAY_SETTINGS.theme,
  };
}

/**
 * Save the reader's settings. A browser that refuses to store them, such as
 * one in a private window with storage full, keeps them for this page only.
 */
export function saveDisplaySettings(
  storage: SettingsStorage | undefined,
  settings: DisplaySettings,
): void {
  try {
    storage?.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // The settings still apply until the page closes.
  }
}

/** The theme the page shows for a choice, given whether the system prefers dark. */
export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): 'light' | 'dark' {
  if (choice === 'system') return systemPrefersDark ? 'dark' : 'light';
  return choice;
}
