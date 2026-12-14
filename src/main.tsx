import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "@paulbayfield/ui/styles.css";
import "./basket.css";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// The service worker keeps the app itself on the phone, so it opens without network (the list
// is kept by the app, see lib/store.ts). Not in development: Vite serves changing files.
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
