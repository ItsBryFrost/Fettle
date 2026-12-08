import { date } from "../lib/format.ts";
import { getLanguage, LANGUAGES, t } from "../lib/i18n.ts";
import { TERMS, TERMS_DATE, TERMS_VERSION } from "../lib/terms.ts";

/** The whole text, in the language of the screen. It scrolls on its own. */
export function Terms() {
  const lang = LANGUAGES.findIndex((l) => l.code === getLanguage());
  return (
    <div className="terms" tabIndex={0} role="document" aria-label={t("terms.name")}>
      <p className="small">{t("terms.from", { v: TERMS_VERSION, date: date(TERMS_DATE) })}</p>
      {TERMS.map((s) => (
        <section key={s.title[0]}>
          <h2>{s.title[lang]}</h2>
          {s.text?.map((p) => <p key={p[0]}>{p[lang]}</p>)}
          {s.list && <ul>{s.list.map((p) => <li key={p[0]}>{p[lang]}</li>)}</ul>}
        </section>
      ))}
    </div>
  );
}
