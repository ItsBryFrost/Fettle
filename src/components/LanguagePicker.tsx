import { LANGUAGES, type Lang } from "../lib/i18n.ts";

/** Flags drawn small and flat, the same ones the website uses. */
export function Flag({ lang }: { lang: Lang }) {
  return (
    <span className="flag" aria-hidden>
      {lang === "en" && (
        <svg viewBox="0 0 20 14">
          <rect width="20" height="14" fill="#b22234" />
          <path d="M0 1.6h20M0 3.7h20M0 5.9h20M0 8.1h20M0 10.3h20M0 12.4h20" stroke="#fff" strokeWidth="1.08" />
          <rect width="9" height="7.5" fill="#3c3b6e" />
        </svg>
      )}
      {lang === "pt" && (
        <svg viewBox="0 0 20 14">
          <rect width="20" height="14" fill="#009c3b" />
          <path d="M10 1.6 18 7l-8 5.4L2 7z" fill="#ffdf00" />
          <circle cx="10" cy="7" r="3.1" fill="#002776" />
          <path d="M7.1 6.3c2-.5 4-.2 5.8.9" stroke="#fff" strokeWidth=".5" fill="none" />
        </svg>
      )}
      {lang === "es" && (
        <svg viewBox="0 0 20 14">
          <rect width="20" height="14" fill="#aa151b" />
          <rect y="3.5" width="20" height="7" fill="#f1bf00" />
        </svg>
      )}
    </span>
  );
}

/** English / Português / Español, each with its flag. */
export function LanguagePicker({ value, onChange, label }: { value: Lang; onChange: (lang: Lang) => void; label: string }) {
  return (
    <div className="lang-picker" role="radiogroup" aria-label={label}>
      {LANGUAGES.map((l) => (
        <button
          key={l.code}
          type="button"
          role="radio"
          aria-checked={value === l.code}
          lang={l.code === "pt" ? "pt-BR" : l.code}
          className="lang-option"
          onClick={() => onChange(l.code)}
        >
          <Flag lang={l.code} />
          {l.name}
        </button>
      ))}
    </div>
  );
}
