import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserPlatform, PlatformProvider } from "@/platform";
import { applyLanguage } from "./language";
import { PhoneApp } from "./PhoneApp";
import "@/styles/globals.css";

/** Streaming art keys load from the phone server instead of `source-art:`. */
const platform = {
  ...createBrowserPlatform(),
  resolveFileSrc: (key: string) => `/art/${encodeURIComponent(key)}`,
};

applyLanguage();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <PlatformProvider platform={platform}>
      <PhoneApp />
    </PlatformProvider>
  </React.StrictMode>,
);
