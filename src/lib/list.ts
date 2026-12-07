// Helpers over the lists: one list's items, grouping by aisle, adding (merging with what's already
// there), filtering.

import type { Category, Item, KnownItem, ListState } from "./api";
import { addQuantities, guessCategory, nameKey } from "./parse";
import { change, newId } from "./store";
import type { Op } from "./api";

export interface Group {
  /** The aisle, or null for "Other" (no aisle). */
  category: Category | null;
  items: Item[];
}

/** One list's items and what was bought before on it (the aisles are everyone's). */
export function scoped(state: ListState, listId: string | null): ListState {
  return { ...state, items: state.items.filter((i) => i.listId === listId), known: state.known.filter((k) => k.listId === listId) };
}

export const knownMap = (list: ListState | null) => new Map<string, KnownItem>((list?.known ?? []).map((k) => [k.key, k]));

/** Items in the order of the shop's aisles, "Other" last; within an aisle, alphabetically. */
export function groupByAisle(items: Item[], categories: Category[]): Group[] {
  const byId = new Map<string | null, Item[]>();
  const valid = new Set(categories.map((c) => c.id));
  for (const i of items) {
    const key = i.categoryId && valid.has(i.categoryId) ? i.categoryId : null;
    byId.set(key, [...(byId.get(key) ?? []), i]);
  }
  const sort = (list: Item[]) => list.sort((a, b) => a.name.localeCompare(b.name));
  const groups: Group[] = categories.filter((c) => byId.has(c.id)).map((c) => ({ category: c, items: sort(byId.get(c.id)!) }));
  if (byId.has(null)) groups.push({ category: null, items: sort(byId.get(null)!) });
  return groups;
}

/** What the sidebar's filter keeps: `aisle` (an id, or "none"), or `kind` (food, household, other). */
export function matchesFilter(item: Item, categories: Category[], q: Record<string, string>): boolean {
  const cat = categories.find((c) => c.id === item.categoryId) ?? null;
  if (q.aisle) return q.aisle === "none" ? !cat : cat?.id === q.aisle;
  if (q.kind) return (cat?.kind ?? "other") === q.kind;
  return true;
}

export interface NewItem {
  name: string;
  quantity: string;
  note?: string;
  categoryId: string | null;
  recipe?: string;
}

/**
 * Adds items to `list` (one list, see `scoped`), merging each with the same product already on the list: unticked, its quantities
 * add up; ticked (bought last time), it comes back unticked with the new quantity.
 * Returns how many were merged.
 */
export function addItems(list: ListState, listId: string, items: NewItem[]): { added: number; merged: number } {
  const ops: Op[] = [];
  let merged = 0;
  // Several lines of one import for the same product ("sel" twice) merge too.
  const current = new Map<string, Item>(list.items.map((i) => [nameKey(i.name), i]));
  for (const n of items) {
    const key = nameKey(n.name);
    const existing = current.get(key);
    if (existing) {
      merged++;
      const recipes = n.recipe && !existing.recipes.includes(n.recipe) ? [...existing.recipes, n.recipe] : existing.recipes;
      const quantity = existing.checked ? n.quantity : addQuantities(existing.quantity, n.quantity);
      const note = n.note && !existing.note.includes(n.note) ? [existing.note, n.note].filter(Boolean).join(" · ") : existing.note;
      ops.push({ op: "update", id: existing.id, quantity, note, recipes, ...(n.categoryId !== existing.categoryId && n.categoryId ? { categoryId: n.categoryId } : {}) });
      if (existing.checked) ops.push({ op: "check", ids: [existing.id], checked: false });
      current.set(key, { ...existing, quantity, note, recipes, checked: false });
    } else {
      const id = newId();
      ops.push({ op: "add", id, listId, name: n.name, quantity: n.quantity, note: n.note ?? "", categoryId: n.categoryId, recipes: n.recipe ? [n.recipe] : [] });
      current.set(key, { id, listId, name: n.name, quantity: n.quantity, note: n.note ?? "", categoryId: n.categoryId, recipes: n.recipe ? [n.recipe] : [], checked: false } as Item);
    }
  }
  change(...ops);
  return { added: items.length - merged, merged };
}

/** The aisle to give a product: the one picked, else the remembered or guessed one. */
export function aisleFor(name: string, list: ListState, picked: string | null | undefined): string | null {
  if (picked !== undefined) return picked;
  return guessCategory(name, list.categories, knownMap(list));
}

/** Suggestions while typing: past products starting with (or containing) the text, most bought first. */
export function suggest(list: ListState, text: string, limit = 6): KnownItem[] {
  const q = nameKey(text);
  if (q.length < 1) return [];
  const onList = new Set(list.items.filter((i) => !i.checked).map((i) => nameKey(i.name)));
  const starts: KnownItem[] = [];
  const contains: KnownItem[] = [];
  for (const k of list.known) {
    if (onList.has(k.key) || k.key === q) continue;
    if (k.key.startsWith(q) || k.key.split(" ").some((w) => w.startsWith(q))) starts.push(k);
    else if (q.length >= 3 && k.key.includes(q)) contains.push(k);
  }
  return [...starts, ...contains].slice(0, limit);
}
