// The list: a field to add items at the top, then what's left to buy grouped by aisle (in the
// shop's order), then what's already in the basket. Tap an item to tick it.

import { useMemo, useRef, useState } from "react";
import type { Category, Item, ListState } from "../lib/api";
import { useApp } from "../lib/app";
import { addItems, aisleFor, groupByAisle, matchesFilter, suggest } from "../lib/list";
import { nameKey, parseLine } from "../lib/parse";
import { useSettings } from "../lib/settings";
import { change, sync } from "../lib/store";
import { useToast } from "./common";
import { Check, CloudCheck, CloudOff, Pencil, Plus, RefreshCw, Search, ShoppingBasket, Users, X } from "./icons";
import { Toolbar } from "./Toolbar";

export function ListPage() {
  const { t } = useSettings();
  const { list, query, setQuery } = useApp();
  const title = useFilterTitle();

  return (
    <>
      <Toolbar title={title}>
        <SyncButton />
        <ShareButton />
      </Toolbar>
      <div className="content">
        <div className="page list-page">
          {!list ? (
            <FirstLoad />
          ) : (
            <>
              <AddBar list={list} />
              {query.q !== undefined && (
                <div className="list-search">
                  <Search size={15} />
                  <input
                    className="text-field"
                    autoFocus
                    placeholder={t("filterItems")}
                    value={query.q}
                    onChange={(e) => setQuery({ q: e.target.value || "" }, true)}
                  />
                  <button className="icon-button small" aria-label={t("close")} onClick={() => setQuery({ q: undefined }, true)}>
                    <X size={14} />
                  </button>
                </div>
              )}
              <Items list={list} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** "Fruits et légumes", "Alimentaire" or "Courses", from the sidebar's filter. */
function useFilterTitle(): string {
  const { t } = useSettings();
  const { list, query, currentList } = useApp();
  if (query.aisle === "none") return t("noAisle");
  if (query.aisle) {
    const c = list?.categories.find((c) => c.id === query.aisle);
    if (c) return `${c.emoji ? `${c.emoji} ` : ""}${c.name}`;
  }
  if (query.kind === "food") return t("food");
  if (query.kind === "household") return t("household");
  if (query.kind === "other") return t("otherKind");
  return currentList?.name ?? t("appName");
}

function FirstLoad() {
  const { t } = useSettings();
  const { sync: status } = useApp();
  return (
    <div className="empty-state">
      {status.online ? <span className="spinner" /> : <CloudOff size={32} />}
      {!status.online && <p>{t("firstLoadOffline")}</p>}
    </div>
  );
}

/** Who shares the list; opens its settings. */
function ShareButton() {
  const { t } = useSettings();
  const { currentList, editList } = useApp();
  if (!currentList) return null;
  const others = currentList.members.length - 1;
  return (
    <button className="text-button" title={t("shareList")} onClick={() => editList(currentList)}>
      <Users size={15} />
      <span className="hide-mobile">{others > 0 ? t("sharedCount", { n: others }) : t("shareList")}</span>
      {others > 0 && <span className="show-mobile tabular">{others + 1}</span>}
    </button>
  );
}

// --- Adding ---

function AddBar({ list }: { list: ListState }) {
  const { t } = useSettings();
  const { query, currentList } = useApp();
  const toast = useToast();
  const [text, setText] = useState("");
  // undefined: guessed from the name. In an aisle's view, new items go there.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [active, setActive] = useState(-1);
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseLine(text), [text]);
  const filterAisle = query.aisle ? (query.aisle === "none" ? null : query.aisle) : undefined;
  const aisle = text.trim() ? aisleFor(parsed.name, list, picked !== undefined ? picked : filterAisle) : null;
  const suggestions = useMemo(() => (focused ? suggest(list, parsed.name) : []), [focused, list, parsed.name]);

  const add = (name: string, quantity: string, note: string, categoryId: string | null) => {
    if (!name.trim() || !currentList) return;
    const { merged } = addItems(list, currentList.id, [{ name, quantity, note, categoryId }]);
    toast(merged ? t("mergedToast", { name }) : t("addedToast", { name }));
    setText("");
    setPicked(undefined);
    setActive(-1);
    input.current?.focus();
  };

  const pick = (i: number) => {
    const s = suggestions[i];
    if (!s) return;
    add(s.name, parsed.quantity, parsed.note, picked !== undefined ? picked : s.categoryId);
  };

  return (
    <form
      className="add-bar"
      onSubmit={(e) => {
        e.preventDefault();
        if (active >= 0) pick(active);
        else add(parsed.name, parsed.quantity, parsed.note, aisle);
      }}
    >
      <div className="add-field">
        <Plus size={16} />
        <input
          ref={input}
          value={text}
          placeholder={t("addPlaceholder")}
          aria-label={t("addShort")}
          enterKeyHint="done"
          autoComplete="off"
          autoCapitalize="sentences"
          onFocus={() => setFocused(true)}
          onBlur={() => window.setTimeout(() => setFocused(false), 150)}
          onChange={(e) => {
            setText(e.target.value);
            setActive(-1);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" && suggestions.length) {
              e.preventDefault();
              setActive((a) => (a + 1) % suggestions.length);
            } else if (e.key === "ArrowUp" && suggestions.length) {
              e.preventDefault();
              setActive((a) => (a <= 0 ? suggestions.length - 1 : a - 1));
            } else if (e.key === "Escape") {
              setText("");
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        {text.trim() && (
          <AislePicker
            categories={list.categories}
            value={aisle}
            guessed={picked === undefined}
            onChange={(id) => {
              setPicked(id);
              input.current?.focus();
            }}
          />
        )}
        <button className="primary-button" disabled={!text.trim()} aria-label={t("add")}>
          <span className="hide-mobile">{t("add")}</span>
          <span className="show-mobile">
            <Plus size={16} />
          </span>
        </button>
      </div>
      {suggestions.length > 0 && text.trim() && (
        <ul className="suggestions" role="listbox">
          {suggestions.map((s, i) => {
            const c = list.categories.find((c) => c.id === s.categoryId);
            return (
              <li key={s.key} role="option" aria-selected={i === active}>
                <button type="button" className={i === active ? "active" : ""} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(i)}>
                  <span className="suggestion-emoji">{c?.emoji || "•"}</span>
                  <span>{s.name}</span>
                  {parsed.quantity && <span className="muted small">{parsed.quantity}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </form>
  );
}

/** The aisle a new item goes in: guessed (shown lighter) until you pick one. */
function AislePicker({ categories, value, guessed, onChange }: { categories: Category[]; value: string | null; guessed: boolean; onChange: (id: string | null) => void }) {
  const { t } = useSettings();
  const current = categories.find((c) => c.id === value);
  return (
    <label className={`aisle-picker${guessed ? " guessed" : ""}`} title={t("aisle")}>
      <span className="aisle-picker-label">
        {current?.emoji || "•"} <span className="hide-mobile">{current?.name ?? t("noAisle")}</span>
      </span>
      <select value={value ?? ""} aria-label={t("aisle")} onChange={(e) => onChange(e.target.value || null)}>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.emoji} {c.name}
          </option>
        ))}
        <option value="">{t("noAisle")}</option>
      </select>
    </label>
  );
}

// --- The items ---

function Items({ list }: { list: ListState }) {
  const { t, settings } = useSettings();
  const { query } = useApp();
  const toast = useToast();
  const text = nameKey(query.q ?? "");
  const shown = list.items.filter((i) => matchesFilter(i, list.categories, query) && (!text || nameKey(`${i.name} ${i.note} ${i.recipes.join(" ")}`).includes(text)));
  const toBuy = shown.filter((i) => !i.checked);
  const inBasket = shown.filter((i) => i.checked).sort((a, b) => (b.checkedAt ?? "").localeCompare(a.checkedAt ?? ""));
  const groups = groupByAisle(toBuy, list.categories);

  const clearBasket = () => {
    const removed = inBasket;
    change({ op: "delete", ids: removed.map((i) => i.id) });
    toast(t("clearedToast", { n: removed.length }), "info", {
      label: t("undo"),
      run: () =>
        change(
          ...removed.map((i) => ({ op: "add" as const, id: i.id, listId: i.listId, name: i.name, quantity: i.quantity, note: i.note, categoryId: i.categoryId, recipes: i.recipes })),
          { op: "check", ids: removed.map((i) => i.id), checked: true },
        ),
    });
  };

  if (list.items.length === 0) {
    return (
      <div className="empty-state">
        <ShoppingBasket size={36} />
        <h2>{t("emptyList")}</h2>
        <p>{t("emptyListHint")}</p>
      </div>
    );
  }
  if (shown.length === 0) return <p className="muted list-nothing">{t("noMatch")}</p>;

  return (
    <>
      <div className="list-summary">
        <span className="muted small">{t("itemsLeft", { n: toBuy.length })}</span>
      </div>
      {toBuy.length === 0 && (
        <div className="empty-state compact">
          <Check size={28} />
          <h2>{t("allDone")}</h2>
          <p>{t("allDoneHint")}</p>
        </div>
      )}
      {groups.map((g) => (
        <section key={g.category?.id ?? "none"} className="aisle">
          <h2 className="aisle-title">
            <span className="aisle-emoji">{g.category?.emoji || "📦"}</span>
            {g.category?.name ?? t("noAisle")}
            <span className="aisle-count">{g.items.length}</span>
          </h2>
          <ul className="items">
            {g.items.map((i) => (
              <ItemRow key={i.id} item={i} />
            ))}
          </ul>
        </section>
      ))}
      {inBasket.length > 0 && settings.showChecked && (
        <section className="aisle basket">
          <h2 className="aisle-title">
            <span className="aisle-emoji">🧺</span>
            {t("inBasket")}
            <span className="aisle-count">{inBasket.length}</span>
            <span className="toolbar-spacer" />
            <button className="link-button small" onClick={() => change({ op: "check", ids: inBasket.map((i) => i.id), checked: false })}>
              {t("uncheckAll")}
            </button>
            <button className="text-button small danger" onClick={clearBasket}>
              {t("clearBasket")}
            </button>
          </h2>
          <ul className="items">
            {inBasket.map((i) => (
              <ItemRow key={i.id} item={i} />
            ))}
          </ul>
        </section>
      )}
      {inBasket.length > 0 && !settings.showChecked && (
        <button className="text-button small danger basket-clear-hidden" onClick={clearBasket}>
          {t("clearBasket")} ({inBasket.length})
        </button>
      )}
    </>
  );
}

function ItemRow({ item }: { item: Item }) {
  const { t, settings } = useSettings();
  const { editItem, me } = useApp();
  const toast = useToast();
  const toggle = () => change({ op: "check", ids: [item.id], checked: !item.checked });
  const details = [
    item.note,
    settings.showDetails && item.recipes.length > 0 && t("forRecipes", { names: item.recipes.join(", ") }),
    settings.showDetails && item.addedBy && item.addedBy !== me.id && item.addedByName && t("addedByName", { name: item.addedByName }),
  ].filter(Boolean);

  return (
    <li className={`item${item.checked ? " checked" : ""}`}>
      <button className="item-toggle" role="checkbox" aria-checked={item.checked} aria-label={item.checked ? t("uncheck") : t("check")} onClick={toggle}>
        <span className="item-box">{item.checked && <Check size={14} />}</span>
        <span className="item-text">
          <span className="item-name">
            {item.name}
            {item.quantity && <span className="item-qty">{item.quantity}</span>}
          </span>
          {details.length > 0 && <span className="item-details">{details.join(" · ")}</span>}
        </span>
      </button>
      <button className="icon-button small item-action" title={t("editItem")} aria-label={t("editItem")} onClick={() => editItem(item)}>
        <Pencil size={14} />
      </button>
      <button
        className="icon-button small item-action hide-mobile"
        title={t("deleteItem")}
        aria-label={t("deleteItem")}
        onClick={() => {
          change({ op: "delete", ids: [item.id] });
          toast(t("itemRemoved", { name: item.name }), "info", {
            label: t("undo"),
            run: () => {
              change({ op: "add", id: item.id, listId: item.listId, name: item.name, quantity: item.quantity, note: item.note, categoryId: item.categoryId, recipes: item.recipes });
              if (item.checked) change({ op: "check", ids: [item.id], checked: true });
            },
          });
        }}
      >
        <X size={14} />
      </button>
    </li>
  );
}

// --- Sync state ---

function SyncButton() {
  const { t } = useSettings();
  const { sync: s } = useApp();
  const label = !s.online ? `${t("offline")} · ${t("offlineHint")}` : s.pending ? t("pendingChanges", { n: s.pending }) : s.syncing ? t("syncing") : t("synced");
  return (
    <button className={`sync-button${!s.online ? " offline" : ""}`} title={`${label}${s.error ? `\n${t("syncRefused", { message: s.error })}` : ""}`} aria-label={label} onClick={() => void sync()}>
      {s.syncing ? <RefreshCw size={15} /> : !s.online ? <CloudOff size={15} /> : <CloudCheck size={15} />}
      {!s.online && <span className="hide-mobile">{t("offline")}</span>}
      {s.pending > 0 && <span className="sync-count">{s.pending}</span>}
    </button>
  );
}
