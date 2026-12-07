import { grade, offCenter, type PastCheckup, type StickResult } from "./checkup.ts";
import { day, nameOf, percent } from "./format.ts";
import { t } from "./i18n.ts";
import { reachPath, type Point } from "./pad.ts";

/** The picture people share: one checkup, or before and after. Drawn in the theme that's on. */
export const WIDTH = 1200;
export const HEIGHT = 675;

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

type Color = (name: string) => string;
type TextOptions = { size: number; color: string; weight?: number; anchor?: "start" | "middle" | "end"; narrow?: boolean };

function text(x: number, y: number, s: string, { size, color, weight = 400, anchor = "start", narrow }: TextOptions) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" text-anchor="${anchor}" fill="${color}" style="font-stretch:${narrow ? 75 : 87}%">${escape(s)}</text>`;
}

function dial(cx: number, cy: number, r: number, stick: StickResult, label: string, c: Color) {
  const dot = ([x, y]: Point) => `<circle cx="${x * r}" cy="${y * r}" r="5" fill="${c("trace")}"/>`;
  return `<g transform="translate(${cx} ${cy})">
    <circle r="${r}" fill="${c("dial")}" stroke="${c("dial-edge")}" stroke-width="2.5"/>
    <g fill="none" stroke="${c("dial-line")}"><circle r="${r * 0.25}"/><circle r="${r * 0.5}"/><circle r="${r * 0.75}"/><path d="M${-r} 0H${r}M0 ${-r}V${r}"/></g>
    <path d="${reachPath(stick.reach, r)}" fill="none" stroke="${c("trace")}" stroke-width="4" stroke-linecap="round"/>
    ${[stick.rest, ...stick.settled].map(dot).join("")}
    ${text(0, r + 36, label, { size: 24, weight: 600, color: c("on-mat"), anchor: "middle" })}
    ${text(0, r + 64, t("bench.offCenter", { n: percent(offCenter(stick), 1) }), { size: 20, color: c("on-mat"), anchor: "middle" })}
  </g>`;
}

export function drawPicture(now: PastCheckup, before: PastCheckup | null): string {
  const styles = getComputedStyle(document.documentElement);
  const c: Color = (name) => styles.getPropertyValue(`--${name}`).trim();
  const verdict = (p: PastCheckup) => t(`level.${grade(p.result).level}`);
  const score = (p: PastCheckup) => String(grade(p.result).score);

  const body = before
    ? ([[before, 60, t("picture.before")], [now, 630, t("picture.now")]] as const).map(([p, x, label]) => `
        <rect x="${x}" y="150" width="190" height="120" rx="3" fill="${c("paper")}"/>
        ${text(x + 95, 248, score(p), { size: 112, weight: 600, color: c("on-paper"), anchor: "middle", narrow: true })}
        ${text(x + 212, 198, label, { size: 34, weight: 600, color: c("on-mat"), narrow: true })}
        ${text(x + 212, 232, day(p.at), { size: 24, color: c("on-mat") })}
        ${dial(x + 118, 430, 108, p.result.left, t("bench.left"), c)}
        ${dial(x + 388, 430, 108, p.result.right, t("bench.right"), c)}`).join("") +
      `<path d="M600 150V600" stroke="${c("on-mat")}" stroke-width="2"/>`
    : `<rect x="60" y="190" width="330" height="300" rx="3" fill="${c("paper")}"/>
        ${text(225, 385, score(now), { size: 220, weight: 600, color: c("on-paper"), anchor: "middle", narrow: true })}
        ${text(225, 450, t("picture.of"), { size: 28, color: c("on-paper-2"), anchor: "middle" })}
        ${text(60, 544, verdict(now), { size: 34, weight: 600, color: c("on-mat"), narrow: true })}
        ${dial(590, 340, 150, now.result.left, t("bench.left"), c)}
        ${dial(970, 340, 150, now.result.right, t("bench.right"), c)}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="${escape(c("font"))}">
    <defs>
      <pattern id="s" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="${c("mat-line")}"/></pattern>
      <pattern id="l" width="120" height="120" patternUnits="userSpaceOnUse"><path d="M120 0H0V120" fill="none" stroke="${c("mat-line-strong")}"/></pattern>
    </defs>
    <rect width="100%" height="100%" fill="${c("mat")}"/><rect width="100%" height="100%" fill="url(#s)"/><rect width="100%" height="100%" fill="url(#l)"/>
    ${text(60, 100, nameOf(now.result), { size: 60, weight: 600, color: c("on-mat"), narrow: true })}
    <g transform="translate(990 58) scale(1.9)" fill="none" stroke="${c("on-mat")}" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 1v5M12 18v5M1 12h5M18 12h5"/><circle cx="12" cy="12" r="4.5" fill="${c("copper")}" stroke="none"/></g>
    ${text(1140, 94, "Fettle", { size: 40, weight: 600, color: c("on-mat"), anchor: "end", narrow: true })}
    ${body}
    ${text(60, 640, "Rubber Duck Studio", { size: 20, color: c("on-mat") })}
    ${before ? "" : text(1140, 640, day(now.at), { size: 20, color: c("on-mat"), anchor: "end" })}
  </svg>`;
}

export const asUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export async function toPng(svg: string): Promise<Blob> {
  const image = new Image();
  image.src = asUrl(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.getContext("2d")!.drawImage(image, 0, 0, WIDTH, HEIGHT);
  return new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png"));
}
