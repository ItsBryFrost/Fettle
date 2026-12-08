import {
  Box3, Color, DirectionalLight, Group, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, NeutralToneMapping, PerspectiveCamera, PMREMGenerator, Scene,
  SphereGeometry, Vector3, WebGLRenderer, type Object3D,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { L2, R2 } from "./checkup.ts";
import { isOff, type Light } from "./light.ts";
import { FRONT, VIEW, type Model, type Sticks, type Turn } from "./models.ts";
import { B, type Frame, type Point } from "./pad.ts";

/** Draws the controllers in 3D. There's one stage, which moves from page to page, so nothing is loaded twice. */

const { width: WIDTH, height: HEIGHT } = VIEW;
/** Half a controller's width in the picture. */
const HALF = 226;

export type Pose = { frame: Frame | null; todo: number; light: Light | null };

const BUTTONS = {
  south: B.south, east: B.east, west: B.west, north: B.north, select: B.select, start: B.start, home: B.home, touchpad: B.touchpad, mute: B.mute,
  dpadUp: B.up, dpadDown: B.down, dpadLeft: B.left, dpadRight: B.right, l1: B.l1, r1: B.r1, left: B.l3, right: B.r3, l2: L2, r2: R2,
  paddleUpperRight: B.paddleUpperRight, paddleLowerRight: B.paddleLowerRight, paddleUpperLeft: B.paddleUpperLeft, paddleLowerLeft: B.paddleLowerLeft,
} as const;
type Part = keyof typeof BUTTONS;
const isPart = (name: string): name is Part => name in BUTTONS;

/** Colored from 0 to 1 when it's used. */
type Paint = { material: MeshStandardMaterial; color: Color; emissive: Color; metalness: number; roughness: number };
type Moving = { turns: Group; paints: Paint[] };
type Pad = { root: Group; parts: Map<Part, Moving>; lit: MeshStandardMaterial[]; touchpad: Box3 | null };

const loading = new Map<Model, Promise<Pad>>();

export function load(model: Model): Promise<Pad> {
  let pad = loading.get(model);
  if (!pad) {
    pad = new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/${model}/model.gltf`).then(({ scene }) => prepare(scene, model === "ds4" || model === "dualsense"));
    loading.set(model, pad);
    pad.catch(() => loading.delete(model));
  }
  return pad;
}

/** `lights`: the app sets the color of what shines on it. On others, only a sign or two shines, always the same. */
function prepare(scene: Object3D, lights: boolean): Pad {
  const root = new Group();
  const parts: Pad["parts"] = new Map();
  const lit = new Set<MeshStandardMaterial>();
  const boxes = new Map(scene.children.map((node) => [node.name, new Box3().setFromObject(node)]));
  const dpad = new Box3();
  for (const [name, box] of boxes) if (name.startsWith("dpad")) dpad.union(box);

  for (const node of [...scene.children]) {
    const meshes: Mesh<Mesh["geometry"], MeshStandardMaterial>[] = [];
    node.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o as (typeof meshes)[number]);
    });
    if (!isPart(node.name)) {
      for (const { material } of meshes) if (lights && material.emissiveMap) lit.add(material);
      root.add(node);
      continue;
    }
    const paints = meshes.map((mesh) => {
      const material = mesh.material.clone();
      // The sign on the home button. Elsewhere the copper has to shine all over.
      if (lights || node.name !== "home") {
        material.emissiveMap = null;
        material.emissive.set(0);
      }
      mesh.material = material;
      return { material, color: material.color.clone(), emissive: material.emissive.clone(), metalness: material.metalness, roughness: material.roughness };
    });
    const turns = new Group();
    turns.position.copy(hinge(node.name, node.name.startsWith("dpad") ? dpad : boxes.get(node.name)!));
    turns.userData.home = turns.position.clone();
    node.position.sub(turns.position);
    turns.add(node);
    root.add(turns);
    parts.set(node.name, { turns, paints });
  }
  return { root, parts, lit: [...lit], touchpad: boxes.get("touchpad") ?? null };
}

/** The point a part turns around. */
function hinge(part: Part, box: Box3): Vector3 {
  const at = box.getCenter(new Vector3());
  // A trigger hangs from its front edge, and a stick stands on its foot.
  if (part === "l2" || part === "r2") at.set(at.x, box.max.y, box.max.z);
  else if (part === "left" || part === "right") at.z = box.min.z;
  return at;
}

export class Stage {
  readonly canvas = document.createElement("canvas");
  /** The sticks moved in the picture, because the controller was turned. */
  onSticks: (sticks: Sticks) => void = () => {};
  private readonly renderer = new WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(16, WIDTH / HEIGHT, 1, 30);
  private readonly turned = new Group();
  private readonly fingers = [0, 1].map(() => new Mesh(new SphereGeometry(0.028, 16, 12), new MeshBasicMaterial()));
  private readonly copper = new Color();
  private pad: Pad | null = null;
  private pose: Pose = { frame: null, todo: 0, light: null };
  private turn: Turn = FRONT;
  private waiting = 0;

  constructor() {
    this.renderer.toneMapping = NeutralToneMapping;
    const room = new PMREMGenerator(this.renderer);
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.75;
    room.dispose();
    const lamp = new DirectionalLight(0xffffff, 1.4);
    lamp.position.set(-1.5, 3, 4);
    this.scene.add(lamp, this.turned);
    this.camera.position.z = HEIGHT / 2 / HALF / Math.tan(MathUtils.degToRad(this.camera.fov / 2));
    this.camera.updateMatrixWorld();
    this.canvas.addEventListener("webglcontextrestored", () => this.draw());
  }

  show(pad: Pad) {
    this.turned.clear();
    this.turned.add(pad.root, ...this.fingers);
    this.pad = pad;
    this.draw();
    this.tellSticks();
  }

  setPose(pose: Pose) {
    this.pose = pose;
    this.draw();
  }

  setTurn(turn: Turn) {
    this.turn = turn;
    this.draw();
    this.tellSticks();
  }

  /** In the screen's own pixels, so it stays sharp. */
  resize(width: number) {
    const w = Math.max(1, Math.round(width * window.devicePixelRatio));
    if (this.canvas.width === w) return;
    this.renderer.setSize(w, Math.round((w * HEIGHT) / WIDTH), false);
    this.draw();
  }

  /** Once per picture on the screen, however much changed. Nothing is drawn while nothing changes. */
  private draw() {
    this.waiting ||= requestAnimationFrame(() => {
      this.waiting = 0;
      if (!this.pad) return;
      this.place(this.pad);
      this.renderer.render(this.scene, this.camera);
    });
  }

  private rotate() {
    this.turned.rotation.set(MathUtils.degToRad(this.turn.pitch), MathUtils.degToRad(this.turn.yaw), 0);
  }

  private tellSticks() {
    if (!this.pad) return;
    this.rotate();
    this.turned.updateMatrixWorld(true);
    const at = (part: Part): Point => {
      const p = (this.pad!.parts.get(part)!.turns.userData.home as Vector3).clone().applyMatrix4(this.turned.matrixWorld).project(this.camera);
      return [((p.x + 1) / 2) * WIDTH, ((1 - p.y) / 2) * HEIGHT];
    };
    const facing = new Vector3(0, 0, 1).applyEuler(this.turned.rotation).z > 0.35;
    this.onSticks(facing ? { left: at("left"), right: at("right") } : null);
  }

  private place({ parts, lit, touchpad }: Pad) {
    const { frame, todo, light } = this.pose;
    const pressed = frame?.buttons ?? 0;
    this.copper.set(getComputedStyle(document.documentElement).getPropertyValue("--copper").trim());
    this.rotate();

    const down = (bit: number) => (pressed & bit ? 1 : 0);
    for (const [part, { turns, paints }] of parts) {
      const bit = BUTTONS[part];
      turns.position.copy(turns.userData.home as Vector3);
      let used: number = down(bit);
      if (part === "left" || part === "right") {
        const [x, y] = frame?.[part] ?? [0, 0];
        turns.rotation.set(y * 0.36, x * 0.36, 0);
        turns.position.z -= used * 0.02;
      } else if (part === "l2" || part === "r2") {
        used = frame?.[part] ?? 0;
        turns.rotation.x = -0.24 * used;
      } else if (part === "l1" || part === "r1") {
        turns.position.y -= used * 0.02;
      } else if (part.startsWith("dpad")) {
        // It's one piece on most controllers, so all of it tilts.
        turns.rotation.set((down(B.down) - down(B.up)) * 0.1, (down(B.right) - down(B.left)) * 0.1, 0);
      } else if (part.startsWith("paddle")) {
        // They're on the back, so in is the other way.
        turns.position.z += used * 0.018;
      } else {
        turns.position.z -= used * (part === "touchpad" ? 0.008 : 0.018);
      }
      const much = Math.max(used, todo & bit ? 0.4 : 0);
      for (const { material, color, emissive, metalness, roughness } of paints) {
        material.color.copy(color).lerp(this.copper, much);
        // Dark plastic only shows a color that shines, and a shiny surface would show the room instead.
        material.emissive.copy(emissive).lerp(this.copper, much * 0.5);
        material.metalness = metalness * (1 - much);
        material.roughness = MathUtils.lerp(roughness, 1, much);
        material.envMapIntensity = 1 - 0.6 * much;
      }
    }

    for (const material of lit) {
      if (light && !isOff(light.color)) {
        material.emissive.setRGB(light.color[0] / 255, light.color[1] / 255, light.color[2] / 255, "srgb");
        material.emissiveIntensity = 0.5 + (1.5 * light.brightness) / 100;
      } else {
        material.emissive.set(0);
      }
    }

    this.fingers.forEach((finger, i) => {
      const touch = frame?.touches[i];
      finger.visible = Boolean(touchpad && touch);
      finger.material.color.copy(this.copper);
      if (touchpad && touch) {
        finger.position.set(MathUtils.lerp(touchpad.min.x, touchpad.max.x, touch[0]), MathUtils.lerp(touchpad.max.y, touchpad.min.y, touch[1]), touchpad.max.z);
      }
    });
  }
}

let only: Stage | null = null;
export const stage = () => (only ??= new Stage());
