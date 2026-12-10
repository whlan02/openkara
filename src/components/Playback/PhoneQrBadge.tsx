import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBackend } from "@/lib/backend";

const POLL_MS = 3000;

/**
 * The Phone Remote pairing code in a corner of the stage, so guests can pick
 * songs while someone sings. Empty while Phone Remote is off. It asks the host
 * directly because the audience window has its own stores.
 */
export function PhoneQrBadge({ large = false }: { large?: boolean }) {
  const { t } = useTranslation();
  const { phoneRemote } = useBackend();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const read = () =>
      void Promise.resolve()
        .then(() => phoneRemote.getState())
        .then((state) => {
          if (!cancelled) {
            setUrl(state?.enabled ? (state.urls[0] ?? null) : null);
          }
        })
        .catch(() => undefined);
    read();
    const timer = setInterval(read, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [phoneRemote]);

  if (!url) return null;
  const label = t("lyrics.scanToRequest");
  return (
    <div className="pointer-events-none absolute bottom-4 left-4 z-20 flex flex-col items-center gap-1.5">
      <div className="rounded-lg bg-white p-1.5">
        <QRCodeSVG
          value={url}
          size={large ? 128 : 80}
          level="M"
          title={label}
        />
      </div>
      <span
        className={`font-medium text-white [text-shadow:0_1px_4px_rgb(0_0_0/0.9)] ${
          large ? "text-[16px]" : "text-[12px]"
        }`}
      >
        {label}
      </span>
    </div>
  );
}
