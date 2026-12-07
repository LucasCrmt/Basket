// The shopping lists: who shares each one, their items, the aisles they're grouped by, and what
// was bought before on each.
//
// A list belongs to its owner, who chooses who shares it. Everyone only gets the lists they're a
// member of, and every change is checked against them.
//
// The apps work offline: they keep the list on the device, apply changes at once and send them
// here as a batch of operations when they can. Every operation is safe to replay (items carry ids
// made by the app), so a batch sent twice after a dropped connection changes nothing the second time.

import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql, type Sql } from "./db.ts";

/** The connection or a transaction. */
type Tx = Sql | TransactionSql;
import { HttpError, bad, str } from "./http.ts";
import type { User } from "./users.ts";

export interface Category {
  id: string;
  key: string | null;
  name: string;
  emoji: string;
  kind: "food" | "household" | "other";
  position: number;
}

export interface ShoppingList {
  id: string;
  name: string;
  ownerId: string | null;
  createdAt: Date;
  members: { id: string; name: string }[];
}

export interface Item {
  id: string;
  listId: string;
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

/** The ids of the lists `userId` shares. */
async function memberOf(userId: string, tx: Tx = sql): Promise<string[]> {
  const rows = await tx<{ listId: string }[]>`SELECT list_id FROM list_members WHERE user_id = ${userId}`;
  return rows.map((r) => r.listId);
}

/** Someone with no list at all (new, or who left them all) gets one of their own. */
async function ensureList(user: User) {
  if ((await memberOf(user.id)).length) return;
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${user.id}))`;
    if ((await memberOf(user.id, tx)).length) return;
    const id = randomUUID();
    await tx`INSERT INTO lists (id, name, owner_id) VALUES (${id}, ${"Mes courses"}, ${user.id})`;
    await tx`INSERT INTO list_members (list_id, user_id) VALUES (${id}, ${user.id})`;
    await bump(tx);
  });
}

/** Everything an app needs to show `user`'s lists; `{ unchanged }` when it already has revision `since`. */
export async function listState(user: User, since?: number) {
  await ensureList(user);
  const rev = await revision();
  if (since === rev) return { revision: rev, unchanged: true as const };
  const mine = await memberOf(user.id);
  const [lists, members, categories, items, known] = await Promise.all([
    sql<Omit<ShoppingList, "members">[]>`SELECT id, name, owner_id, created_at FROM lists WHERE id = ANY(${mine}) ORDER BY created_at`,
    sql<{ listId: string; id: string; name: string }[]>`
      SELECT m.list_id, u.id, coalesce(nullif(u.name, ''), u.id) AS name FROM list_members m JOIN users u ON u.id = m.user_id
      WHERE m.list_id = ANY(${mine}) ORDER BY m.added_at`,
    sql<Category[]>`SELECT * FROM categories ORDER BY position, name`,
    sql<(Item & { addedByName: string | null })[]>`
      SELECT i.*, u.name AS added_by_name FROM items i LEFT JOIN users u ON u.id = i.added_by
      WHERE i.list_id = ANY(${mine}) ORDER BY i.created_at`,
    // The suggestions while typing: the most bought first.
    sql`SELECT list_id, key, name, category_id, uses FROM known_items WHERE list_id = ANY(${mine}) ORDER BY uses DESC, last_used_at DESC LIMIT 3000`,
  ]);
  return {
    revision: rev,
    lists: lists.map((l) => ({ ...l, members: members.filter((m) => m.listId === l.id).map(({ id, name }) => ({ id, name })) })),
    categories,
    items,
    known,
  };
}

const ids = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).map((x) => str(x, 64)).filter(Boolean).slice(0, 2000);

/** Remembers which aisle a product goes in, for the next time it's typed or imported. */
async function remember(tx: Tx, listId: string, name: string, categoryId: string | null, countUse: boolean) {
  const key = nameKey(name);
  if (!key) return;
  await tx`
    INSERT INTO known_items (list_id, key, name, category_id) VALUES (${listId}, ${key}, ${name}, ${categoryId})
    ON CONFLICT (list_id, key) DO UPDATE SET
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
 *   { op: "add", id, listId, name, quantity?, note?, categoryId?, recipes? }
 *   { op: "update", id, listId?, name?, quantity?, note?, categoryId? }
 *   { op: "check", ids, checked }
 *   { op: "delete", ids }
 * Only on the lists `user` shares: changes to others (they were removed from it meanwhile) are skipped.
 */
export async function applyOps(user: User, rawOps: unknown) {
  if (!Array.isArray(rawOps) || rawOps.length > 500) throw bad("Expected a list of changes");
  await sql.begin(async (tx) => {
    const mine = await memberOf(user.id, tx);
    const allowed = new Set(mine);
    for (const raw of rawOps) {
      if (!raw || typeof raw !== "object") throw bad("Invalid change");
      const o = raw as Record<string, unknown>;
      switch (o.op) {
        case "add": {
          const id = str(o.id, 64);
          const name = str(o.name, 120);
          if (!id || !name) throw bad("An item needs a name");
          const listId = str(o.listId, 64);
          if (!allowed.has(listId)) break;
          const categoryId = await categoryOrNull(tx, o.categoryId);
          const recipes = (Array.isArray(o.recipes) ? o.recipes : []).map((r) => str(r, 120)).filter(Boolean).slice(0, 20);
          const inserted = await tx`
            INSERT INTO items (id, list_id, name, quantity, note, category_id, recipes, added_by)
            VALUES (${id}, ${listId}, ${name}, ${str(o.quantity, 80)}, ${str(o.note, 300)}, ${categoryId}, ${recipes}, ${user.id})
            ON CONFLICT (id) DO NOTHING RETURNING id`;
          // A batch sent twice (dropped connection) doesn't count the purchase twice.
          if (inserted.length) await remember(tx, listId, name, categoryId, true);
          break;
        }
        case "update": {
          const id = str(o.id, 64);
          const [item] = await tx<Item[]>`SELECT * FROM items WHERE id = ${id} AND list_id = ANY(${mine})`;
          if (!item) break; // Deleted elsewhere meanwhile.
          const patch: Partial<Record<"name" | "quantity" | "note" | "categoryId" | "recipes" | "listId", unknown>> = {};
          // Moved to another of their lists.
          if (typeof o.listId === "string" && o.listId !== item.listId && allowed.has(o.listId)) patch.listId = o.listId;
          if (typeof o.name === "string" && str(o.name, 120)) patch.name = str(o.name, 120);
          if (typeof o.quantity === "string") patch.quantity = str(o.quantity, 80);
          if (typeof o.note === "string") patch.note = str(o.note, 300);
          if ("categoryId" in o) patch.categoryId = await categoryOrNull(tx, o.categoryId);
          if (Array.isArray(o.recipes)) patch.recipes = o.recipes.map((r) => str(r, 120)).filter(Boolean).slice(0, 20);
          if (!Object.keys(patch).length) break;
          await tx`UPDATE items SET ${tx(patch as Record<string, string>)}, updated_at = now() WHERE id = ${id}`;
          if ("name" in patch || "categoryId" in patch) {
            await remember(
              tx,
              (patch.listId as string) ?? item.listId,
              (patch.name as string) ?? item.name,
              "categoryId" in patch ? (patch.categoryId as string | null) : item.categoryId,
              false,
            );
          }
          break;
        }
        case "check": {
          const checked = o.checked === true;
          await tx`
            UPDATE items SET checked = ${checked}, checked_at = ${checked ? new Date() : null}, updated_at = now()
            WHERE id = ANY(${ids(o.ids)}) AND list_id = ANY(${mine}) AND checked <> ${checked}`;
          break;
        }
        case "delete":
          await tx`DELETE FROM items WHERE id = ANY(${ids(o.ids)}) AND list_id = ANY(${mine})`;
          break;
        default:
          throw bad("Unknown change");
      }
    }
    if (rawOps.length) await bump(tx);
  });
  return listState(user);
}

/** Forgets a suggestion (a typo that keeps coming back). */
export async function forgetKnown(user: User, listId: string, key: string) {
  await sql.begin(async (tx) => {
    if (!(await memberOf(user.id, tx)).includes(listId)) throw notFound();
    await tx`DELETE FROM known_items WHERE list_id = ${listId} AND key = ${key}`;
    await bump(tx);
  });
}

// --- Lists and who shares them ---

const notFound = () => new HttpError(404, "List not found");

/** Who can be chosen to share a list: everyone with an account. */
export async function people() {
  return sql<{ id: string; name: string }[]>`SELECT id, coalesce(nullif(name, ''), id) AS name FROM users ORDER BY lower(coalesce(nullif(name, ''), id))`;
}

/** The members chosen (existing accounts only), always with the owner. */
async function memberIds(tx: Tx, v: unknown, ownerId: string): Promise<string[]> {
  const wanted = [...new Set([ownerId, ...ids(v ?? [])])].slice(0, 200);
  const rows = await tx<{ id: string }[]>`SELECT id FROM users WHERE id = ANY(${wanted})`;
  return rows.map((r) => r.id);
}

/** The list, if `user` manages it: its owner, or any member once the owner is gone. */
async function managed(tx: Tx, user: User, listId: string) {
  const [l] = await tx<{ ownerId: string | null }[]>`
    SELECT l.owner_id FROM lists l JOIN list_members m ON m.list_id = l.id AND m.user_id = ${user.id} WHERE l.id = ${listId}`;
  if (!l) throw notFound();
  if (l.ownerId && l.ownerId !== user.id) throw new HttpError(403, "Only the list's owner can change it");
  return l;
}

export async function createList(user: User, b: Record<string, unknown>) {
  const name = str(b.name, 60);
  if (!name) throw bad("A list needs a name");
  const id = randomUUID();
  await sql.begin(async (tx) => {
    await tx`INSERT INTO lists (id, name, owner_id) VALUES (${id}, ${name}, ${user.id})`;
    for (const m of await memberIds(tx, b.members, user.id)) await tx`INSERT INTO list_members (list_id, user_id) VALUES (${id}, ${m})`;
    await bump(tx);
  });
  return id;
}

/** Renames it and/or sets who shares it (`members`: everyone but the owner). */
export async function updateList(user: User, listId: string, b: Record<string, unknown>) {
  await sql.begin(async (tx) => {
    const l = await managed(tx, user, listId);
    if ("name" in b) {
      const name = str(b.name, 60);
      if (!name) throw bad("A list needs a name");
      await tx`UPDATE lists SET name = ${name} WHERE id = ${listId}`;
    }
    if ("members" in b) {
      const owner = l.ownerId ?? user.id;
      const keep = await memberIds(tx, b.members, owner);
      await tx`DELETE FROM list_members WHERE list_id = ${listId} AND user_id <> ALL(${keep})`;
      for (const m of keep) await tx`INSERT INTO list_members (list_id, user_id) VALUES (${listId}, ${m}) ON CONFLICT DO NOTHING`;
      if (!l.ownerId) await tx`UPDATE lists SET owner_id = ${owner} WHERE id = ${listId}`;
    }
    await bump(tx);
  });
}

export async function deleteList(user: User, listId: string) {
  await sql.begin(async (tx) => {
    await managed(tx, user, listId);
    await tx`DELETE FROM lists WHERE id = ${listId}`;
    await bump(tx);
  });
}

/** Stops sharing a list. Its owner leaving hands it to the longest member; the last one deletes it. */
export async function leaveList(user: User, listId: string, tx?: Tx) {
  const run = async (tx: Tx) => {
    const [l] = await tx<{ ownerId: string | null }[]>`
      SELECT l.owner_id FROM lists l JOIN list_members m ON m.list_id = l.id AND m.user_id = ${user.id} WHERE l.id = ${listId}`;
    if (!l) throw notFound();
    await tx`DELETE FROM list_members WHERE list_id = ${listId} AND user_id = ${user.id}`;
    const [next] = await tx<{ userId: string }[]>`SELECT user_id FROM list_members WHERE list_id = ${listId} ORDER BY added_at LIMIT 1`;
    if (!next) await tx`DELETE FROM lists WHERE id = ${listId}`;
    else if (!l.ownerId || l.ownerId === user.id) await tx`UPDATE lists SET owner_id = ${next.userId} WHERE id = ${listId}`;
    await bump(tx);
  };
  if (tx) await run(tx);
  else await sql.begin(run);
}

/** Before an account is deleted: its lists go on with their other members, or go. */
export async function leaveAllLists(user: User) {
  await sql.begin(async (tx) => {
    for (const id of await memberOf(user.id, tx)) await leaveList(user, id, tx);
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
