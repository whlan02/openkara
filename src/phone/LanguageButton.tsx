import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe } from "lucide-react";
import { SUPPORTED_LANGUAGES } from "@/lib/i18n";
import { chooseLanguage, storedChoice } from "./language";

/** A globe that opens the system picker. */
export function LanguageButton() {
  const { t } = useTranslation();
  const [choice, setChoice] = useState(storedChoice);
  return (
    <label className="relative flex size-9 shrink-0 items-center justify-center rounded-full text-[var(--color-text-dim)] active:bg-[var(--color-ghost-hover)]">
      <Globe aria-hidden="true" className="size-5" />
      <select
        aria-label={t("phone.language")}
        value={choice}
        onChange={(event) => {
          chooseLanguage(event.target.value);
          setChoice(event.target.value);
        }}
        className="absolute inset-0 appearance-none text-[16px] opacity-0"
      >
        <option value="">{t("phone.followComputer")}</option>
        {SUPPORTED_LANGUAGES.map(({ code, nameKey }) => (
          <option key={code} value={code}>
            {t(nameKey)}
          </option>
        ))}
      </select>
    </label>
  );
}
