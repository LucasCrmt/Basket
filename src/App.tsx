import { useCallback, useEffect, useMemo, useState } from "react";
import { AppShell, Download, SIGNED_OUT_EVENT, SignIn, ToastProvider, api, ApiError, invalidate, useApi, type ShellUser } from "@paulbayfield/ui";
import type { Item, Me, ServerInfo, ShoppingList } from "./lib/api";
import { AppContext, useApp, type AppContextValue, type ImportRequest } from "./lib/app";
import { useRouter } from "./lib/router";
import { SettingsProvider, useSettings } from "./lib/settings";
import { resetStore, setMe as setStoreMe, startSync, useList } from "./lib/store";
import { takeIncomingImport } from "./lib/incoming";
import { scoped } from "./lib/list";
import { BasketSidebar } from "./components/Sidebar";
import { ListPage } from "./components/ListPage";
import { ItemDialog } from "./components/ItemDialog";
import { ImportDialog } from "./components/ImportDialog";
import { ListDialog } from "./components/ListDialog";
import { useSettingsPages, useShortcuts } from "./components/settings/pages";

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
  const { t } = useSettings();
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
      if (!(e instanceof ApiError) || e.status === 0) return setMe(cachedMe());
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
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
  }, [setMe]);

  if (me === undefined) return <div className="splash" />;
  if (me === null) return <SignIn appName={t("appName")} tagline={t("signInTagline")} error={signinError} onSignedIn={loadMe} />;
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
  const { t, settings } = useSettings();
  const router = useRouter();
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
  const server = useApi<ServerInfo>("/app/server").data;

  useEffect(startSync, []);
  useWakeLock(settings.keepAwake);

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

  const signOut = () => {
    void api("/auth/logout", { method: "POST" }).finally(() => {
      invalidate();
      onSignedOut();
    });
  };
  const dialogOpen = !!importing || !!editing || listDialog !== undefined;
  const shortcuts = useShortcuts({
    add: dialogOpen ? undefined : () => document.querySelector<HTMLInputElement>(".add-bar input")?.focus(),
    import: dialogOpen ? undefined : () => setImporting({ lines: [] }),
  });
  const settingsPages = useSettingsPages(value, shortcuts);

  return (
    <AppContext.Provider value={value}>
      <AppShell
        user={me as Me & ShellUser}
        signOut={signOut}
        version={server?.version && server.version !== "dev" ? server.version : __APP_VERSION__}
        // The list names itself (its name, or the aisle shown) with ToolbarExtras.
        title={null}
        actions={
          <button className="text-button" title={`${t("importText")} (I)`} onClick={() => setImporting({ lines: [] })}>
            <Download size={15} />
            <span className="hide-mobile">{t("import")}</span>
          </button>
        }
        sidebar={<BasketSidebar />}
        // Searching filters the list itself (the field above the items).
        searchDialog={(close) => <OpenFilter close={close} />}
        settings={settingsPages}
        shortcuts={shortcuts}
        location={[router.query.aisle, router.query.kind, currentList?.id].join()}
      >
        <ListPage />
        {importing && <ImportDialog key={importKey(importing)} request={importing} onClose={() => setImporting(null)} />}
        {listDialog !== undefined && <ListDialog list={listDialog} onClose={() => setListDialog(undefined)} />}
        {editing && <ItemDialog item={editing} onClose={() => setEditing(null)} />}
      </AppShell>
    </AppContext.Provider>
  );
}

/** Search (Ctrl+K, /, the sidebar's button) shows the filter field above the list, then gets out of the way. */
function OpenFilter({ close }: { close: () => void }) {
  const { query, setQuery } = useApp();
  useEffect(() => {
    setQuery({ q: query.q ?? "" }, true);
    close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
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
