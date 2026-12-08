import assert from "node:assert/strict";
import { test } from "node:test";
import { COLORS, NOTHING, forgetOthers, fromHex, nameOfColor, newestOnly, remember, remembered, toHex, withColors, type Ring } from "../src/lib/light.ts";

test("colors survive the trip through the color picker", () => {
  for (const color of Object.values(COLORS)) assert.deepEqual(fromHex(toHex(color)), [...color]);
  assert.equal(nameOfColor([0, 0, 255]), "blue");
  assert.equal(nameOfColor([1, 2, 3]), null);
});

test("what was set is remembered until that controller leaves", () => {
  remember("a", { unit: "1", ...NOTHING, sound: 50 });
  remember("b", { unit: "2", ...NOTHING });
  forgetOthers([{ id: "a" }]);
  assert.equal(remembered("a")?.sound, 50);
  assert.equal(remembered("b"), null);
});

test("while one is being sent only the newest waits, and it always arrives", async () => {
  const sent: number[] = [];
  const errors: unknown[] = [];
  const send = newestOnly(async (n: number) => {
    await new Promise((r) => setTimeout(r, 5));
    sent.push(n);
    if (n === 1 || n === 9) throw n;
  }, (e) => errors.push(e));
  for (let n = 1; n <= 5; n++) send(n);
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual([sent, errors], [[1, 5], []], "an old failure doesn't matter once a newer one works");
  send(9);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(errors, [9]);
});

test("new ring colors replace only those of the same effect", () => {
  const ring: Ring = { effect: "own", profile: { index: 1, name: "A", colors: [
    { effect: "tracing", color: [1, 1, 1], background: [0, 0, 0] },
    { effect: "own", colors: [[2, 2, 2]] },
  ] } };
  const next = withColors(ring, { effect: "own", colors: [[3, 3, 3]] });
  assert.deepEqual(next.profile?.colors, [ring.profile?.colors[0], { effect: "own", colors: [[3, 3, 3]] }]);
  assert.deepEqual(withColors({ effect: "off", profile: null }, { effect: "own", colors: [] }), { effect: "off", profile: null });
});
