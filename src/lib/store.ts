// The list, kept on the device so the app works in the shop without signal.
//
// What the server last sent (`base`) and the changes made here since (`pending`) are both saved in
// localStorage. The screen shows base + pending; pending changes are sent as a batch as soon as the
// server can be reached, and the server answers with the list as it now is. Items get their id here
// (a UUID), so an item added offline is the same item once synced, and resending a batch is harmless.

import { useSyncExternalStore } from "react";
import { api, ApiError, type Item, type KnownItem, type ListState, type Op } from "./api";
import { nameKey } from "./parse";

const BASE_KEY = "basket.list";
const PENDING_KEY = "basket.pending";
/** How often the list is refreshed while the app is open (others may be adding to it). */
const POLL_MS = 15_000;

export interface SyncStatus {
  /** The last request reached the server. */
  online: boolean;
  syncing: boolean;
  /** Changes made here that the server hasn't got yet. */
  pending: number;
  /** A batch the server refused (it is dropped, so the rest can go through). */
  error: string | null;
}

export interface View {
  list: ListState | null;
  status: SyncStatus;
}

/** A list saved by the version with a single list is downloaded again. */
function current(state: ListState | null): ListState | null {
  return state && Array.isArray(state.lists) ? state : null;
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the list still works until the page is closed.
  }
}

let base: ListState | null = current(read<ListState | null>(BASE_KEY, null));
// Additions saved by the version with a single list don't say which list: they can't be sent.
let pending: Op[] = read<Op[]>(PENDING_KEY, []).filter((o) => o.op !== "add" || o.listId);
let status: SyncStatus = { online: navigator.onLine, syncing: false, pending: pending.length, error: null };
let me: { id: string; name: string } | null = null;
let view: View = { list: applyAll(base, pending), status };
const listeners = new Set<() => void>();

function emit() {
  status = { ...status, pending: pending.length };
  view = { list: applyAll(base, pending), status };
  for (const l of listeners) l();
}

function save() {
  write(BASE_KEY, base);
  write(PENDING_KEY, pending);
}

/** The list as the server has it, with this device's unsent changes on top. */
function applyAll(state: ListState | null, ops: Op[]): ListState | null {
  if (!state) return null;
  let items = state.items;
  const known = new Map(state.known.map((k) => [`${k.listId}:${k.key}`, k]));
  const now = new Date().toISOString();
  for (const o of ops) {
    switch (o.op) {
      case "add":
        if (!items.some((i) => i.id === o.id)) {
          const item: Item = {
            id: o.id,
            listId: o.listId,
            name: o.name,
            quantity: o.quantity ?? "",
            note: o.note ?? "",
            categoryId: o.categoryId ?? null,
            checked: false,
            checkedAt: null,
            recipes: o.recipes ?? [],
            addedBy: me?.id ?? null,
            addedByName: me?.name ?? null,
            createdAt: now,
            updatedAt: now,
          };
          items = [...items, item];
          learn(known, item.listId, item.name, item.categoryId);
        }
        break;
      case "update":
        items = items.map((i) => {
          if (i.id !== o.id) return i;
          const next = { ...i, updatedAt: now };
          if (o.listId) next.listId = o.listId;
          if (o.name) next.name = o.name;
          if (o.quantity !== undefined) next.quantity = o.quantity;
          if (o.note !== undefined) next.note = o.note;
          if (o.categoryId !== undefined) next.categoryId = o.categoryId;
          if (o.recipes) next.recipes = o.recipes;
          if (o.name || o.listId || o.categoryId !== undefined) learn(known, next.listId, next.name, next.categoryId);
          return next;
        });
        break;
      case "check": {
        const set = new Set(o.ids);
        items = items.map((i) => (set.has(i.id) && i.checked !== o.checked ? { ...i, checked: o.checked, checkedAt: o.checked ? now : null } : i));
        break;
      }
      case "delete": {
        const set = new Set(o.ids);
        items = items.filter((i) => !set.has(i.id));
        break;
      }
    }
  }
  return { ...state, items, known: ops.length ? [...known.values()] : state.known };
}

function learn(known: Map<string, KnownItem>, listId: string, name: string, categoryId: string | null) {
  const key = nameKey(name);
  if (!key) return;
  const prev = known.get(`${listId}:${key}`);
  known.set(`${listId}:${key}`, { listId, key, name, categoryId, uses: (prev?.uses ?? 0) + 1 });
}

// --- Talking to the server ---

let inflight: Promise<void> | null = null;
let retryTimer: number | undefined;

/** No answer from the server (offline, or it restarts): ApiError with status 0, or a fetch that failed. */
const isNetworkError = (e: unknown) => !(e instanceof ApiError) || e.status === 0;

function retrySoon() {
  window.clearTimeout(retryTimer);
  retryTimer = window.setTimeout(() => void sync(), 10_000);
}

/** Sends the pending changes (getting the fresh list back), or fetches the list if it changed. */
export function sync(): Promise<void> {
  inflight ??= (async () => {
    status = { ...status, syncing: true };
    emit();
    try {
      let fresh = false;
      while (pending.length) {
        const batch = pending.slice(0, 200);
        try {
          base = await api<ListState>("/app/list/ops", { body: { ops: batch } });
          fresh = true;
          status = { ...status, error: null };
        } catch (e) {
          if (isNetworkError(e) || (e instanceof ApiError && (e.status >= 500 || e.status === 401 || e.status === 429))) throw e;
          // The server refused these changes (they no longer make sense): drop them, keep the rest.
          status = { ...status, error: (e as Error).message };
        }
        pending = pending.slice(batch.length);
        save();
        emit();
      }
      if (!fresh) {
        const res = await api<ListState | { revision: number; unchanged: true }>(`/app/list${base ? `?rev=${base.revision}` : ""}`);
        if (!("unchanged" in res)) {
          base = res;
          save();
        }
      }
      status = { ...status, online: true };
    } catch (e) {
      const net = isNetworkError(e);
      status = { ...status, online: !net };
      if (net || (e instanceof ApiError && e.status >= 500)) retrySoon();
    } finally {
      status = { ...status, syncing: false };
      inflight = null;
      emit();
      // Changes made while the list was being fetched.
      if (pending.length && status.online) window.setTimeout(() => void sync(), 0);
    }
  })();
  return inflight;
}

/** Makes a change: on screen at once, on the server as soon as it can be reached. */
export function change(...ops: Op[]) {
  if (!ops.length) return;
  pending = [...pending, ...ops];
  save();
  emit();
  // Changes made in a burst (ticking several items) go together.
  window.clearTimeout(flushTimer);
  flushTimer = window.setTimeout(() => void sync(), 300);
}
let flushTimer: number | undefined;

/** Who is signed in, for the items added offline ("added by"). */
export function setMe(user: { id: string; name: string } | null) {
  me = user;
}

/** Signing out: forget the list on this device. */
export function resetStore() {
  base = null;
  pending = [];
  save();
  emit();
}

let started = false;
/** Keeps the list fresh while the app is open and visible; sends changes when the network returns. */
export function startSync() {
  if (started) return;
  started = true;
  void sync();
  window.setInterval(() => {
    if (document.visibilityState === "visible") void sync();
  }, POLL_MS);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void sync());
  window.addEventListener("online", () => void sync());
  window.addEventListener("offline", () => {
    status = { ...status, online: false };
    emit();
  });
  // Another tab of the app changed the list.
  window.addEventListener("storage", (e) => {
    if (e.key !== BASE_KEY && e.key !== PENDING_KEY) return;
    base = current(read<ListState | null>(BASE_KEY, null));
    pending = read<Op[]>(PENDING_KEY, []);
    emit();
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useList(): View {
  return useSyncExternalStore(subscribe, () => view);
}

/** A new item id (works offline). */
export const newId = () =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));
