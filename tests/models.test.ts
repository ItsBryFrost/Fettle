import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MODELS, modelOf } from "../src/lib/models.ts";

test("each controller gets its own model", () => {
  const of = (family: Parameters<typeof modelOf>[0]["family"], name: string | null, known = true) => modelOf({ family, name, known });
  assert.equal(of("xbox", "Xbox Elite Series 2"), "elite");
  assert.equal(of("xbox", "Xbox Elite"), "elite");
  assert.equal(of("xbox", "Xbox Series X|S"), "xbox");
  assert.equal(of("xbox", null), "xbox");
  assert.equal(of("xbox", null, false), "generic", "another brand in Xbox mode");
  assert.equal(of("other", null, false), "generic");
  assert.equal(of("switch", "Switch Pro Controller"), "switch");
  assert.equal(of("switch", "8BitDo"), "eightbitdo");
  assert.equal(of("dualsense", "DualSense Edge"), "dualsense");
});

test("every model has all the parts that move", () => {
  const all = ["body", "left", "right", "south", "east", "west", "north", "dpadUp", "dpadDown", "dpadLeft", "dpadRight", "l1", "r1", "l2", "r2", "select", "start", "home"];
  for (const model of Object.keys(MODELS)) {
    const { nodes } = JSON.parse(readFileSync(`public/models/${model}/model.gltf`, "utf8")) as { nodes: { name: string }[] };
    const names = nodes.map((n) => n.name);
    assert.deepEqual(all.filter((part) => !names.includes(part)), [], model);
    assert.equal(names.includes("touchpad"), model === "ds4" || model === "dualsense", model);
  }
});

test("every maker is credited", () => {
  const credits = readFileSync("public/models/CREDITS.md", "utf8");
  for (const m of Object.values(MODELS)) assert.ok(credits.includes(`[${m.title}](https://sketchfab.com/3d-models/${m.id}) by ${m.by}`), m.title);
});
