// Editing one item: name, quantity, note, aisle; or removing it.

import { useState } from "react";
import type { Item } from "../lib/api";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { change } from "../lib/store";
import { Dialog } from "./common";
import { Trash } from "./icons";

export function ItemDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { t } = useSettings();
  const { list, lists } = useApp();
  const [listId, setListId] = useState(item.listId);
  const [name, setName] = useState(item.name);
  const [quantity, setQuantity] = useState(item.quantity);
  const [note, setNote] = useState(item.note);
  const [categoryId, setCategoryId] = useState(item.categoryId ?? "");

  return (
    <Dialog title={t("editItem")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          change({
            op: "update",
            id: item.id,
            name: name.trim(),
            quantity: quantity.trim(),
            note: note.trim(),
            categoryId: categoryId || null,
            ...(listId !== item.listId ? { listId } : {}),
          });
          onClose();
        }}
      >
        <label className="field">
          {t("name")}
          <input className="text-field" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <div className="field-row">
          <label className="field">
            {t("quantity")}
            <input className="text-field" value={quantity} maxLength={80} placeholder={t("quantityPlaceholder")} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <label className="field">
            {t("aisle")}
            <select className="text-field" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              {(list?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.emoji} {c.name}
                </option>
              ))}
              <option value="">{t("noAisle")}</option>
            </select>
          </label>
        </div>
        <label className="field">
          {t("note")}
          <input className="text-field" value={note} maxLength={300} placeholder={t("notePlaceholder")} onChange={(e) => setNote(e.target.value)} />
        </label>
        {lists.length > 1 && (
          <label className="field">
            {t("list")}
            <select className="text-field" value={listId} onChange={(e) => setListId(e.target.value)}>
              {lists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {item.recipes.length > 0 && <p className="small muted">{t("forRecipes", { names: item.recipes.join(", ") })}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="text-button danger"
            style={{ marginRight: "auto" }}
            onClick={() => {
              change({ op: "delete", ids: [item.id] });
              onClose();
            }}
          >
            <Trash size={14} />
            {t("deleteItem")}
          </button>
          <button type="button" className="text-button" onClick={onClose}>
            {t("cancel")}
          </button>
          <button className="primary-button" disabled={!name.trim()}>
            {t("save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
