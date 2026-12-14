// Basket's rows in the shared Preferences page: what the list shows in the shop, and installing the app.

import { Row, Switch } from "@paulbayfield/ui";
import { useSettings } from "../../lib/settings";
import { InstallRow } from "./InstallRow";

export function BasketPreferences() {
  const { t, settings, update } = useSettings();
  return (
    <section className="settings-rows">
      <h3>{t("inTheShop")}</h3>
      <Row label={t("showChecked")} hint={t("showCheckedHint")}>
        <Switch checked={settings.showChecked} onChange={(showChecked) => update({ showChecked })} label={t("showChecked")} />
      </Row>
      <Row label={t("showDetails")} hint={t("showDetailsHint")}>
        <Switch checked={settings.showDetails} onChange={(showDetails) => update({ showDetails })} label={t("showDetails")} />
      </Row>
      <Row label={t("keepAwake")} hint={t("keepAwakeHint")}>
        <Switch checked={settings.keepAwake} onChange={(keepAwake) => update({ keepAwake })} label={t("keepAwake")} />
      </Row>
      <InstallRow />
    </section>
  );
}
