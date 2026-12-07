/** Patch notes, as in `website/changelog.json`. */
export type Text = { en: string; pt: string; es: string };
export type Change = { title: Text; text: Text };
export type Release = { version: string; date: string; changes: Change[] };

/** Whether version `a` is newer than `b`. Only plain numbers, like 1.10.0. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** Everything that changed since this version, also in the ones that were skipped. Newest first. */
export const changesSince = (releases: unknown, version: string): Change[] =>
  Array.isArray(releases) ? (releases as Release[]).filter((r) => isNewer(r.version, version)).flatMap((r) => r.changes) : [];
