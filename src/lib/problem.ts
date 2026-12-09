/** Where reports go. `src-tauri/src/problem.rs` only opens this page. */
const ISSUES = "https://github.com/ogabrielkrl/Fettle/issues/new?";

/** Windows doesn't open longer addresses reliably. */
const LONGEST = 2000;

export const reportText = (happened: string, details: string) =>
  [happened.trim(), details.trim() && `\`\`\`\n${details.trim()}\n\`\`\``].filter(Boolean).join("\n\n");

/** The page with the report already in it, or with `paste` when the report is too long for that. */
export function reportUrl(text: string, paste: string): { url: string; whole: boolean } {
  const url = ISSUES + new URLSearchParams({ body: text });
  return url.length <= LONGEST ? { url, whole: true } : { url: ISSUES + new URLSearchParams({ body: paste }), whole: false };
}
