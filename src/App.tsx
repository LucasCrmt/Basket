import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, type Item, type Me, type ServerInfo, type ShoppingList } from "./lib/api";
import { AppContext, type AppContextValue, type ImportRequest, type SettingsPage } from "./lib/app";
import { MOBILE_QUERY, invalidate, useApi, useMediaQuery } from "./lib/hooks";
import { useRouter } from "./lib/router";
import { SettingsProvider, useSettings } from "./lib/settings";
import { resetStore, setMe as setStoreMe, startSync, useList } from "./lib/store";
import { takeIncomingImport } from "./lib/incoming";
import { scoped } from "./lib/list";
import { ToastProvider } from "./components/common";
import { Sidebar } from "./components/Sidebar";
import { SignIn } from "./components/SignIn";
import { ListPage } from "./components/ListPage";
import { ItemDialog } from "./components/ItemDialog";
import { ImportDialog } from "./components/ImportDialog";
import { ListDialog } from "./components/ListDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { usePrefsSync } from "./lib/prefs";

// Read before anything else: signing in goes through the identity provider and back, which would lose it.
const incoming = takeIncomingImport();

const ME_KEY = "basket.me";

// A new import (Cooking handing over another recipe) restarts the import dialog.
const importKeys = new WeakMap<object, number>();
let lastImportKey = 0;
function importKey(request: object): number {
  if (!importKeys.has(request)) importKeys.set(request, ++lastImportKey);
  return importKeys.get(request)!;
}
/** The list last shown on this device. */
const CURRENT_KEY = "basket.currentList";

export default function App() {
  return (
    <SettingsProvider>
      <ToastProvider>
        <SignedInRoot />
      </ToastProvider>
    </SettingsProvider>
  );
}

function cachedMe(): Me | null {
  try {
    return JSON.parse(localStorage.getItem(ME_KEY) ?? "null") as Me | null;
  } catch {
    return null;
  }
}

function SignedInRoot() {
  const [me, setMeState] = useState<Me | null | undefined>(undefined);
  // Set by the server when single sign-on fails (it redirects back with ?signin_error=…).
  const [signinError] = useState(() => new URLSearchParams(location.search).get("signin_error"));

  const setMe = useCallback((m: Me | null) => {
    setMeState(m);
    setStoreMe(m);
    try {
      if (m) localStorage.setItem(ME_KEY, JSON.stringify(m));
      else localStorage.removeItem(ME_KEY);
    } catch {
      // Only offline starts need it.
    }
  }, []);

  const loadMe = useCallback(() => {
    api<Me>("/auth/me").then(setMe, (e) => {
      // No network (in the shop): open with the account and list kept on this device.
      if (!(e instanceof ApiError)) return setMe(cachedMe());
      setMe(null);
    });
  }, [setMe]);

  useEffect(loadMe, [loadMe]);

  useEffect(() => {
    if (signinError) history.replaceState(null, "", "/");
  }, [signinError]);

  // Any API call answering 401 means the session ended (expired, signed out elsewhere).
  useEffect(() => {
    const onSignedOut = () => setMe(null);
    window.addEventListener("basket:signed-out", onSignedOut);
    return () => window.removeEventListener("basket:signed-out", onSignedOut);
  }, [setMe]);

  if (me === undefined) return <div className="splash" />;
  if (me === null) return <SignIn error={signinError} onSignedIn={loadMe} />;
  return (
    <Shell
      me={me}
      setMe={setMe}
      onSignedOut={() => {
        resetStore();
        setMe(null);
      }}
    />
  );
}

function Shell({ me, setMe, onSignedOut }: { me: Me; setMe: (me: Me) => void; onSignedOut: () => void }) {
  const { settings, update } = useSettings();
  // Shared with the other bayfield.dev apps (prefs.bayfield.dev).
  usePrefsSync({ theme: settings.theme, customThemes: settings.customThemes, customTheme: settings.customTheme, language: settings.language }, update);
  const router = useRouter();
  const mobile = useMediaQuery(MOBILE_QUERY);
  const [drawer, setDrawer] = useState(false);
  const { list: state, status } = useList();
  const lists = useMemo(() => state?.lists ?? [], [state]);
  const [currentId, setCurrentId] = useState(() => localStorage.getItem(CURRENT_KEY));
  // The one chosen, else the first (the chosen one was deleted, or this device never chose).
  const currentList = lists.find((l) => l.id === currentId) ?? lists[0] ?? null;
  const list = useMemo(() => (state ? scoped(state, currentList?.id ?? null) : null), [state, currentList?.id]);
  const setCurrentList = useCallback((id: string) => {
    setCurrentId(id);
    try {
      localStorage.setItem(CURRENT_KEY, id);
    } catch {
      // Then it's only for this visit.
    }
  }, []);
  // undefined: closed; null: a new list.
  const [listDialog, setListDialog] = useState<ShoppingList | null | undefined>(undefined);
  // The installed app's "Paste a list" shortcut opens /?paste=1.
  const [importing, setImporting] = useState<ImportRequest | null>(() => incoming ?? (router.query.paste ? { lines: [] } : null));
  useEffect(() => {
    if (router.query.paste) router.setQuery({ paste: undefined }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Opening Basket again from Cooking in a tab where it is already open only changes the fragment: no reload.
  useEffect(() => {
    const onHash = () => {
      const request = takeIncomingImport();
      if (request) setImporting(request);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [editing, setEditing] = useState<Item | null>(null);
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null);
  const server = useApi<ServerInfo>("/app/server").data;

  useEffect(startSync, []);
  useWakeLock(settings.keepAwake);

  // Close the drawer when the filter changes on phones.
  useEffect(() => setDrawer(false), [router.query.aisle, router.query.kind, currentList?.id]);

  const sidebarVisible = mobile ? drawer : settings.sidebar;
  const toggleSidebar = () => (mobile ? setDrawer((d) => !d) : update({ sidebar: !settings.sidebar }));

  const value: AppContextValue = {
    me,
    setMe,
    server,
    list,
    state,
    lists,
    currentList,
    setCurrentList,
    editList: setListDialog,
    sync: status,
    query: router.query,
    setQuery: router.setQuery,
    openSettings: (page) => setSettingsPage(page ?? "profile"),
    signOut: () => {
      void api("/auth/logout", { method: "POST" }).finally(() => {
        invalidate();
        onSignedOut();
      });
    },
    sidebarVisible,
    toggleSidebar,
    openImport: (request) => setImporting(request ?? { lines: [] }),
    editItem: setEditing,
  };

  // Paste several lines anywhere (outside a field): they become items to review.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest?.("input, textarea, [contenteditable]") || document.querySelector(".dialog-backdrop")) return;
      const lines = (e.clipboardData?.getData("text") ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) return;
      e.preventDefault();
      setImporting({ lines });
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  // The same keys as Cooking, Calendar and Notes, plus the list's own.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const inField = !!target.closest?.("input, textarea, select, [contenteditable]");
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (ctrl && !e.altKey && !e.shiftKey && (k === "b" || k === "\\")) {
        e.preventDefault();
        toggleSidebar();
        return;
      }
      if (ctrl && !e.altKey && e.key === ",") {
        e.preventDefault();
        setSettingsPage((p) => p ?? "profile");
        return;
      }
      if (ctrl || e.altKey || inField || settingsPage || importing || editing || listDialog !== undefined) return;
      if (document.querySelector(".dialog-backdrop, .picker")) return;

      if (k === "\\") toggleSidebar();
      else if (k === "n" || k === "/") document.querySelector<HTMLInputElement>(".add-bar input")?.focus();
      else if (k === "i") setImporting({ lines: [] });
      else if (k === "escape" && mobile && drawer) setDrawer(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <AppContext.Provider value={value}>
      <div className="app">
        {sidebarVisible && (
          <>
            {mobile && <div className="sidebar-backdrop" onClick={() => setDrawer(false)} />}
            <Sidebar />
          </>
        )}
        <main className="main">
          <ListPage />
        </main>
      </div>
      {importing && <ImportDialog key={importKey(importing)} request={importing} onClose={() => setImporting(null)} />}
      {listDialog !== undefined && <ListDialog list={listDialog} onClose={() => setListDialog(undefined)} />}
      {editing && <ItemDialog item={editing} onClose={() => setEditing(null)} />}
      {settingsPage && <SettingsDialog page={settingsPage} onClose={() => setSettingsPage(null)} />}
    </AppContext.Provider>
  );
}

/** Keeps the screen on while `on` and the page is visible: no unlocking between two aisles. */
function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let active = true;
    const request = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (l) => {
          if (active) lock = l;
          else void l.release();
        },
        () => {},
      );
    };
    request();
    document.addEventListener("visibilitychange", request);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", request);
      void lock?.release();
    };
  }, [on]);
}
