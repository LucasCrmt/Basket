// The top bar, laid out like Cooking's and Calendar's: title on the left; the page's actions,
// the primary action and the account menu on the right.

import { useRef, useState, type ReactNode } from "react";
import { useApp } from "../lib/app";
import { useSettings } from "../lib/settings";
import { Dropdown as Floating } from "./pickers";
import { Download, PanelLeft } from "./icons";

interface Props {
  title: ReactNode;
  loading?: boolean;
  children?: ReactNode;
}

export function Toolbar({ title, loading, children }: Props) {
  const { t } = useSettings();
  const { sidebarVisible, toggleSidebar, openImport } = useApp();
  return (
    <header className="toolbar">
      {!sidebarVisible && (
        <button className="icon-button" title={`${t("toggleSidebar")} (Ctrl+B)`} aria-label={t("toggleSidebar")} onClick={toggleSidebar}>
          <PanelLeft />
        </button>
      )}
      <h1 className="toolbar-title">{title}</h1>
      {loading && <span className="spinner" aria-label={t("loading")} />}
      <div className="toolbar-spacer" />
      {children}
      <button className="text-button" title={`${t("importText")} (I)`} onClick={() => openImport()}>
        <Download size={15} />
        <span className="hide-mobile">{t("import")}</span>
      </button>
      <AccountMenu />
    </header>
  );
}

function AccountMenu() {
  const { t } = useSettings();
  const { me, openSettings, signOut } = useApp();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <div className="menu-anchor">
      <button ref={anchor} className="avatar" title={me.email ?? me.id} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        {(me.name.trim()[0] ?? "?").toUpperCase()}
      </button>
      {open && (
        <Floating anchor={anchor} onClose={() => setOpen(false)} className="menu-floating">
          <div className="menu" role="menu">
            <div className="menu-label">{me.email ?? me.id}</div>
            <button
              onClick={() => {
                setOpen(false);
                openSettings("profile");
              }}
            >
              <span>{t("settings")}</span>
              <span className="keys">
                <kbd>Ctrl</kbd> <kbd>,</kbd>
              </span>
            </button>
            <button onClick={signOut}>{t("signOut")}</button>
          </div>
        </Floating>
      )}
    </div>
  );
}
