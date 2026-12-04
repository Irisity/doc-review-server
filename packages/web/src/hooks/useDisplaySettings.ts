import { useEffect, useState } from 'react';
import {
  readDisplaySettings,
  resolveTheme,
  saveDisplaySettings,
  type DisplaySettings,
} from '../lib/display-settings';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** The browser's settings storage, or undefined when the browser refuses access to it. */
function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Whether the operating system asks for dark colours. */
function systemPrefersDark(): boolean {
  return window.matchMedia?.(DARK_QUERY).matches ?? false;
}

/**
 * The reader's display settings and the theme they resolve to. Changing a
 * setting saves it in the browser. The page's root element gets the `dark`
 * class for the dark theme and `data-font` for the document's font.
 */
export function useDisplaySettings() {
  const [settings, setStoredSettings] = useState(() => readDisplaySettings(browserStorage()));
  const [prefersDark, setPrefersDark] = useState(systemPrefersDark);

  useEffect(() => {
    const query = window.matchMedia?.(DARK_QUERY);
    if (!query) return;
    const onChange = () => setPrefersDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const theme = resolveTheme(settings.theme, prefersDark);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.dataset.font = settings.font;
  }, [theme, settings.font]);

  function setSettings(next: DisplaySettings) {
    setStoredSettings(next);
    saveDisplaySettings(browserStorage(), next);
  }

  return { settings, setSettings, theme };
}
