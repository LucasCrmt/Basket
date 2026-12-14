// Basket's settings: the shared pages from @paulbayfield/ui with Basket's rows in them, plus Aisles,
// and for admins Users. And Basket's own shortcuts, listed with the shared ones.

import {
  AboutPage,
  Info,
  Keyboard,
  PreferencesPage,
  ProfilePage,
  SecurityPage,
  ShortcutsPage,
  Shield,
  Sliders,
  Tag,
  UserIcon,
  Users,
  type AppShortcut,
  type SettingsGroup,
} from "@paulbayfield/ui";
import type { AppContextValue } from "../../lib/app";
import { useSettings } from "../../lib/settings";
import { BasketPreferences } from "./AccountPages";
import { AislesPage } from "./AislesPage";
import { UsersPage } from "./AdminPages";

export function useShortcuts(actions: { add?: () => void; import?: () => void }): AppShortcut[] {
  const { t } = useSettings();
  return [
    { keys: ["N"], label: t("scAdd"), key: "n", run: actions.add, enabled: !!actions.add },
    { keys: ["I"], label: t("scImport"), key: "i", run: actions.import, enabled: !!actions.import },
  ];
}

export function useSettingsPages({ me, server }: AppContextValue, shortcuts: AppShortcut[]): SettingsGroup[] {
  const { t } = useSettings();
  const provider = server?.oidc?.name;
  return [
    {
      label: t("settings"),
      items: [
        { id: "profile", label: t("profile"), icon: <UserIcon />, render: () => <ProfilePage provider={provider} /> },
        {
          id: "preferences",
          label: t("preferences"),
          icon: <Sliders />,
          render: () => (
            <PreferencesPage appName={t("appName")}>
              <BasketPreferences />
            </PreferencesPage>
          ),
        },
        { id: "aisles", label: t("aisles"), icon: <Tag />, render: () => <AislesPage /> },
        { id: "security", label: t("security"), icon: <Shield />, render: () => <SecurityPage provider={provider} /> },
      ],
    },
    {
      label: t("appName"),
      items: [
        { id: "shortcuts", label: t("shortcuts"), icon: <Keyboard />, render: () => <ShortcutsPage shortcuts={shortcuts} /> },
        ...(me.isAdmin ? [{ id: "users", label: t("users"), icon: <Users />, render: () => <UsersPage /> }] : []),
        { id: "about", label: t("about"), icon: <Info />, render: () => <AboutPage appName={t("appName")} description={t("aboutText")} repo="LucasCrmt/basket" /> },
      ],
    },
  ];
}
