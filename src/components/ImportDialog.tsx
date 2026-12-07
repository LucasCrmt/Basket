// Adding several items at once: the ingredients Cooking sent, or a pasted list. Each line is read
// into a product and a quantity, given its aisle, and can be left out before adding.

import { useMemo, useState } from "react";
import { api, type ListState, type Person } from "../lib/api";
import { useApp, type ImportRequest } from "../lib/app";
import { forgetIncomingImport } from "../lib/incoming";
import { addItems, knownMap, scoped } from "../lib/list";
import { guessCategory, nameKey, parseLine } from "../lib/parse";
import { useApi } from "../lib/hooks";
import { useSettings } from "../lib/settings";
import { sync } from "../lib/store";
import { Avatar, Dialog, useToast } from "./common";
import { ExternalLink } from "./icons";

/** The list picker's "New list…" choice. */
const NEW_LIST = "\u0000new";

interface Row {
  line: string;
  /** A section heading of the recipe ("# Pour la pâte"): shown, never added. */
  heading: boolean;
  name: string;
  quantity: string;
  note: string;
  categoryId: string | null;
  selected: boolean;
}

function readRows(lines: string[], list: ListState): Row[] {
  const known = knownMap(list);
  return lines.map((line) => {
    const heading = /^#/.test(line);
    if (heading) return { line, heading, name: line.replace(/^#+\s*/, ""), quantity: "", note: "", categoryId: null, selected: false };
    const p = parseLine(line);
    return { line, heading, ...p, categoryId: guessCategory(p.name, list.categories, known), selected: true };
  });
}

export function ImportDialog({ request, onClose }: { request: ImportRequest; onClose: () => void }) {
  const { t } = useSettings();
  const { state, server, currentList, setCurrentList } = useApp();
  // The current list until another is picked (on a first visit, the lists arrive after the dialog opens).
  const [picked, setTarget] = useState<string | null>(null);
  const target = picked ?? currentList?.id ?? null;
  // A new list has no items yet: nothing to merge with.
  const list = useMemo(() => (state ? scoped(state, target === NEW_LIST ? null : target) : null), [state, target]);
  const toast = useToast();
  const [text, setText] = useState("");
  const [lines, setLines] = useState(request.lines);
  const [recipe, setRecipe] = useState(request.title ?? "");

  const close = () => {
    forgetIncomingImport();
    onClose();
  };

  if (!list || !target) return null;

  // Nothing yet: paste a list.
  if (lines.length === 0) {
    return (
      <Dialog title={t("importText")} onClose={close} wide>
        <form
          className="dialog-form"
          onSubmit={(e) => {
            e.preventDefault();
            setLines(text.split("\n").map((l) => l.trim()).filter(Boolean));
          }}
        >
          <p className="dialog-text">{t("importTextHint")}</p>
          <textarea className="text-field import-text" rows={8} value={text} placeholder={t("importTextPlaceholder")} onChange={(e) => setText(e.target.value)} autoFocus />
          {server?.cookingUrl && (
            <p className="small muted">
              {t("fromCookingHint")}{" "}
              <a className="link-button small" href={server.cookingUrl} target="_blank" rel="noopener">
                {t("openCooking")}
                <ExternalLink size={12} />
              </a>
            </p>
          )}
          <div className="dialog-actions">
            <button type="button" className="text-button" onClick={close}>
              {t("cancel")}
            </button>
            <button className="primary-button" disabled={!text.trim()}>
              {t("readList")}
            </button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Review
      request={request}
      lines={lines}
      list={list}
      target={target}
      setTarget={setTarget}
      recipe={recipe}
      setRecipe={setRecipe}
      onBack={request.lines.length ? undefined : () => setLines([])}
      onClose={close}
      onAdded={(n, listId) => {
        toast(t("importedToast", { n }));
        // Shows the list they went to.
        setCurrentList(listId);
        close();
      }}
    />
  );
}

function Review({
  request,
  lines,
  list,
  target,
  setTarget,
  recipe,
  setRecipe,
  onBack,
  onClose,
  onAdded,
}: {
  request: ImportRequest;
  lines: string[];
  list: ListState;
  target: string;
  setTarget: (id: string) => void;
  recipe: string;
  setRecipe: (r: string) => void;
  onBack?: () => void;
  onClose: () => void;
  onAdded: (n: number, listId: string) => void;
}) {
  const { t } = useSettings();
  const { lists, me } = useApp();
  const creating = target === NEW_LIST;
  // The new list is named after the recipe by default.
  const [newName, setNewName] = useState(request.title ?? "");
  const [members, setMembers] = useState<Set<string>>(new Set());
  const people = useApi<Person[]>(creating ? "/app/people" : null);
  const others = (people.data ?? []).filter((p) => p.id !== me.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = useMemo(() => readRows(lines, list), [lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const [rows, setRows] = useState(initial);
  const onList = useMemo(() => new Map(list.items.filter((i) => !i.checked).map((i) => [nameKey(i.name), i])), [list.items]);
  const items = rows.filter((r) => !r.heading);
  const selected = items.filter((r) => r.selected);
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Dialog title={request.title ? t("importFrom", { title: request.title }) : t("importTitle")} onClose={onClose} wide>
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          let listId = target;
          if (creating) {
            // Lists are created online; the items can then wait offline like any other.
            setBusy(true);
            setError(null);
            try {
              listId = (await api<{ id: string }>("/app/lists", { body: { name: newName.trim(), members: [...members] } })).id;
              await sync();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
              return;
            }
          }
          addItems(
            list,
            listId,
            selected.map((r) => ({ name: r.name.trim(), quantity: r.quantity.trim(), note: r.note.trim(), categoryId: r.categoryId, recipe: recipe.trim() || undefined })),
          );
          onAdded(selected.length, listId);
        }}
      >
        <label className="field">
          {t("addToList")}
          <select className="text-field" value={target} onChange={(e) => setTarget(e.target.value)}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.members.length > 1 ? ` · ${t("sharedCount", { n: l.members.length - 1 })}` : ""}
              </option>
            ))}
            <option value={NEW_LIST}>{t("newListOption")}</option>
          </select>
        </label>
        {creating && (
          <div className="new-list-box">
            <label className="field">
              {t("listName")}
              <input className="text-field" value={newName} maxLength={60} placeholder={t("listNamePlaceholder")} onChange={(e) => setNewName(e.target.value)} autoFocus />
            </label>
            {others.length > 0 && (
              <div className="field">
                <span>{t("sharedWith")}</span>
                <ul className="member-list">
                  {others.map((p) => (
                    <li key={p.id}>
                      <label className="member-row">
                        <input
                          type="checkbox"
                          checked={members.has(p.id)}
                          onChange={() =>
                            setMembers((s) => {
                              const next = new Set(s);
                              if (next.has(p.id)) next.delete(p.id);
                              else next.add(p.id);
                              return next;
                            })
                          }
                        />
                        <Avatar name={p.name} size={24} />
                        <span className="member-name">{p.name}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {people.error && <p className="small muted">{t("offlineLists")}</p>}
          </div>
        )}
        <div className="import-head">
          <span className="small muted">{t("selectedCount", { n: selected.length, total: items.length })}</span>
          <span className="toolbar-spacer" />
          <button type="button" className="link-button small" onClick={() => setRows((rs) => rs.map((r) => (r.heading ? r : { ...r, selected: true })))}>
            {t("selectAll")}
          </button>
          <button type="button" className="link-button small" onClick={() => setRows((rs) => rs.map((r) => ({ ...r, selected: false })))}>
            {t("selectNone")}
          </button>
        </div>
        <ul className="import-rows">
          {rows.map((r, i) =>
            r.heading ? (
              <li key={i} className="import-heading">
                {r.name}
              </li>
            ) : (
              <li key={i} className={`import-row${r.selected ? "" : " off"}`}>
                <input type="checkbox" checked={r.selected} aria-label={r.line} onChange={(e) => set(i, { selected: e.target.checked })} />
                <div className="import-fields">
                  <input className="text-field import-name" value={r.name} aria-label={t("name")} onChange={(e) => set(i, { name: e.target.value })} />
                  <input className="text-field import-qty" value={r.quantity} aria-label={t("quantity")} placeholder={t("quantity")} onChange={(e) => set(i, { quantity: e.target.value })} />
                  <select className="text-field import-aisle" value={r.categoryId ?? ""} aria-label={t("aisle")} onChange={(e) => set(i, { categoryId: e.target.value || null })}>
                    {list.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.emoji} {c.name}
                      </option>
                    ))}
                    <option value="">{t("noAisle")}</option>
                  </select>
                  {(r.note || onList.has(nameKey(r.name))) && (
                    <span className="import-hint small muted">
                      {[r.note, onList.has(nameKey(r.name)) && t("willMerge", { quantity: onList.get(nameKey(r.name))!.quantity || "✓" })].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </div>
              </li>
            ),
          )}
        </ul>
        <label className="field">
          {t("recipeName")}
          <input className="text-field" value={recipe} maxLength={120} placeholder={t("recipeNamePlaceholder")} onChange={(e) => setRecipe(e.target.value)} />
        </label>
        <div className="dialog-actions">
          {onBack && (
            <button type="button" className="text-button" style={{ marginRight: "auto" }} onClick={onBack}>
              {t("back")}
            </button>
          )}
          <button type="button" className="text-button" onClick={onClose}>
            {t("cancel")}
          </button>
          {error && <p className="error-text" style={{ marginRight: "auto" }}>{error}</p>}
          <button className="primary-button" disabled={busy || selected.length === 0 || selected.some((r) => !r.name.trim()) || (creating && !newName.trim())}>
            {t("addSelected", { n: selected.length })}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
