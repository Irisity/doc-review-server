import { usePopover } from '../hooks/usePopover';
import type { DisplaySettings, DocumentFont, ThemeChoice } from '../lib/display-settings';

const FONTS: { value: DocumentFont; name: string; caption: string; family: string }[] = [
  {
    value: 'serif',
    name: 'Source Serif 4',
    caption: 'Serif',
    family: "'Source Serif 4 Variable', Georgia, serif",
  },
  { value: 'inter', name: 'Inter', caption: 'Sans', family: "'Inter Variable', sans-serif" },
  {
    value: 'manrope',
    name: 'Manrope',
    caption: "Sans, as in Codeman's file viewer",
    family: "'Manrope Variable', sans-serif",
  },
];

const THEMES: { value: ThemeChoice; name: string }[] = [
  { value: 'light', name: 'Light' },
  { value: 'dark', name: 'Dark' },
  { value: 'system', name: 'Match system' },
];

interface Props {
  settings: DisplaySettings;
  onChange: (settings: DisplaySettings) => void;
}

/** The Display button and its menu, which set the document's font and the page's theme. */
export function DisplayMenu({ settings, onChange }: Props) {
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-1.5 px-2.5 py-[7px] rounded-md border font-medium ${
          open ? 'border-accent-line bg-accent-soft' : 'border-line-input bg-surface'
        }`}
      >
        <span
          aria-hidden="true"
          style={{ fontFamily: FONTS[0].family }}
          className="text-[15px] font-semibold leading-none"
        >
          Aa
        </span>
        Display
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Display settings"
          className="absolute right-0 top-[calc(100%+8px)] z-20 w-80 p-4 rounded-[10px] border border-line bg-surface shadow-[var(--pop-shadow)]"
        >
          <fieldset>
            <legend className="mb-2 text-xs font-semibold text-muted">Document font</legend>
            <div className="flex flex-col gap-1.5">
              {FONTS.map((font) => {
                const checked = settings.font === font.value;
                return (
                  <label
                    key={font.value}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg border cursor-pointer ${
                      checked ? 'border-accent-line bg-accent-soft' : 'border-line'
                    }`}
                  >
                    <input
                      type="radio"
                      name="document-font"
                      value={font.value}
                      checked={checked}
                      onChange={() => onChange({ ...settings, font: font.value })}
                      className="accent-[var(--link)]"
                    />
                    <span className="flex flex-col">
                      <span style={{ fontFamily: font.family }} className="text-base leading-snug">
                        {font.name}
                      </span>
                      <span className="text-xs text-muted">{font.caption}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <fieldset className="mt-4">
            <legend className="mb-2 text-xs font-semibold text-muted">Theme</legend>
            <div className="flex rounded-md border border-line-input overflow-hidden">
              {THEMES.map((theme, index) => {
                const checked = settings.theme === theme.value;
                return (
                  <label
                    key={theme.value}
                    className={`flex-1 py-[7px] text-center cursor-pointer has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-link ${
                      index > 0 ? 'border-l border-line-input' : ''
                    } ${checked ? 'bg-seg-on-bg text-seg-on-ink font-semibold' : 'bg-surface'}`}
                  >
                    <input
                      type="radio"
                      name="theme"
                      value={theme.value}
                      checked={checked}
                      onChange={() => onChange({ ...settings, theme: theme.value })}
                      className="sr-only"
                    />
                    {theme.name}
                  </label>
                );
              })}
            </div>
          </fieldset>
          <p className="mt-3.5 text-xs leading-normal text-muted">
            This browser keeps your choices for every review.
          </p>
        </div>
      )}
    </div>
  );
}
