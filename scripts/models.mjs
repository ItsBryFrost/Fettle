// Makes the 3D controllers in `public/models` from the files their makers share. Only needed when a model changes:
//   npm i --no-save @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
//   node scripts/models.mjs <folder with the downloaded .glb files> [names]
//
// Every model ends up facing the viewer, 2 wide, with x to the right and y up. What moves is its own node, named like
// the buttons in `src/lib/pad.ts`. Where the maker left parts in one piece, they're cut out along the shapes below.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { metalRough, prune, quantize, simplify, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

// Shapes to cut along: above 0 is inside. Points are [x, y, z].
const all = (...shapes) => (p) => Math.min(...shapes.map((s) => s(p)));
const any = (...shapes) => (p) => Math.max(...shapes.map((s) => s(p)));
const round = (x, y, r) => (p) => r - Math.hypot(p[0] - x, p[1] - y);
const box = (x, y, w, h) => (p) => Math.min(w - Math.abs(p[0] - x), h - Math.abs(p[1] - y));
const cross = (x, y, long, wide) => any(box(x, y, long, wide), box(x, y, wide, long));
const over = (axis, at) => (p) => p[axis] - at;
const under = (axis, at) => (p) => at - p[axis];
const mirrored = (shape) => (p) => shape([-p[0], p[1], p[2]]);
/** A closed outline on two of the axes. */
const outline = (a, b, points) => (p) => {
  let inside = false;
  let near = Infinity;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [x1, y1] = points[j];
    const [x2, y2] = points[i];
    if (y1 > p[b] !== y2 > p[b] && p[a] < ((x2 - x1) * (p[b] - y1)) / (y2 - y1) + x1) inside = !inside;
    const t = Math.max(0, Math.min(1, ((p[a] - x1) * (x2 - x1) + (p[b] - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2)));
    near = Math.min(near, Math.hypot(p[a] - x1 - t * (x2 - x1), p[b] - y1 - t * (y2 - y1)));
  }
  return inside ? near : -near;
};
const front = over(2, 0);
/** Both shoulder buttons and triggers, written for the right side. */
const sides = (shoulder, trigger) => ({ r1: shoulder, l1: mirrored(shoulder), r2: trigger, l2: mirrored(trigger) });
const onFront = (shapes) => Object.fromEntries(Object.entries(shapes).map(([name, s]) => [name, all(front, s)]));

/**
 * `tilt`: degrees to turn it up until it faces the viewer. `pieces`: numbers in the list of separate pieces, largest first.
 * `dpad`: one piece, which is cut in four. `cut`: what to cut out of the rest,
 * or only out of the pieces in `cutFrom`. `holes`: dark bottoms under sticks and buttons.
 */
const MODELS = {
  ds4: {
    file: "dualshock_4.glb", tilt: 90, opaque: true,
    pieces: { left: [1], right: [2], l2: [3], r2: [4], touchpad: [5], select: [6], start: [7], l1: [8], r1: [9], home: [10], east: [11], south: [12], west: [13], north: [14], dpadDown: [15], dpadLeft: [16], dpadUp: [17], dpadRight: [18] },
  },
  dualsense: {
    file: "dualsense.glb", tilt: 90, ratio: 0.4,
    holes: [[-0.306, 0.008, 0.15, 0.15], [0.306, 0.008, 0.15, 0.15], [-0.621, 0.275, 0.2, 0.2], [0.62, 0.275, 0.2, 0.23]],
    pieces: { right: [4], left: [5], touchpad: [6], r2: [7], l2: [8], home: [9, 10, 11], dpadRight: [12, 26], dpadLeft: [13, 28], dpadDown: [14, 27], dpadUp: [15, 29], r1: [16], l1: [17], start: [18], select: [23], north: [19, 32], east: [20, 31], west: [21, 33], south: [22, 30], mute: [24] },
  },
  xbox: {
    file: "xbox_inalambric_controller_white.glb", tilt: 28, ratio: 0.8,
    pieces: { dpad: [2], left: [5, 8, 18], right: [4, 7, 17], east: [6], south: [9], west: [10], north: [12], start: [13], select: [14], home: [15, 16] },
    cutFrom: [0],
    cut: sides(
      all(outline(0, 2, [[0.262, 0.004], [0.295, -0.16], [0.43, -0.2], [0.56, -0.185], [0.705, -0.1], [0.7, -0.05], [0.65, -0.02], [0.5, 0.004]]), over(1, 0.5)),
      all(outline(0, 2, [[0.425, -0.201], [0.56, -0.187], [0.712, -0.1], [0.712, -0.25], [0.67, -0.4], [0.58, -0.46], [0.49, -0.46], [0.45, -0.35]]), outline(0, 1, [[0.42, 0.75], [0.425, 0.5], [0.462, 0.4], [0.52, 0.362], [0.63, 0.355], [0.69, 0.4], [0.715, 0.5], [0.715, 0.75]])),
    ),
  },
  elite: {
    file: "xbox_elite_controller.glb", tilt: 0, ratio: 0.3,
    pieces: { l1: [2], r1: [3], l2: [4], r2: [5], left: [6], right: [7], dpad: [21], home: [15], start: [30], select: [31], west: [12, 23, 29], north: [13, 38, 28], south: [14, 24, 27], east: [17, 9, 26], paddleUpperRight: [19], paddleLowerRight: [11], paddleUpperLeft: [18], paddleLowerLeft: [10] },
  },
  switch: {
    file: "nintendo_switch_pro_controller.glb", tilt: 0, ratio: 0.12, shade: 0.5,
    cut: {
      ...onFront({ north: round(0.505, 0.415, 0.081), west: round(0.355, 0.285, 0.081), east: round(0.67, 0.29, 0.081), south: round(0.505, 0.155, 0.081), select: round(-0.245, 0.435, 0.045), start: round(0.237, 0.435, 0.045), home: round(0.132, 0.29, 0.045), dpad: cross(-0.268, 0.02, 0.135, 0.05) }),
      left: all(round(-0.54, 0.295, 0.125), over(2, 0.298)),
      right: all(round(0.25, 0.02, 0.125), over(2, 0.298)),
      ...sides(
        all(outline(0, 2, [[0.33, 0.15], [0.4, 0.01], [0.72, 0.04], [0.76, 0.05], [0.765, 0.14]]), over(1, 0.5)),
        all(outline(0, 2, [[0.43, -0.03], [0.7, -0.01], [0.715, -0.08], [0.67, -0.25], [0.59, -0.33], [0.49, -0.33], [0.41, -0.2]]), over(1, 0.42)),
      ),
    },
    holes: [[-0.54, 0.295, 0.292, 0.12], [0.25, 0.02, 0.292, 0.12]],
  },
  eightbitdo: {
    file: "8bitdo_controller.glb", tilt: 0, ratio: 0.6,
    cut: {
      ...onFront({ north: round(0.553, 0.473, 0.077), west: round(0.408, 0.325, 0.077), east: round(0.704, 0.32, 0.077), south: round(0.556, 0.175, 0.077), select: round(-0.147, 0.33, 0.05), start: round(0.147, 0.33, 0.05), home: round(0, 0.515, 0.056), dpad: cross(-0.252, 0, 0.178, 0.073) }),
      left: all(round(-0.555, 0.31, 0.135), over(2, 0.245)),
      right: all(round(0.247, 0.005, 0.135), over(2, 0.275)),
      ...sides(
        all(outline(0, 2, [[0.487, 0.02], [0.487, -0.288], [0.755, -0.268], [0.757, -0.15], [0.74, -0.04], [0.69, 0.025]]), over(1, 0.54)),
        all(outline(0, 1, [[0.485, 0.66], [0.485, 0.53], [0.53, 0.478], [0.62, 0.464], [0.71, 0.478], [0.775, 0.53], [0.76, 0.6], [0.7, 0.66]]), under(2, -0.275)),
      ),
    },
    holes: [[-0.555, 0.31, 0.236, 0.11], [0.247, 0.005, 0.266, 0.11]],
  },
  generic: {
    file: "game_controller.glb", tilt: 90,
    pieces: { dpad: [1], left: [12, 16], right: [11, 15], south: [17, 30], east: [18, 6], west: [21, 32], north: [22, 37], select: [19, 50], start: [20, 38, 51], home: [26, 27, 35, 36, 42], l1: [29], r1: [28], l2: [25], r2: [24] },
    // Its shoulder and trigger names are the wrong way around, and so are START and SELECT.
    drop: [4, 5, 8, 10, 43, 45], dropNodes: ["Object_50", "Object_52"],
  },
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

/** Every corner as [x, y, z, normal, u, v], in the world, split where nothing touches. */
function pieces(doc) {
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const m = node.getWorldMatrix();
    const flipped = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0;
    for (const prim of node.getMesh()?.listPrimitives() ?? []) {
      const [position, normal, uv] = ["POSITION", "NORMAL", "TEXCOORD_0"].map((n) => prim.getAttribute(n));
      const corners = Array.from({ length: position.getCount() }, (_, i) => {
        const [x, y, z] = position.getElement(i, []);
        const [a, b, c] = normal.getElement(i, []);
        return [
          m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14],
          m[0] * a + m[4] * b + m[8] * c, m[1] * a + m[5] * b + m[9] * c, m[2] * a + m[6] * b + m[10] * c,
          ...(uv ? uv.getElement(i, []) : [0, 0]),
        ];
      });
      const size = Math.max(...[0, 1, 2].map((k) => corners.reduce((s, c) => Math.max(s, c[k]), -Infinity) - corners.reduce((s, c) => Math.min(s, c[k]), Infinity)));
      const places = new Map();
      const place = corners.map((c) => {
        const key = [0, 1, 2].map((k) => Math.round(c[k] / size / 1e-4)).join();
        if (!places.has(key)) places.set(key, places.size);
        return places.get(key);
      });
      const up = Array.from(places.values());
      const top = (i) => {
        while (up[i] !== i) i = up[i] = up[up[i]];
        return i;
      };
      const index = prim.getIndices()?.getArray() ?? corners.map((_, i) => i);
      for (let t = 0; t < index.length; t += 3) {
        up[top(place[index[t + 1]])] = top(place[index[t]]);
        up[top(place[index[t + 2]])] = top(place[index[t]]);
      }
      const found = new Map();
      for (let t = 0; t < index.length; t += 3) {
        const key = top(place[index[t]]);
        if (!found.has(key)) found.set(key, { node: node.getName(), material: prim.getMaterial(), triangles: [] });
        const abc = [corners[index[t]], corners[index[t + 1]], corners[index[t + 2]]];
        found.get(key).triangles.push(flipped ? abc.reverse() : abc);
      }
      out.push(...found.values());
    }
  }
  return out.sort((a, b) => b.triangles.length - a.triangles.length);
}

function straighten(list, tilt) {
  const [c, s] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
  const seen = new Map();
  const turn = (v) => {
    if (!seen.has(v)) {
      const n = [v[3], c * v[4] - s * v[5], s * v[4] + c * v[5]];
      const len = Math.hypot(...n) || 1;
      seen.set(v, [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2], ...n.map((x) => x / len), v[6], v[7]]);
    }
    return seen.get(v);
  };
  for (const p of list) p.triangles = p.triangles.map((t) => t.map(turn));
  const low = [Infinity, Infinity, Infinity];
  const high = low.map((x) => -x);
  for (const v of seen.values()) for (let k = 0; k < 3; k++) [low[k], high[k]] = [Math.min(low[k], v[k]), Math.max(high[k], v[k])];
  const scale = 2 / (high[0] - low[0]);
  for (const v of seen.values()) for (let k = 0; k < 3; k++) v[k] = (v[k] - (low[k] + high[k]) / 2) * scale;
}

/** Cuts triangles where the shape's edge goes through them. */
function cut(triangles, shape) {
  const [inside, outside] = [[], []];
  const values = new Map();
  const value = (v) => values.get(v) ?? values.set(v, shape(v)).get(v);
  for (const t of triangles) {
    const f = t.map(value);
    const count = f.filter((x) => x > 0).length;
    if (count === 3) inside.push(t);
    else if (count === 0) outside.push(t);
    else {
      const alone = f.findIndex((x) => x > 0 === (count === 1));
      const [a, b, c] = [0, 1, 2].map((i) => t[(alone + i) % 3]);
      const between = (p, q) => {
        const k = value(p) / (value(p) - value(q));
        return p.map((x, i) => x + (q[i] - x) * k);
      };
      const [ab, ac] = [between(a, b), between(a, c)];
      const [one, two] = count === 1 ? [inside, outside] : [outside, inside];
      one.push([a, ab, ac]);
      two.push([ab, b, c], [ab, c, ac]);
    }
  }
  return [inside, outside];
}

async function make(name, model, from, to) {
  const doc = await io.read(join(from, model.file));
  doc.setLogger({ debug() {}, info() {}, warn() {}, error: console.error });
  await doc.transform(metalRough());
  const list = pieces(doc);
  straighten(list, model.tilt);

  /** Part, then material, to triangles. */
  const parts = new Map();
  const add = (part, material, triangles) => {
    if (!triangles.length) return;
    if (!parts.has(part)) parts.set(part, new Map());
    const of = parts.get(part);
    of.set(material, [...(of.get(material) ?? []), triangles]);
  };
  const owner = new Map(Object.entries(model.pieces ?? {}).flatMap(([part, numbers]) => numbers.map((n) => [n, part])));
  list.forEach((piece, i) => {
    if (model.drop?.includes(i) || model.dropNodes?.includes(piece.node)) return;
    let rest = piece.triangles;
    if (!owner.has(i) && (model.cutFrom?.includes(i) ?? true)) {
      for (const [part, shape] of Object.entries(model.cut ?? {})) {
        const [inside, outside] = cut(rest, shape);
        add(part, piece.material, inside);
        rest = outside;
      }
    }
    add(owner.get(i) ?? "body", piece.material, rest);
  });
  const dpad = parts.get("dpad");
  if (dpad) {
    const corners = [...dpad.values()].flat(3);
    const middle = [0, 1].map((k) => (corners.reduce((s, v) => Math.max(s, v[k]), -9) + corners.reduce((s, v) => Math.min(s, v[k]), 9)) / 2);
    const [a, b] = [(p) => p[0] - middle[0] + p[1] - middle[1], (p) => p[1] - middle[1] - p[0] + middle[0]];
    parts.delete("dpad");
    for (const [material, groups] of dpad) {
      const [upRight, downLeft] = cut(groups.flat(), a);
      const [up, right] = cut(upRight, b);
      const [left, down] = cut(downLeft, b);
      add("dpadUp", material, up);
      add("dpadRight", material, right);
      add("dpadLeft", material, left);
      add("dpadDown", material, down);
    }
  }
  if (model.holes) {
    const dark = doc.createMaterial("hole").setBaseColorFactor([0.01, 0.01, 0.01, 1]).setRoughnessFactor(0.9).setMetallicFactor(0);
    for (const [x, y, z, r] of model.holes) {
      const at = (i) => [x + r * Math.cos((i / 24) * 2 * Math.PI), y + r * Math.sin((i / 24) * 2 * Math.PI), z, 0, 0, 1, 0, 0];
      add("body", dark, Array.from({ length: 24 }, (_, i) => [[x, y, z, 0, 0, 1, 0, 0], at(i), at(i + 1)]));
    }
  }

  const root = doc.getRoot();
  for (const n of root.listNodes()) n.dispose();
  for (const m of root.listMeshes()) m.dispose();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const buffer = root.listBuffers()[0];
  for (const [part, materials] of parts) {
    const mesh = doc.createMesh(part);
    for (const [material, groups] of materials) {
      const corners = groups.flat(2);
      const data = (type, a, b) => doc.createAccessor().setType(type).setBuffer(buffer).setArray(new Float32Array(corners.flatMap((v) => v.slice(a, b))));
      const prim = doc.createPrimitive().setMaterial(material).setAttribute("POSITION", data("VEC3", 0, 3)).setAttribute("NORMAL", data("VEC3", 3, 6));
      if (material.getBaseColorTexture() || material.getNormalTexture()) prim.setAttribute("TEXCOORD_0", data("VEC2", 6, 8));
      mesh.addPrimitive(prim);
    }
    scene.addChild(doc.createNode(part).setMesh(mesh));
  }
  for (const m of root.listMaterials()) {
    if (model.opaque) m.setAlphaMode("OPAQUE");
    if (model.shade) m.setBaseColorFactor([model.shade, model.shade, model.shade, 1]);
    // Cut edges show a little of the inside.
    m.setDoubleSided(Boolean(model.cut));
    // The app gives the light its color.
    const light = m.getEmissiveTexture();
    if (light) light.setImage(await sharp(light.getImage()).grayscale().normalise().png().toBuffer()).setMimeType("image/png");
  }
  await doc.transform(weld());
  if (model.ratio) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: model.ratio, error: 0.001 }));
  await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: "webp", resize: [1024, 1024], quality: 82 }), quantize());
  root.listTextures().forEach((t, i) => t.setURI(`${i}.webp`));
  root.listBuffers()[0].setURI("model.bin");
  const folder = join(to, name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await io.write(join(folder, "model.gltf"), doc);
  const count = root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
  console.log(name, count, "triangles;", [...parts.keys()].join(" "));
}

const [from, ...names] = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(MODELS)) await make(name, MODELS[name], from, "public/models");
