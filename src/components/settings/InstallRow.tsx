// "Install the app": the browser's own prompt where there is one (Chrome, Edge, Android), and how
// to do it by hand elsewhere (Safari on iPhone: Share → Add to Home Screen).

import { useEffect, useState } from "react";
import { useSettings } from "../../lib/settings";
import { Smartphone } from "../icons";
import { Row } from "./common";

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferred: InstallPrompt | null = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e as InstallPrompt;
});

const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;

export function InstallRow() {
  const { t } = useSettings();
  const [prompt, setPrompt] = useState(deferred);
  const [installed, setInstalled] = useState(standalone);

  useEffect(() => {
    const onPrompt = () => setPrompt(deferred);
    const onInstalled = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return (
    <Row label={t("installApp")} hint={t("installHint")}>
      {installed ? (
        <span className="badge good">{t("installed")}</span>
      ) : (
        prompt && (
          <button
            className="primary-button"
            onClick={async () => {
              await prompt.prompt();
              const { outcome } = await prompt.userChoice;
              if (outcome === "accepted") setInstalled(true);
              deferred = null;
              setPrompt(null);
            }}
          >
            <Smartphone size={14} />
            {t("install")}
          </button>
        )
      )}
    </Row>
  );
}
