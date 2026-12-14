// Device preferences, kept in localStorage: the shared ones (theme, language, layout) from
// @paulbayfield/ui, plus Basket's own (in the shop: the screen on, what the list shows).

import { createSettings, type BaseSettings } from "@paulbayfield/ui";
import { strings, type StringKey } from "./i18n";

export type { Theme } from "@paulbayfield/ui";

export interface Settings extends BaseSettings {
  /** Keep the screen on while the list is open (Wake Lock): no unlocking between two aisles. */
  keepAwake: boolean;
  /** Ticked items: in a "In the basket" group at the bottom, or hidden. */
  showChecked: boolean;
  /** Show who added each item and for which recipe. */
  showDetails: boolean;
}

const store = createSettings<Settings, StringKey>({
  app: "basket",
  defaults: { keepAwake: true, showChecked: true, showDetails: true },
  strings,
});

export const SettingsProvider = store.SettingsProvider;
export const useSettings = store.useSettings;
