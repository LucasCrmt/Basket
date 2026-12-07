// A list's settings: its name and who shares it (its owner chooses), or leaving it. Also creating one.
// Unlike items, lists are only created and shared online: the server checks who may see what.

import { useState } from "react";
import { api, type Person, type ShoppingList } from "../lib/api";
import { useApp } from "../lib/app";
import { useApi } from "../lib/hooks";
import { useSettings } from "../lib/settings";
import { sync } from "../lib/store";
import { Avatar, ConfirmDialog, Dialog } from "./common";
import { LogOut, Trash } from "./icons";

export function ListDialog({ list, onClose }: { list: ShoppingList | null; onClose: () => void }) {
  const { t } = useSettings();
  const { me, setCurrentList } = useApp();
  const people = useApi<Person[]>("/app/people");
  const owner = !list || !list.ownerId || list.ownerId === me.id;
  const [name, setName] = useState(list?.name ?? "");
  const [members, setMembers] = useState<Set<string>>(() => new Set((list?.members ?? []).map((m) => m.id).filter((id) => id !== me.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"delete" | "leave" | null>(null);

  const others = (people.data ?? []).filter((p) => p.id !== me.id);
  const ownerName = list?.members.find((m) => m.id === list.ownerId)?.name;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await sync();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const toggle = (id: string) =>
    setMembers((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (confirm) {
    return confirm === "delete" ? (
      <ConfirmDialog
        title={t("deleteList")}
        text={t("deleteListText", { name: list!.name })}
        action={t("deleteList")}
        onConfirm={async () => {
          await api(`/app/lists/${encodeURIComponent(list!.id)}`, { method: "DELETE" });
          await sync();
          onClose();
        }}
        onClose={() => setConfirm(null)}
      />
    ) : (
      <ConfirmDialog
        title={t("leaveList")}
        text={t("leaveListText", { name: list!.name })}
        action={t("leaveList")}
        onConfirm={async () => {
          await api(`/app/lists/${encodeURIComponent(list!.id)}/leave`, { method: "POST" });
          await sync();
          onClose();
        }}
        onClose={() => setConfirm(null)}
      />
    );
  }

  return (
    <Dialog title={list ? t("listSettings") : t("newList")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!owner || !name.trim()) return;
          void run(async () => {
            const body = { name: name.trim(), members: [...members] };
            if (list) await api(`/app/lists/${encodeURIComponent(list.id)}`, { method: "PATCH", body });
            else setCurrentList((await api<{ id: string }>("/app/lists", { body })).id);
          });
        }}
      >
        <label className="field">
          {t("listName")}
          <input
            className="text-field"
            value={name}
            maxLength={60}
            placeholder={t("listNamePlaceholder")}
            disabled={!owner}
            onChange={(e) => setName(e.target.value)}
            autoFocus={!list}
          />
        </label>

        <div className="field">
          <span>{t("sharedWith")}</span>
          {owner ? (
            <>
              <p className="small muted">{t("sharedWithHint")}</p>
              {people.error ? (
                <p className="error-text">{t("offlineLists")}</p>
              ) : !people.data ? (
                <p className="small muted">{t("loading")}</p>
              ) : others.length === 0 ? (
                <p className="small muted">{t("noOneElse")}</p>
              ) : (
                <ul className="member-list">
                  {others.map((p) => (
                    <li key={p.id}>
                      <label className="member-row">
                        <input type="checkbox" checked={members.has(p.id)} onChange={() => toggle(p.id)} />
                        <Avatar name={p.name} size={24} />
                        <span className="member-name">{p.name}</span>
                        {p.name !== p.id && <span className="small muted">{p.id}</span>}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
            <>
              <ul className="member-list">
                {list!.members.map((m) => (
                  <li key={m.id} className="member-row">
                    <Avatar name={m.name} size={24} />
                    <span className="member-name">{m.id === me.id ? t("you") : m.name}</span>
                    {m.id === list!.ownerId && <span className="small muted">{t("listOwner")}</span>}
                  </li>
                ))}
              </ul>
              {ownerName && <p className="small muted">{t("onlyOwnerShares", { name: ownerName })}</p>}
            </>
          )}
        </div>

        {error && <p className="error-text">{error}</p>}
        <div className="dialog-actions">
          {list &&
            (owner ? (
              <button type="button" className="text-button danger" style={{ marginRight: "auto" }} onClick={() => setConfirm("delete")}>
                <Trash size={14} />
                {t("deleteList")}
              </button>
            ) : (
              <button type="button" className="text-button danger" style={{ marginRight: "auto" }} onClick={() => setConfirm("leave")}>
                <LogOut size={14} />
                {t("leaveList")}
              </button>
            ))}
          <button type="button" className="text-button" onClick={onClose}>
            {owner ? t("cancel") : t("close")}
          </button>
          {owner && (
            <button className="primary-button" disabled={busy || !name.trim()}>
              {list ? t("save") : t("createList")}
            </button>
          )}
        </div>
      </form>
    </Dialog>
  );
}
