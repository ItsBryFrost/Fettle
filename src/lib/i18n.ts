import { useSyncExternalStore } from "react";
import { STRINGS, type StringKey } from "./strings.ts";

export type Lang = "en" | "pt" | "es";

/** Offered languages, each in its own language. */
export const LANGUAGES: { code: Lang; name: string }[] = [
  { code: "en", name: "English" },
  { code: "pt", name: "Português" },
  { code: "es", name: "Español" },
];

const INDEX: Record<Lang, 0 | 1 | 2> = { en: 0, pt: 1, es: 2 };
const LOCALE: Record<Lang, string> = { en: "en-US", pt: "pt-BR", es: "es" };

/** Windows' display language, when the user hasn't picked one. */
export function systemLanguage(): Lang {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const code = tag.slice(0, 2).toLowerCase();
    if (code === "pt" || code === "es" || code === "en") return code;
  }
  return "en";
}

let current: Lang = systemLanguage();
const listeners = new Set<() => void>();

export function getLanguage(): Lang {
  return current;
}

export function setLanguage(lang: Lang) {
  if (lang === current) return;
  current = lang;
  document.documentElement.lang = LOCALE[lang];
  listeners.forEach((fn) => fn());
}

/** Re-render when the language changes. Call it once near the top of the tree. */
export function useLanguage(): Lang {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
}

/** The locale for dates and numbers ("pt-BR"). */
export function locale(): string {
  return LOCALE[current];
}

type Vars = Record<string, string | number>;

function fill(text: string, vars?: Vars) {
  return vars ? text.replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all)) : text;
}

/** The phrase for `key` in the current language. */
export function t(key: StringKey, vars?: Vars): string {
  return fill(STRINGS[key][INDEX[current]], vars);
}

/** A phrase with a count: picks the singular or plural form, and fills in `{n}`. */
export function tn(key: StringKey, n: number, vars?: Vars): string {
  const [one, other] = STRINGS[key][INDEX[current]].split("|");
  const form = other !== undefined && new Intl.PluralRules(LOCALE[current]).select(n) !== "one" ? other : one;
  return fill(form, { n, ...vars });
}

/** "segunda-feira" -> "Segunda-feira", for the start of a sentence. */
export function capitalize(text: string): string {
  return text.charAt(0).toLocaleUpperCase(LOCALE[current]) + text.slice(1);
}
