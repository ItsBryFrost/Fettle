// The patch notes in website/changelog.json, used by the app and the website. Finished work waits in `next`.
// `npm version` runs this, which turns `next` into the release. No release without patch notes: it fails if there are none.
// `node scripts/patch-notes.mjs --check` only checks that the version in package.json has its notes, and `--print` writes
// them out in English.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FILE = "website/changelog.json";

/** What's wrong with these changes, or null. */
export function problem(changes) {
  if (!changes?.length) return "there are no changes";
  for (const change of changes)
    for (const field of ["title", "text"])
      for (const lang of ["en", "pt", "es"])
        if (!change[field]?.[lang]?.trim()) return `"${change.title?.en}" is missing its ${field} in "${lang}"`;
  return null;
}

export function release({ next, releases }, version, date) {
  if (releases.some((r) => r.version === version)) throw new Error(`${version} already has patch notes`);
  const wrong = problem(next);
  if (wrong) throw new Error(wrong);
  return { next: [], releases: [{ version, date, changes: next }, ...releases] };
}

export function check({ releases }, version) {
  if (releases[0]?.version !== version) throw new Error(`${version} isn't the newest release in ${FILE}`);
  const wrong = problem(releases[0].changes);
  if (wrong) throw new Error(wrong);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const changelog = JSON.parse(readFileSync(FILE, "utf8"));
  if (process.argv.includes("--print")) {
    for (const c of changelog.releases[0].changes) console.log(`- **${c.title.en}.** ${c.text.en}`);
    process.exit();
  }
  try {
    if (process.argv.includes("--check")) check(changelog, version);
    else writeFileSync(FILE, JSON.stringify(release(changelog, version, new Date().toISOString().slice(0, 10)), null, 2) + "\n");
    console.log(`Patch notes for ${version} are ready`);
  } catch (e) {
    console.error(`No release without patch notes: ${e.message}`);
    process.exit(1);
  }
}
