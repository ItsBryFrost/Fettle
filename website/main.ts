import { L2, R2 } from "../src/lib/checkup.ts";
import { FRONT, VIEW, type Model, type Sticks, type Turn } from "../src/lib/models.ts";
import type { Release } from "../src/lib/notes.ts";
import { B, extendReach, noReach, reachPath, type Frame, type Point } from "../src/lib/pad.ts";
import type { Stage } from "../src/lib/stage.ts";
import { CONTROLLERS, LANGS, PAGE, SAYS, type Lang, type Text } from "./words.ts";

declare const __RELEASES__: Release[];

const one = <T extends Element = HTMLElement>(q: string, from: ParentNode = document) => from.querySelector<T>(q)!;
const all = <T extends Element = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

const version = __RELEASES__[0].version;
const file = `Fettle_${version}_x64-setup.exe`;
const pictures = import.meta.glob<string>("./pictures/*.webp", { eager: true, query: "?url", import: "default" });
const picture = (name: string) => pictures[`./pictures/${name}.webp`];

// ---- Language

let lang: Lang = "en";
const inLang = (text: string | Text) => (typeof text === "string" ? text : text[LANGS.indexOf(lang)]);
const say = (key: keyof typeof SAYS, values: Record<string, string> = {}) =>
  inLang(SAYS[key]).replace(/\{(\w+)\}/g, (_, name: string) => values[name]);
const percent = (n: number) => `${(n * 100).toLocaleString(lang, { maximumFractionDigits: 1 })}%`;

/** The page is written in English, so that text is kept from there. */
const english = new Map<Element, string>();
function translated(el: HTMLElement, key: string, now: string) {
  if (!english.has(el)) english.set(el, now);
  return lang === "en" ? english.get(el)! : PAGE[key][lang === "pt" ? 0 : 1];
}

function words() {
  document.documentElement.lang = lang === "pt" ? "pt-BR" : lang;
  document.title = say("title");
  for (const el of all("[data-t]")) el.textContent = translated(el, el.dataset.t!, el.textContent!);
  for (const el of all("[data-a]")) el.setAttribute("aria-label", translated(el, el.dataset.a!, el.getAttribute("aria-label")!));
  for (const b of all(".langs button")) b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  one('[data-v="about"]').textContent = say("about", { v: version });
  one('[data-v="file"]').textContent = say("file", { f: file });
  const shot = one<HTMLImageElement>("[data-shot]");
  shot.alt = say("shot");
  shot.src = picture(`checkup-${lang}`);
  for (const { el, name } of names) el.textContent = inLang(name);
  for (const d of dials) d.words();
  sheet();
  speak();
  center();
  warning();
  notes();
}

// ---- The dials

/** The edge of a dial, in the units of its picture, which is 124 wide. */
const R = 50;
const SIZE = 124;

function dial(host: HTMLElement) {
  const side = host.dataset.side as "left" | "right";
  host.innerHTML = `<svg viewBox="-62 -62 ${SIZE} ${SIZE}" tabindex="0" role="group"><circle class="face" r="${R}"/><path class="marks" d="M-58 0H-12M12 0H58M0-58V-12M0 12V58"/><circle class="ring" r="${R}"/><path class="reach"/><circle class="knob" r="4.5"/></svg><p><b></b><span></span></p>`;
  const svg = one<SVGSVGElement>("svg", host);
  const reachLine = one<SVGPathElement>(".reach", host);
  const knob = one<SVGCircleElement>(".knob", host);
  let reach = noReach();
  let at: Point = [0, 0];
  const read = () => {
    one("span", host).textContent = say("off", { n: percent(Math.min(1, Math.hypot(...at))) });
  };
  return {
    svg,
    side,
    clear() {
      reach = noReach();
      reachLine.setAttribute("d", "");
    },
    move(to: Point) {
      at = to;
      knob.setAttribute("cx", String(at[0] * R));
      knob.setAttribute("cy", String(at[1] * R));
      const next = extendReach(reach, [at]);
      if (next !== reach) {
        reach = next;
        reachLine.setAttribute("d", reachPath(reach, R));
      }
      read();
    },
    words() {
      one("b", host).textContent = say(side);
      svg.setAttribute("aria-label", say("move", { side: say(side) }));
      read();
    },
  };
}
const dials = all("#bench .dial").map(dial);

// ---- The controller on the bench

/** Where the sticks of the one on the page rest. The left one drifts. */
const REST: Record<"left" | "right", Point> = { left: [0.064, 0.021], right: [0.006, -0.004] };
const frame: Frame = {
  id: "", left: REST.left, right: REST.right, l2: 0, r2: 0, buttons: 0, battery: null, touches: [], leftTrail: [], rightTrail: [], pressed: 0, rate: null,
};
const padBox = one("#bench .pad");
const table = one("#bench .table");
const lines = all<SVGPathElement>("#bench .lines path");
let model: Model = "dualsense";
let turn: Turn = FRONT;
let sticks: Sticks = null;
let on: Stage | null = null;

function pose() {
  for (const d of dials) d.move(frame[d.side]);
  on?.setPose({ frame: { ...frame }, todo: 0, light: { color: [70, 150, 255], brightness: 70 } });
}

/** A stick, in the units of `VIEW`. */
const TALL = 62;

/** Thin lines from each stick to its dial. */
function connect() {
  const t = table.getBoundingClientRect();
  const p = padBox.getBoundingClientRect();
  dials.forEach((d, i) => {
    const at = sticks?.[d.side];
    if (!at) {
      lines[i].setAttribute("d", "");
      return;
    }
    // The stage knows the stick's foot. Its top sticks out towards the player.
    const [tiltX, tiltY] = [turn.yaw, turn.pitch].map((a) => Math.sin((a * Math.PI) / 180) * TALL);
    const x = p.left - t.left + ((at[0] + tiltX) / VIEW.width) * p.width;
    const y = p.top - t.top + ((at[1] + tiltY) / VIEW.height) * p.height;
    const c = d.svg.getBoundingClientRect();
    const cx = c.left - t.left + c.width / 2;
    const cy = c.top - t.top + c.height / 2;
    // To the edge of the dial, on the stick's side.
    const part = ((c.width / SIZE) * R) / Math.hypot(x - cx, y - cy);
    lines[i].setAttribute("d", `M${x} ${y}L${cx + (x - cx) * part} ${cy + (y - cy) * part}`);
  });
}

let wanted = 0;
/** Until it's loaded, and where 3D doesn't work, there's a still picture. */
async function showPad() {
  const mine = ++wanted;
  padBox.style.backgroundImage = `url("${picture(model)}")`;
  padBox.classList.remove("live");
  sticks = null;
  connect();
  const { load, stage } = await import("../src/lib/stage.ts");
  const pad = await load(model);
  if (mine !== wanted) return;
  if (!on) {
    const s = stage();
    on = s;
    s.onSticks = (now) => {
      sticks = now;
      connect();
    };
    padBox.append(s.canvas);
    new ResizeObserver(() => {
      s.resize(padBox.clientWidth);
      connect();
    }).observe(table);
  }
  on.resize(padBox.clientWidth);
  pose();
  on.setTurn(turn);
  on.show(pad);
  padBox.classList.add("live");
}

function setTurn(yaw: number, pitch: number) {
  turn = { yaw, pitch: Math.max(-90, Math.min(120, pitch)) };
  on?.setTurn(turn);
}
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let grab: { x: number; y: number; from: Turn } | null = null;
padBox.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  padBox.setPointerCapture(e.pointerId);
  grab = { x: e.clientX, y: e.clientY, from: turn };
});
padBox.addEventListener("pointermove", (e) => {
  if (grab) setTurn(grab.from.yaw + (e.clientX - grab.x) * 0.45, grab.from.pitch + (e.clientY - grab.y) * 0.45);
});
padBox.addEventListener("lostpointercapture", () => {
  grab = null;
});
padBox.addEventListener("keydown", (e) => {
  const by = ARROWS[e.key];
  if (!by) return;
  e.preventDefault();
  setTurn(turn.yaw + by[0] * 15, turn.pitch + by[1] * 15);
});

// ---- Moving the sticks: once by itself, by hand, or with a real controller

type Found = { l: number; r: number };
let real: { index: number; standard: boolean; found: Found | null } | null = null;
let opening = 0;
let touched = false;

function takeOver() {
  touched = true;
  cancelAnimationFrame(opening);
}

/** Both sticks roll around once, and the left one doesn't come all the way back. */
function open() {
  const roll = (part: number, way: number, rest: Point): Point => {
    const angle = -Math.PI / 2 + way * part * Math.PI * 2.8;
    const push = Math.min(1, part * 7, (1 - part) * 7);
    return [Math.cos(angle) * push + rest[0] * (1 - push), Math.sin(angle) * push + rest[1] * (1 - push)];
  };
  const at = (part: number) => {
    frame.left = roll(part, 1, REST.left);
    frame.right = roll(part, -1, REST.right);
    pose();
  };
  if (still) {
    for (let i = 0; i <= 200; i++) at(i / 200);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const part = Math.max(0, Math.min(1, (now - start) / 2600));
    at(part);
    if (part < 1) opening = requestAnimationFrame(step);
  };
  opening = requestAnimationFrame(step);
}

for (const d of dials) {
  let held = false;
  const keys = new Set<string>();
  const to = ([x, y]: Point) => {
    takeOver();
    const far = Math.max(1, Math.hypot(x, y));
    frame[d.side] = [x / far, y / far];
    pose();
  };
  const letGo = () => {
    held = false;
    keys.clear();
    if (!real) to(REST[d.side]);
  };
  const drag = (e: PointerEvent) => {
    const box = d.svg.getBoundingClientRect();
    const unit = (box.width / SIZE) * R;
    to([(e.clientX - box.left - box.width / 2) / unit, (e.clientY - box.top - box.height / 2) / unit]);
  };
  d.svg.addEventListener("pointerdown", (e) => {
    if (real || e.button !== 0) return;
    d.svg.setPointerCapture(e.pointerId);
    held = true;
    drag(e);
  });
  d.svg.addEventListener("pointermove", (e) => {
    if (held && !real) drag(e);
  });
  d.svg.addEventListener("lostpointercapture", letGo);
  const push = () => {
    if (keys.size) to([...keys].reduce<Point>(([x, y], k) => [x + ARROWS[k][0], y + ARROWS[k][1]], [0, 0]));
    else letGo();
  };
  d.svg.addEventListener("keydown", (e) => {
    if (!ARROWS[e.key] || real) return;
    e.preventDefault();
    keys.add(e.key);
    push();
  });
  d.svg.addEventListener("keyup", (e) => {
    if (keys.delete(e.key)) push();
  });
  d.svg.addEventListener("blur", () => {
    if (keys.size) letGo();
  });
}

/** The browser's "standard" order. */
const ORDER = [
  B.south, B.east, B.west, B.north, B.l1, B.r1, L2, R2, B.select, B.start, B.l3, B.r3, B.up, B.down, B.left, B.right, B.home, B.touchpad,
];

/** Chrome writes "Vendor: 054c Product: 0ce6", Firefox "054c-0ce6-". In Xbox mode, only "Xbox" is known. */
function modelOf(id: string): Model {
  const [, v = "", p = ""] = (/vendor: (\w{4}) product: (\w{4})/i.exec(id) ?? /^(\w{1,4})-(\w{1,4})-/.exec(id) ?? []).map((s) => s.toLowerCase().padStart(4, "0"));
  if (v === "054c" && ["05c4", "09cc", "0ba0"].includes(p)) return "ds4";
  if (v === "054c" && ["0ce6", "0df2"].includes(p)) return "dualsense";
  if (v === "057e" && p === "2009") return "switch";
  if (v === "2dc8") return "eightbitdo";
  if (v === "045e" && ["0b00", "0b05", "0b22", "02e3"].includes(p)) return "elite";
  return v === "045e" || /xbox|xinput/i.test(id) ? "xbox" : "generic";
}

/** The last second of both sticks, to notice when nobody touches them. */
let recent: { at: number; axes: number[] }[] = [];

function measure(now: number, axes: number[]) {
  if (!real) return;
  if (axes.some((n) => Math.abs(n) > 0.3)) {
    recent = [];
    return;
  }
  recent.push({ at: now, axes });
  if (now - recent[0].at < 1000) return;
  const each = axes.map((_, i) => recent.map((r) => r.axes[i]));
  if (each.some((a) => Math.max(...a) - Math.min(...a) > 0.03)) {
    while (recent.length && now - recent[0].at > 900) recent.shift();
    return;
  }
  const [lx, ly, rx, ry] = each.map((a) => a.reduce((sum, n) => sum + n, 0) / a.length);
  const found = { l: Math.hypot(lx, ly), r: Math.hypot(rx, ry) };
  recent = [];
  // Said again only when it's really different.
  if (real.found && Math.abs(real.found.l - found.l) < 0.01 && Math.abs(real.found.r - found.r) < 0.01) return;
  real.found = found;
  speak();
}

function follow(now: number) {
  if (!real) return;
  const pad = navigator.getGamepads()[real.index];
  if (pad) {
    const axes = [0, 1, 2, 3].map((i) => pad.axes[i] ?? 0);
    frame.left = [axes[0], axes[1]];
    frame.right = [axes[2], axes[3]];
    frame.buttons = ORDER.reduce<number>((sum, bit, i) => (pad.buttons[i]?.pressed ? sum | bit : sum), 0);
    frame.l2 = pad.buttons[6]?.value ?? 0;
    frame.r2 = pad.buttons[7]?.value ?? 0;
    pose();
    measure(now, axes);
  }
  requestAnimationFrame(follow);
}

addEventListener("gamepadconnected", ({ gamepad }) => {
  if (real) return;
  takeOver();
  for (const d of dials) d.clear();
  recent = [];
  real = { index: gamepad.index, standard: gamepad.mapping === "standard", found: null };
  void pick(modelOf(gamepad.id));
  speak();
  requestAnimationFrame(follow);
});
addEventListener("gamepaddisconnected", ({ gamepad }) => {
  if (real?.index !== gamepad.index) return;
  real = null;
  Object.assign(frame, { left: REST.left, right: REST.right, l2: 0, r2: 0, buttons: 0 });
  pose();
  speak();
});

function speak() {
  let text = say("show");
  if (real) {
    const { found, standard } = real;
    text = found ? say(Math.max(found.l, found.r) > 0.05 ? "drifts" : "fine", { l: percent(found.l), r: percent(found.r) }) : say("real");
    if (!standard) text += ` ${say("strange")}`;
  }
  const says = one(".says");
  if (says.textContent !== text) says.textContent = text;
}

// ---- Which controller

const names: { el: Element; name: string | Text }[] = [];
const choices = new Map<Model, HTMLInputElement>();
for (const c of CONTROLLERS) {
  const label = document.createElement("label");
  label.innerHTML = `<input type="radio" name="controller" value="${c.model}"><img src="${picture(c.model)}" width="620" height="400" alt=""><span></span>`;
  const input = one<HTMLInputElement>("input", label);
  input.addEventListener("change", () => void pick(c.model));
  choices.set(c.model, input);
  names.push({ el: one("span", label), name: c.name });
  one(".picker div").append(label);
}

function pick(next: Model) {
  model = next;
  choices.get(model)!.checked = true;
  sheet();
  return showPad().catch((e) => console.warn("3D:", e));
}

function sheet() {
  const c = CONTROLLERS.find((c) => c.model === model)!;
  const it = c.it ? inLang(c.it) : `${{ en: "the", pt: "o", es: "el" }[lang]} ${inLang(c.name)}`;
  one(".sheet h2").textContent = say("can", { it });
  one(".sheet ul").replaceChildren(
    ...c.does.map((text) => {
      const li = document.createElement("li");
      li.textContent = inLang(text);
      return li;
    }),
  );
  one(".sheet p").textContent = inLang(c.note);
}

// ---- Try a new center

/** This dial only shows the middle, so its edge is at 15%. */
const EDGE = 0.15;
const OLD: Point = [0.083, 0.034];
const NEW: Point = [0.003, -0.002];
let tried: "old" | "new" | "saved" = "old";
one("#center .dial").innerHTML =
  `<svg viewBox="-62 -62 ${SIZE} ${SIZE}" aria-hidden="true"><circle class="face" r="${R}"/><path class="marks" d="M-58 0H58M0-58V58"/><circle class="ring" r="${R}"/><circle class="limit" r="${(0.05 / EDGE) * R}"/><text x="13" y="-14">5%</text><circle class="knob" r="4.5"/></svg>`;

function center(focus = false) {
  const at = tried === "old" ? OLD : NEW;
  one<SVGCircleElement>("#center .knob").style.transform = `translate(${(at[0] / EDGE) * R}px, ${(at[1] / EDGE) * R}px)`;
  const n = percent(Math.hypot(...at));
  one("#center .try > p").textContent = tried === "saved" ? say("trySaved") : say(tried === "old" ? "tryOld" : "tryNew", { n });
  const button = (key: "tryIt" | "save" | "back" | "again", next: typeof tried) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = key === "tryIt" || key === "save" ? "btn" : "btn quiet";
    b.textContent = say(key);
    b.addEventListener("click", () => {
      tried = next;
      center(true);
    });
    return b;
  };
  const buttons = { old: [button("tryIt", "new")], new: [button("save", "saved"), button("back", "old")], saved: [button("again", "old")] }[tried];
  one("#center .actions").replaceChildren(...buttons);
  if (focus) buttons[0].focus({ preventScroll: true });
}

// ---- The Windows warning

let warned = 0;
const blue = one("#install .blue");
const blueButton = one<HTMLButtonElement>("button", blue);
blueButton.addEventListener("click", () => {
  warned = (warned + 1) % 3;
  warning();
});
function warning() {
  one(".run", blue).textContent = ["", say("unknown", { f: file }), say("ran")][warned];
  blueButton.textContent = [translated(blueButton, "more", ""), say("run"), say("again")][warned];
  blue.dataset.step = String(warned);
}

// ---- Patch notes

function notes() {
  const before = all<HTMLDetailsElement>(".releases details");
  one(".releases").replaceChildren(
    ...__RELEASES__.map((r, i) => {
      const d = document.createElement("details");
      d.open = before[i]?.open ?? i === 0;
      const summary = document.createElement("summary");
      const date = document.createElement("time");
      date.dateTime = r.date;
      date.textContent = new Date(`${r.date}T12:00`).toLocaleDateString(document.documentElement.lang, { dateStyle: "long" });
      summary.append(say("version", { v: r.version }), date);
      const list = document.createElement("ul");
      for (const change of r.changes) {
        const li = document.createElement("li");
        const title = document.createElement("h3");
        const text = document.createElement("p");
        title.textContent = change.title[lang];
        text.textContent = change.text[lang];
        li.append(title, text);
        list.append(li);
      }
      d.append(summary, list);
      return d;
    }),
  );
}

// ---- Start

/** The same as on the studio's website, so it's only chosen once. */
const KEY = "rds-lang";
let kept: string | null = null;
try {
  kept = localStorage.getItem(KEY);
} catch {
  // Storage may be blocked.
}
const wish = [new URLSearchParams(location.search).get("lang"), kept, navigator.language.slice(0, 2)];
lang = wish.find((l): l is Lang => LANGS.includes(l as Lang)) ?? "en";
for (const b of all(".langs button")) {
  b.addEventListener("click", () => {
    lang = b.dataset.lang as Lang;
    try {
      localStorage.setItem(KEY, lang);
    } catch {
      // Then it's only for this visit.
    }
    words();
  });
}
for (const a of all<HTMLAnchorElement>("[data-download]")) a.href = `https://github.com/ItsBryFrost/Fettle/releases/download/v${version}/${file}`;

words();
pose();
void pick(model).then(() => {
  if (!touched) open();
});
