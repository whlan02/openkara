import i18next, { resolveAppLanguage } from "@/lib/i18n";

const CHOICE_KEY = "openkara.phone.language";
let computerLanguage: string | null = null;

/** This phone's own pick, empty while it follows the computer. */
export function storedChoice(): string {
  return localStorage.getItem(CHOICE_KEY) ?? "";
}

/** The pick, else the computer's language, else the phone's own. */
export function applyLanguage() {
  const language = resolveAppLanguage(storedChoice() || computerLanguage);
  if (language !== i18next.language) void i18next.changeLanguage(language);
}

export function chooseLanguage(code: string) {
  localStorage.setItem(CHOICE_KEY, code);
  applyLanguage();
}

export function followComputerLanguage(language: string) {
  computerLanguage = language;
  applyLanguage();
}
