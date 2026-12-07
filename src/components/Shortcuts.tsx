import { useSettings } from "../lib/settings";
import type { StringKey } from "../lib/i18n";

/** The single source of truth for key bindings, in the same order and wording as Cooking's and Calendar's lists. */
const SHORTCUTS: [keys: string[], label: StringKey][] = [
  [["N"], "scAdd"],
  [["I"], "scImport"],
  [["Ctrl", "B"], "scSidebar"],
  [["Ctrl", ","], "settings"],
  [["Esc"], "scClose"],
];

export function ShortcutList() {
  const { t } = useSettings();
  return (
    <div className="shortcut-list">
      {SHORTCUTS.map(([keys, label]) => (
        <div key={label} className="shortcut">
          <span>{t(label)}</span>
          <span className="keys">
            {keys.map((k) => (
              <kbd key={k}>{k}</kbd>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}
