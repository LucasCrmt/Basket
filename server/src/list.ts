// The shopping list: items, the aisles they're grouped by, and what the household bought before.
//
// The apps work offline: they keep the list on the device, apply changes at once and send them
// here as a batch of operations when they can. Every operation is safe to replay (items carry ids
// made by the app), so a batch sent twice after a dropped connection changes nothing the second time.

import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql, type Sql } from "./db.ts";

/** The connection or a transaction. */
type Tx = Sql | TransactionSql;
import { bad, str } from "./http.ts";
import type { User } from "./users.ts";

export interface Category {
  id: string;
  key: string | null;
  name: string;
  emoji: string;
  kind: "food" | "household" | "other";
  position: number;
}

export interface Item {
  id: string;
  name: string;
  quantity: string;
  note: string;
  categoryId: string | null;
  checked: boolean;
  checkedAt: Date | null;
  recipes: string[];
  addedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** The aisles a new household starts with (renamable, reorderable, removable in Settings). */
const DEFAULT_CATEGORIES: [key: string, name: string, emoji: string, kind: Category["kind"]][] = [
  ["produce", "Fruits et légumes", "🥕", "food"],
  ["bakery", "Boulangerie", "🥖", "food"],
  ["meat", "Viandes et poissons", "🥩", "food"],
  ["dairy", "Crèmerie, œufs et fromages", "🧀", "food"],
  ["savory", "Épicerie salée", "🥫", "food"],
  ["spices", "Condiments et épices", "🧂", "food"],
  ["sweet", "Épicerie sucrée", "🍫", "food"],
  ["frozen", "Surgelés", "🧊", "food"],
  ["drinks", "Boissons", "🧃", "food"],
  ["hygiene", "Hygiène et beauté", "🧴", "household"],
  ["cleaning", "Entretien et ménage", "🧽", "household"],
  ["home", "Maison", "🏠", "household"],
];

export async function seedCategories() {
  const [{ n }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM categories`;
  if (n > 0) return;
  for (const [i, [key, name, emoji, kind]] of DEFAULT_CATEGORIES.entries()) {
    await sql`INSERT INTO categories (id, key, name, emoji, kind, position) VALUES (${randomUUID()}, ${key}, ${name}, ${emoji}, ${kind}, ${i}) ON CONFLICT DO NOTHING`;
  }
}

/** The same product however it's typed: "Œufs " and "oeufs" are one. */
export const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/œ/g, "oe")
    .replace(/æ/g, "ae")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

async function revision(tx: Tx = sql): Promise<number> {
  const [{ value }] = await tx<{ value: string }[]>`SELECT value FROM kv WHERE key = 'revision'`;
  return Number(value);
}

/** Called in every transaction that changes the list. */
export async function bump(tx: Tx) {
  await tx`UPDATE kv SET value = (value::bigint + 1)::text WHERE key = 'revision'`;
}

/** Everything an app needs to show the list; `{ unchanged }` when it already has revision `since`. */
export async function listState(since?: number) {
  const rev = await revision();
  if (since === rev) return { revision: rev, unchanged: true as const };
  const [categories, items, known] = await Promise.all([
    sql<Category[]>`SELECT * FROM categories ORDER BY position, name`,
    sql<(Item & { addedByName: string | null })[]>`
      SELECT i.*, u.name AS added_by_name FROM items i LEFT JOIN users u ON u.id = i.added_by ORDER BY i.created_at`,
    // The suggestions while typing: the most bought first.
    sql`SELECT key, name, category_id, uses FROM known_items ORDER BY uses DESC, last_used_at DESC LIMIT 1500`,
  ]);
  return { revision: rev, categories, items, known };
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((x) => str(x, 64)).filter(Boolean).slice(0, 2000);

/** Remembers which aisle a product goes in, for the next time it's typed or imported. */
async function remember(tx: Tx, name: string, categoryId: string | null, countUse: boolean) {
  const key = nameKey(name);
  if (!key) return;
  await tx`
    INSERT INTO known_items (key, name, category_id) VALUES (${key}, ${name}, ${categoryId})
    ON CONFLICT (key) DO UPDATE SET
      name = excluded.name,
      category_id = excluded.category_id,
      uses = known_items.uses + ${countUse ? 1 : 0},
      last_used_at = now()`;
}

async function categoryOrNull(tx: Tx, v: unknown): Promise<string | null> {
  const id = str(v, 64);
  if (!id) return null;
  const [c] = await tx`SELECT 1 FROM categories WHERE id = ${id}`;
  // Removed on another device meanwhile: the item goes to "Other" rather than failing the batch.
  return c ? id : null;
}

/**
 * Applies a batch of changes, in order, in one transaction:
 *   { op: "add", id, name, quantity?, note?, categoryId?, recipes? }
 *   { op: "update", id, name?, quantity?, note?, categoryId? }
 *   { op: "check", ids, checked }
 *   { op: "delete", ids }
 */
export async function applyOps(user: User, rawOps: unknown) {
  if (!Array.isArray(rawOps) || rawOps.length > 500) throw bad("Expected a list of changes");
  await sql.begin(async (tx) => {
    for (const raw of rawOps) {
      if (!raw || typeof raw !== "object") throw bad("Invalid change");
      const o = raw as Record<string, unknown>;
      switch (o.op) {
        case "add": {
          const id = str(o.id, 64);
          const name = str(o.name, 120);
          if (!id || !name) throw bad("An item needs a name");
          const categoryId = await categoryOrNull(tx, o.categoryId);
          const recipes = (Array.isArray(o.recipes) ? o.recipes : []).map((r) => str(r, 120)).filter(Boolean).slice(0, 20);
          const inserted = await tx`
            INSERT INTO items (id, name, quantity, note, category_id, recipes, added_by)
            VALUES (${id}, ${name}, ${str(o.quantity, 80)}, ${str(o.note, 300)}, ${categoryId}, ${recipes}, ${user.id})
            ON CONFLICT (id) DO NOTHING RETURNING id`;
          // A batch sent twice (dropped connection) doesn't count the purchase twice.
          if (inserted.length) await remember(tx, name, categoryId, true);
          break;
        }
        case "update": {
          const id = str(o.id, 64);
          const [item] = await tx<Item[]>`SELECT * FROM items WHERE id = ${id}`;
          if (!item) break; // Deleted elsewhere meanwhile.
          const patch: Partial<Record<"name" | "quantity" | "note" | "categoryId" | "recipes", unknown>> = {};
          if (typeof o.name === "string" && str(o.name, 120)) patch.name = str(o.name, 120);
          if (typeof o.quantity === "string") patch.quantity = str(o.quantity, 80);
          if (typeof o.note === "string") patch.note = str(o.note, 300);
          if ("categoryId" in o) patch.categoryId = await categoryOrNull(tx, o.categoryId);
          if (Array.isArray(o.recipes)) patch.recipes = o.recipes.map((r) => str(r, 120)).filter(Boolean).slice(0, 20);
          if (!Object.keys(patch).length) break;
          await tx`UPDATE items SET ${tx(patch as Record<string, string>)}, updated_at = now() WHERE id = ${id}`;
          if ("name" in patch || "categoryId" in patch) {
            await remember(tx, (patch.name as string) ?? item.name, "categoryId" in patch ? (patch.categoryId as string | null) : item.categoryId, false);
          }
          break;
        }
        case "check": {
          const checked = o.checked === true;
          await tx`
            UPDATE items SET checked = ${checked}, checked_at = ${checked ? new Date() : null}, updated_at = now()
            WHERE id = ANY(${ids(o.ids)}) AND checked <> ${checked}`;
          break;
        }
        case "delete":
          await tx`DELETE FROM items WHERE id = ANY(${ids(o.ids)})`;
          break;
        default:
          throw bad("Unknown change");
      }
    }
    if (rawOps.length) await bump(tx);
  });
  return listState();
}

/** Forgets a suggestion (a typo that keeps coming back). */
export async function forgetKnown(key: string) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM known_items WHERE key = ${key}`;
    await bump(tx);
  });
}

// --- Aisles (Settings → Aisles) ---

const KINDS = new Set(["food", "household", "other"]);

function categoryInput(b: Record<string, unknown>, partial: boolean) {
  const out: Partial<Pick<Category, "name" | "emoji" | "kind">> = {};
  if (!partial || "name" in b) {
    const name = str(b.name, 60);
    if (!name) throw bad("An aisle needs a name");
    out.name = name;
  }
  if ("emoji" in b) out.emoji = str(b.emoji, 16);
  if ("kind" in b) {
    if (!KINDS.has(String(b.kind))) throw bad("Unknown kind");
    out.kind = b.kind as Category["kind"];
  }
  return out;
}

export async function createCategory(b: Record<string, unknown>) {
  const input = categoryInput(b, false);
  const id = randomUUID();
  await sql.begin(async (tx) => {
    const [{ next }] = await tx<{ next: number }[]>`SELECT coalesce(max(position) + 1, 0)::int AS next FROM categories`;
    await tx`INSERT INTO categories (id, name, emoji, kind, position) VALUES (${id}, ${input.name!}, ${input.emoji ?? ""}, ${input.kind ?? "food"}, ${next})`;
    await bump(tx);
  });
  return id;
}

export async function updateCategory(id: string, b: Record<string, unknown>) {
  const patch = categoryInput(b, true);
  if (!Object.keys(patch).length) return;
  await sql.begin(async (tx) => {
    await tx`UPDATE categories SET ${tx(patch as Record<string, string>)} WHERE id = ${id}`;
    await bump(tx);
  });
}

export async function deleteCategory(id: string) {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM categories WHERE id = ${id}`;
    await bump(tx);
  });
}

export async function reorderCategories(order: unknown) {
  const list = ids(order);
  await sql.begin(async (tx) => {
    for (const [i, id] of list.entries()) await tx`UPDATE categories SET position = ${i} WHERE id = ${id}`;
    await bump(tx);
  });
}
