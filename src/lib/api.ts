// Talking to the Basket server (same origin; Vite proxies /api in development).

export class ApiError extends Error {
  status: number;
  /** The server's machine-readable reason, e.g. "needs_text". */
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init?.method ?? (init?.body !== undefined ? "POST" : "GET"),
    headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("basket:signed-out"));
    throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data?.code);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

// --- Types (mirroring the server) ---

export interface Me {
  id: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  ssoLinked: boolean;
  createdAt: string;
}

export interface AuthConfig {
  oidc: { name: string } | null;
  /** Local development sign-in (DEV_LOGIN_USER). */
  dev: boolean;
}

/** GET /app/updates: whether a newer release is out on GitHub. */
export interface UpdateStatus {
  current: string;
  latest: { version: string; url: string; publishedAt: string | null } | null;
  available: boolean;
  releasesUrl: string;
  checkedAt: string | null;
  /** UPDATE_CHECK=false on the server. */
  disabled?: boolean;
  error?: string;
}

export interface ServerInfo {
  oidc: { name: string } | null;
  version: string;
  /** Where Cooking is (COOKING_URL), if set. */
  cookingUrl: string | null;
}

export interface Category {
  id: string;
  /** The built-in aisles' key ("produce", "cleaning"…): what guessing goes by. */
  key: string | null;
  name: string;
  emoji: string;
  kind: "food" | "household" | "other";
  position: number;
}

/** A shopping list and who shares it. */
export interface ShoppingList {
  id: string;
  name: string;
  /** Who manages it: renames it, chooses who shares it, deletes it. */
  ownerId: string | null;
  createdAt: string;
  members: Person[];
}

export interface Person {
  id: string;
  name: string;
}

export interface Item {
  id: string;
  listId: string;
  name: string;
  quantity: string;
  note: string;
  categoryId: string | null;
  checked: boolean;
  checkedAt: string | null;
  /** The recipes it was imported for. */
  recipes: string[];
  addedBy: string | null;
  addedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Something bought before on a list: a suggestion while typing, and its aisle. */
export interface KnownItem {
  listId: string;
  key: string;
  name: string;
  categoryId: string | null;
  uses: number;
}

/** GET /app/list: the lists the user shares, and their items. */
export interface ListState {
  revision: number;
  lists: ShoppingList[];
  categories: Category[];
  items: Item[];
  known: KnownItem[];
}

/** A change to the list, made in the app (maybe offline) and sent with POST /app/list/ops. */
export type Op =
  | { op: "add"; id: string; listId: string; name: string; quantity?: string; note?: string; categoryId?: string | null; recipes?: string[] }
  | { op: "update"; id: string; listId?: string; name?: string; quantity?: string; note?: string; categoryId?: string | null; recipes?: string[] }
  | { op: "check"; ids: string[]; checked: boolean }
  | { op: "delete"; ids: string[] };

export interface Session {
  id: string;
  method: string;
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface AdminUser {
  id: string;
  name: string;
  email: string | null;
  isAdmin: boolean;
  ssoLinked: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  items: number;
}
