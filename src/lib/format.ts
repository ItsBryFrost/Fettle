import { locale, t } from "./i18n.ts";
import { B, type Controller, type Family } from "./pad.ts";

export const percent = (n: number, digits = 0) =>
  new Intl.NumberFormat(locale(), { style: "percent", minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);

export const signed = (n: number) =>
  new Intl.NumberFormat(locale(), { minimumFractionDigits: 3, maximumFractionDigits: 3, signDisplay: "exceptZero" }).format(n);

export const day = (at: number) => new Intl.DateTimeFormat(locale(), { day: "numeric", month: "long" }).format(at);

/** With the year. Takes a moment, or a day like 2026-12-07, which is the same day everywhere. */
export const date = (at: number | string) =>
  new Intl.DateTimeFormat(locale(), { dateStyle: "long", timeZone: typeof at === "string" ? "UTC" : undefined }).format(new Date(at));

export const moment = (at: number) => new Intl.DateTimeFormat(locale(), { dateStyle: "long", timeStyle: "short" }).format(at);

/** Short ones in ms, longer ones in seconds. */
export const duration = (ms: number) =>
  ms < 1000 ? `${ms} ms` : new Intl.NumberFormat(locale(), { style: "unit", unit: "second", maximumFractionDigits: 1 }).format(ms / 1000);

export const list = (items: string[]) => new Intl.ListFormat(locale(), { type: "conjunction" }).format(items);

export function nameOf(c: Pick<Controller, "name" | "family"> & { known?: boolean }): string {
  if (c.name) return c.name;
  if (c.known === false) return t("pad.other");
  return c.family === "xbox" ? t("pad.xbox") : c.family === "switch" ? t("pad.switch") : t("pad.other");
}

/** What's printed on the controller. */
export function buttonNames(bits: number, family: Family): string[] {
  const sony = family === "ds4" || family === "dualsense";
  const nintendo = family === "switch";
  const names: [number, string][] = [
    [B.south, sony ? t("button.cross") : nintendo ? "B" : "A"],
    [B.east, sony ? t("button.circle") : nintendo ? "A" : "B"],
    [B.west, sony ? t("button.square") : nintendo ? "Y" : "X"],
    [B.north, sony ? t("button.triangle") : nintendo ? "X" : "Y"],
    [B.up, t("button.up")],
    [B.down, t("button.down")],
    [B.left, t("button.left")],
    [B.right, t("button.right")],
    [B.l1, sony ? "L1" : nintendo ? "L" : "LB"],
    [B.r1, sony ? "R1" : nintendo ? "R" : "RB"],
    [B.l3, t("button.l3")],
    [B.r3, t("button.r3")],
    [B.select, family === "ds4" ? "Share" : family === "dualsense" ? "Create" : nintendo ? "−" : "View"],
    [B.start, sony ? "Options" : nintendo ? "+" : "Menu"],
    [B.touchpad, t("button.touchpad")],
    [B.mute, t("button.mute")],
  ];
  return names.filter(([bit]) => bits & bit).map(([, name]) => name);
}

export const number = (n: number) => new Intl.NumberFormat(locale()).format(n);
