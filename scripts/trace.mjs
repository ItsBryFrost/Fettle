// Reads a report from Fettle Pulse: npm run trace -- "FettlePulse 2026-12-08 15-04-05.fettletrace" [--all]
// Shows where it came from, what went wrong and what led to it, and what a tester taught about a controller.
// `--all` shows every event. The format is in src-tauri/src/pulse.rs.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

/** More than any recording has. A report comes from someone else, so a small file mustn't become an endless one. */
const LARGEST = 512 * 1024 * 1024;

export function read(bytes) {
  const text = (bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes, { maxOutputLength: LARGEST }) : bytes).toString("utf8");
  return text.split("\n").flatMap((line) => {
    try {
      const e = JSON.parse(line);
      return typeof e?.t === "number" && typeof e.k === "string" ? [{ ...e, d: e.d ?? {} }] : [];
    } catch {
      return []; // the last line of one that was cut off
    }
  });
}

/** Nothing in a report may move the cursor or change the colors of the terminal. */
const plain = (v) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ");
const short = (v, n = 160) => (plain(v).length > n ? `${plain(v).slice(0, n)}…` : plain(v));
const clock = (ms) => [3600, 60, 1].map((s, i) => String(Math.floor(ms / 1000 / s) % (i ? 60 : 1000)).padStart(2, "0")).join(":");
const line = (e, n) => `${clock(e.t)}  ${(e.l ?? "").padEnd(8)}${plain(e.k).padEnd(12)}${short(e.d, n)}`;
const hex = (n) => Number(n).toString(16).padStart(2, "0");

/** How many events before a problem are shown with it. */
const BEFORE = 6;

export function summary(all, everything = false) {
  const out = [];
  const title = (text) => out.push("", text, "-".repeat(text.length));
  const inputs = all.filter((e) => e.k === "in").length;
  const events = all.filter((e) => e.k !== "in");
  const of = (k) => events.filter((e) => e.k === k);
  const start = of("start")[0]?.d ?? {};
  out.push(
    `Fettle Pulse ${plain(start.app)} (${plain(start.commit ?? "no commit")}), Windows ${plain((start.windows ?? []).join?.(" ") ?? "?")}, ${plain(start.processor)}`,
    `${start.at ? new Date(start.at).toISOString() : "?"}, ${clock(all.at(-1)?.t ?? 0)} long, ${events.length} events, ${inputs} movements${of("end").length ? "" : ", STOPPED WITHOUT ENDING"}`,
  );

  title("Controllers");
  const seen = new Set();
  for (const { d } of of("controller")) {
    const c = d.controller ?? {};
    const text = `${c.name ?? c.family}, ${c.connection}, ${c.status}, numbers ${d.numbers ?? "?"}, known ${c.known}`;
    if (!seen.has(text)) out.push(plain(text));
    seen.add(text);
  }
  if (!seen.size) out.push("none");

  title("Problems and marked issues");
  let shown = -1;
  events.forEach((e, i) => {
    if (!e.l && e.k !== "mark") return;
    const from = events.slice(Math.max(0, shown + 1), i).filter((b) => b.k !== "state").slice(-BEFORE);
    out.push(...(shown < 0 ? [] : [""]), ...from.map((b) => `   ${line(b, 120)}`), `>> ${line(e, 1000)}`);
    shown = i;
  });
  if (shown < 0) out.push("none");

  const states = of("state").map((e) => e.d);
  if (states.length) {
    title("Performance");
    const range = (key, unit) => {
      const v = states.map((s) => s[key]).filter((n) => typeof n === "number").sort((a, b) => a - b);
      return v.length ? `${key} ${v[0]} to ${v.at(-1)}${unit}, usually ${v[v.length >> 1]}${unit}` : `${key} ?`;
    };
    out.push(range("cpu", "%"), range("memory", " MB"), range("rate", " per second"));
  }

  if (of("calibration").length) {
    title("Calibration");
    out.push(...of("calibration").map((e) => line(e, 600)));
  }

  for (const { d } of of("study")) {
    if (d.found) {
      title(`Taught: ${plain(d.name ?? "a controller without a name")}`);
      for (const h of d.hid ?? []) {
        const a = h.anatomy ?? {};
        out.push(`${plain(h.from)}: ${plain(h.numbers)}, version ${plain(h.version)}, page ${hex(a.page)} usage ${hex(a.usage)}, report lengths ${plain(h.reports)}${h.refused ? `, REFUSED: ${plain(h.refused)}` : ""}`);
      }
      for (const x of d.xbox ?? []) out.push(`xbox ${plain(x.slot)}: ${plain(x.numbers)}`);
      for (const n of d.nodes ?? []) out.push(`  Windows: ${short(n, 400)}`);
    } else if (d.answers) {
      for (const [k, v] of Object.entries(d.answers)) out.push(`  ${plain(k)}: ${plain(v)}`);
    } else if (d.step === "rest") {
      for (const s of d.sources ?? []) out.push(`  At rest, ${plain(s.from)} sends message ${hex(s.message)}, ${plain(s.length)} bytes, ${plain(s.perSecond)} per second, always changing: ${plain(s.restless)}`);
    } else if (d.step) {
      const moved = (d.moved ?? []).map((m) => `${m.from} message ${hex(m.message)} byte ${m.byte}: ${hex(m.start)} → ${hex(m.to)}`);
      out.push(`  ${plain(d.step).padEnd(18)}${d.outcome === "done" ? "" : `[${plain(d.outcome)}] `}${plain(moved.join("; ")) || "nothing moved"}`);
    }
  }

  if (everything) {
    title("Everything");
    out.push(...events.map((e) => line(e, 400)));
  }
  return out.join("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
  if (!file) {
    console.error("Which report? npm run trace -- report.fettletrace [--all]");
    process.exit(1);
  }
  console.log(summary(read(readFileSync(file)), process.argv.includes("--all")));
}
