import { Apple, House, List as ListIcon, Plus, ShoppingBasket, Users } from "@paulbayfield/ui";
import type { ReactNode } from "react";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";

/** Basket's rows in the shared sidebar: the views, the lists, then the aisles. */
export function BasketSidebar() {
  const { t } = useSettings();
  const { list, state, lists, currentList, setCurrentList, editList, query, setQuery } = useApp();
  const left = (list?.items ?? []).filter((i) => !i.checked);
  const cats = list?.categories ?? [];
  const kindOf = (categoryId: string | null) => cats.find((c) => c.id === categoryId)?.kind ?? "other";
  const count = (pred: (categoryId: string | null) => boolean) => left.filter((i) => pred(i.categoryId)).length;
  const valid = new Set(cats.map((c) => c.id));
  const uncategorized = count((id) => !id || !valid.has(id));
  const filtered = !!(query.aisle || query.kind);

  const row = (key: string, active: boolean, icon: ReactNode, label: string, n: number, onClick: () => void, title?: string) => (
    <button key={key} className={`sidebar-row${active ? " active" : ""}`} onClick={onClick} title={title}>
      {icon}
      <span className="row-label">{label}</span>
      <span className="row-meta">{list ? n || "" : ""}</span>
    </button>
  );

  return (
    <>
      <nav className="sidebar-nav">
        {row("all", !filtered, <ShoppingBasket />, t("allItems"), left.length, () => setQuery({ aisle: undefined, kind: undefined }))}
        {row("food", query.kind === "food", <Apple />, t("food"), count((id) => kindOf(id) === "food"), () => setQuery({ kind: "food", aisle: undefined }))}
        {row("household", query.kind === "household", <House />, t("household"), count((id) => kindOf(id) === "household"), () => setQuery({ kind: "household", aisle: undefined }))}
      </nav>

      <div className="sidebar-scroll">
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("lists")}</div>
          {lists.map((l) =>
            row(
              `list-${l.id}`,
              l.id === currentList?.id,
              l.members.length > 1 ? <Users /> : <ListIcon />,
              l.name,
              (state?.items ?? []).filter((i) => i.listId === l.id && !i.checked).length,
              () => {
                setCurrentList(l.id);
                if (filtered) setQuery({ aisle: undefined, kind: undefined });
              },
              l.members.length > 1 ? t("sharedWithNames", { names: l.members.map((m) => m.name).join(", ") }) : l.name,
            ),
          )}
          <button className="sidebar-row add-row" onClick={() => editList(null)}>
            <Plus />
            <span className="row-label">{t("newList")}</span>
          </button>
        </div>
        <div className="sidebar-group">
          <div className="sidebar-group-title">{t("aisles")}</div>
          {cats.map((c) =>
            row(c.id, query.aisle === c.id, <span className="row-emoji">{c.emoji || "•"}</span>, c.name, count((id) => id === c.id), () => setQuery({ aisle: c.id, kind: undefined }), c.name),
          )}
          {uncategorized > 0 && row("none", query.aisle === "none", <span className="row-emoji">📦</span>, t("noAisle"), uncategorized, () => setQuery({ aisle: "none", kind: undefined }))}
        </div>
      </div>
    </>
  );
}
