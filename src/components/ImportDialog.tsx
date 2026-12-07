// Adding several items at once: the ingredients Cooking sent, or a pasted list. Each line is read
// into a product and a quantity, given its aisle, and can be left out before adding.

import { useMemo, useState } from "react";
import type { ListState } from "../lib/api";
import { useApp, type ImportRequest } from "../lib/app";
import { forgetIncomingImport } from "../lib/incoming";
import { addItems, knownMap } from "../lib/list";
import { guessCategory, nameKey, parseLine } from "../lib/parse";
import { useSettings } from "../lib/settings";
import { Dialog, useToast } from "./common";
import { ExternalLink } from "./icons";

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
  const { list, server } = useApp();
  const toast = useToast();
  const [text, setText] = useState("");
  const [lines, setLines] = useState(request.lines);
  const [recipe, setRecipe] = useState(request.title ?? "");

  const close = () => {
    forgetIncomingImport();
    onClose();
  };

  if (!list) return null;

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
      recipe={recipe}
      setRecipe={setRecipe}
      onBack={request.lines.length ? undefined : () => setLines([])}
      onClose={close}
      onAdded={(n) => {
        toast(t("importedToast", { n }));
        close();
      }}
    />
  );
}

function Review({
  request,
  lines,
  list,
  recipe,
  setRecipe,
  onBack,
  onClose,
  onAdded,
}: {
  request: ImportRequest;
  lines: string[];
  list: ListState;
  recipe: string;
  setRecipe: (r: string) => void;
  onBack?: () => void;
  onClose: () => void;
  onAdded: (n: number) => void;
}) {
  const { t } = useSettings();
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
        onSubmit={(e) => {
          e.preventDefault();
          addItems(
            list,
            selected.map((r) => ({ name: r.name.trim(), quantity: r.quantity.trim(), note: r.note.trim(), categoryId: r.categoryId, recipe: recipe.trim() || undefined })),
          );
          onAdded(selected.length);
        }}
      >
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
          <button className="primary-button" disabled={selected.length === 0 || selected.some((r) => !r.name.trim())}>
            {t("addSelected", { n: selected.length })}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
