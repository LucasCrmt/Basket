// Settings → Aisles: the groups of the list, in the order you walk through your shop.
// Changing them needs the network (they're shared by the household).

import { useState } from "react";
import { api, type Category } from "../../lib/api";
import { useApp } from "../../lib/app";
import { useSettings } from "../../lib/settings";
import { sync } from "../../lib/store";
import { ConfirmDialog, useToast } from "../common";
import { ChevronDown, ChevronUp, Plus, Trash } from "../icons";
import { PageHeader } from "./common";

const KINDS: Category["kind"][] = ["food", "household", "other"];

export function AislesPage() {
  const { t } = useSettings();
  const { list } = useApp();
  const toast = useToast();
  const [deleting, setDeleting] = useState<Category | null>(null);
  const [name, setName] = useState("");
  const cats = list?.categories ?? [];
  const kindLabel = (k: Category["kind"]) => (k === "food" ? t("food") : k === "household" ? t("household") : t("otherKind"));

  const run = async (path: string, init: { method?: string; body?: unknown }) => {
    try {
      await api(path, init);
      await sync();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const move = (i: number, by: number) => {
    const order = cats.map((c) => c.id);
    const [id] = order.splice(i, 1);
    order.splice(i + by, 0, id);
    void run("/app/categories/order", { method: "PUT", body: { order } });
  };

  return (
    <>
      <PageHeader title={t("aisles")} hint={t("aislesHint")} />
      <section>
        <div className="settings-list aisle-list">
          {cats.map((c, i) => (
            <div key={c.id} className="settings-list-row aisle-edit">
              <input
                className="text-field aisle-emoji-field"
                defaultValue={c.emoji}
                aria-label={t("emoji")}
                maxLength={8}
                onBlur={(e) => e.target.value !== c.emoji && void run(`/app/categories/${c.id}`, { method: "PATCH", body: { emoji: e.target.value } })}
              />
              <input
                className="text-field aisle-name-field"
                defaultValue={c.name}
                aria-label={t("name")}
                maxLength={60}
                onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && void run(`/app/categories/${c.id}`, { method: "PATCH", body: { name: e.target.value } })}
              />
              <select value={c.kind} aria-label={t("kind")} onChange={(e) => void run(`/app/categories/${c.id}`, { method: "PATCH", body: { kind: e.target.value } })}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {kindLabel(k)}
                  </option>
                ))}
              </select>
              <button className="icon-button small" aria-label={t("moveUp")} title={t("moveUp")} disabled={i === 0} onClick={() => move(i, -1)}>
                <ChevronUp size={14} />
              </button>
              <button className="icon-button small" aria-label={t("moveDown")} title={t("moveDown")} disabled={i === cats.length - 1} onClick={() => move(i, 1)}>
                <ChevronDown size={14} />
              </button>
              <button className="icon-button small" aria-label={t("deleteAisle")} title={t("deleteAisle")} onClick={() => setDeleting(c)}>
                <Trash size={14} />
              </button>
            </div>
          ))}
        </div>
        <form
          className="inline-form"
          style={{ marginTop: 12 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void run("/app/categories", { body: { name } }).then(() => setName(""));
          }}
        >
          <input className="text-field" value={name} maxLength={60} placeholder={t("newAisle")} onChange={(e) => setName(e.target.value)} />
          <button className="text-button" disabled={!name.trim()}>
            <Plus size={14} />
            {t("add")}
          </button>
        </form>
      </section>
      {deleting && (
        <ConfirmDialog
          title={t("deleteAisle")}
          text={t("deleteAisleConfirm", { name: deleting.name })}
          action={t("delete")}
          onConfirm={() => run(`/app/categories/${deleting.id}`, { method: "DELETE" })}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
