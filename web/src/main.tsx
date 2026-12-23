import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/marcellus/latin-400.css";
import "./styles/base.css";
import "./styles/left.css";
import "./styles/scout.css";
import "./styles/draft.css";
import "./styles/sheet.css";
import "./styles/drill.css";
import "./styles/proof.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Offline support is a bonus: some embedded frames refuse even to mention service workers.
try {
  if (import.meta.env.PROD) navigator.serviceWorker?.register("./sw.js").catch(() => undefined);
} catch {
  /* carry on online */
}
