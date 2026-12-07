import { useEffect, useRef } from "react";
import changelog from "../../website/changelog.json";
import { date } from "../lib/format.ts";
import { getLanguage, t } from "../lib/i18n.ts";
import type { Change, Release } from "../lib/notes.ts";

const { next, releases } = changelog as { next: Change[]; releases: Release[] };

/** Newest first. What isn't released yet only shows in copies built before the release. */
export function PatchNotesView({ onBack }: { onBack: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => back.current?.focus(), []);
  return (
    <div className="settings notes">
      <button ref={back} className="btn" onClick={onBack}>{t("notes.back")}</button>
      <h1>{t("notes.title")}</h1>
      {next.length > 0 && <Changes title={t("notes.next")} changes={next} />}
      {releases.map((r) => <Changes key={r.version} title={r.version} when={date(r.date)} changes={r.changes} />)}
    </div>
  );
}

function Changes({ title, when, changes }: { title: string; when?: string; changes: Change[] }) {
  return (
    <section>
      <div>
        <h2>{title}</h2>
        {when && <p>{when}</p>}
      </div>
      <ChangeList changes={changes} />
    </section>
  );
}

export function ChangeList({ changes }: { changes: Change[] }) {
  const lang = getLanguage();
  return (
    <div className="changes">
      {changes.map((c) => (
        <article key={c.title.en}>
          <h3>{c.title[lang]}</h3>
          <p>{c.text[lang]}</p>
        </article>
      ))}
    </div>
  );
}
