// What every part of the signed-in app can reach: the user, the list, navigation, dialogs.

import { createContext, useContext } from "react";
import type { Item, ListState, Me, ServerInfo, ShoppingList } from "./api";
import type { SyncStatus } from "./store";

export type SettingsPage = "profile" | "preferences" | "aisles" | "security" | "shortcuts" | "users" | "about";

/** What the import dialog opens with: lines from Cooking (or pasted), and the recipe they're for. */
export interface ImportRequest {
  lines: string[];
  title?: string;
  url?: string;
  servings?: number;
}

export interface AppContextValue {
  me: Me;
  setMe: (me: Me) => void;
  server: ServerInfo | undefined;
  /** The current list's items (null until the lists have been downloaded once). */
  list: ListState | null;
  /** Every list the user shares, and their items. */
  state: ListState | null;
  lists: ShoppingList[];
  /** The list shown. */
  currentList: ShoppingList | null;
  setCurrentList: (id: string) => void;
  /** Opens a list's settings (name, who shares it), or a new list's with null. */
  editList: (list: ShoppingList | null) => void;
  sync: SyncStatus;
  query: Record<string, string>;
  setQuery: (patch: Record<string, string | undefined>, replace?: boolean) => void;
  openSettings: (page?: SettingsPage) => void;
  signOut: () => void;
  sidebarVisible: boolean;
  toggleSidebar: () => void;
  openImport: (request?: ImportRequest) => void;
  editItem: (item: Item) => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(AppContext);
  if (!v) throw new Error("useApp outside the app");
  return v;
}
