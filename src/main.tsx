import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app/App";
import "@/styles/global.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root element #root was not found");
}

// Suppress the WebView2 browser menu ("More tools", Inspect, ...); app menus handle contextmenu themselves.
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
});

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

const splash = document.getElementById("boot-splash");

// Keep the splash up long enough to avoid a flash, then fade it out.
requestAnimationFrame(() => {
  requestAnimationFrame(() => {
    window.setTimeout(() => {
      if (!splash) {
        return;
      }
      splash.classList.add("is-hidden");
      window.setTimeout(() => splash.remove(), 260);
    }, 300);
  });
});
