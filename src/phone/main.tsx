import React from "react";
import ReactDOM from "react-dom/client";
import i18next, { resolveAppLanguage } from "@/lib/i18n";
import { createBrowserPlatform, PlatformProvider } from "@/platform";
import { PhoneApp } from "./PhoneApp";
import "@/styles/globals.css";

/** Streaming art keys load from the phone server instead of `source-art:`. */
const platform = {
  ...createBrowserPlatform(),
  resolveFileSrc: (key: string) => `/art/${encodeURIComponent(key)}`,
};

void i18next.changeLanguage(resolveAppLanguage(null));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <PlatformProvider platform={platform}>
      <PhoneApp />
    </PlatformProvider>
  </React.StrictMode>,
);
