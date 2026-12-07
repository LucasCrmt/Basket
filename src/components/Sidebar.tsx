import { useRef, type CSSProperties, type ReactNode } from "react";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Apple, Download, House, ListIcon, PanelLeft, Plus, Search, ShoppingBasket, Users } from "./icons";

const MIN_W = 200;
const MAX_W = 480;
const DEFAULT_W = 248;

/** Same layout as Cooking's, Calendar's and Notes' sidebars: toggle on top, then the views, then the aisles. */
export function Sidebar() {
  const { t, settings } = useSettings();
  const { list, state, lists, currentList, setCurrentList, editList, query, setQuery, toggleSidebar, openImport } = useApp();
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
    <aside className="sidebar" style={{ "--sidebar-w": `${settings.sidebarWidth}px` } as CSSProperties}>
      <ResizeHandle />
      <div className="sidebar-top">
        <button className="icon-button" title={`${t("toggleSidebar")} (Ctrl+B)`} aria-label={t("toggleSidebar")} onClick={toggleSidebar}>
          <PanelLeft />
        </button>
        <div className="toolbar-spacer" />
        <button className="icon-button" title={`${t("importText")} (I)`} aria-label={t("importText")} onClick={() => openImport()}>
          <Download />
        </button>
        <button className="icon-button" title={t("search")} aria-label={t("search")} onClick={() => setQuery({ q: query.q ?? "" }, true)}>
          <Search />
        </button>
      </div>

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
    </aside>
  );
}

/** Drag the right edge to resize; double-click to reset. */
function ResizeHandle() {
  const { update } = useSettings();
  const drag = useRef<{ x: number; w: number; aside: HTMLElement } | null>(null);
  const clamp = (w: number) => Math.round(Math.min(MAX_W, Math.max(MIN_W, w)));
  return (
    <div
      className="sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const aside = e.currentTarget.parentElement!;
        drag.current = { x: e.clientX, w: aside.getBoundingClientRect().width, aside };
        e.currentTarget.setPointerCapture(e.pointerId);
        document.documentElement.classList.add("resizing-sidebar");
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (d) d.aside.style.setProperty("--sidebar-w", `${clamp(d.w + e.clientX - d.x)}px`);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        document.documentElement.classList.remove("resizing-sidebar");
        update({ sidebarWidth: clamp(d.w + e.clientX - d.x) });
      }}
      onDoubleClick={() => update({ sidebarWidth: DEFAULT_W })}
    />
  );
}
