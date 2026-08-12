import type { PetAccessory, PetMood, PetSpecies, PetStress, PetVitals } from '../lib/types';
import type { Mesh } from './geometry';
import { box, cone, cylinder, disc, lathe, sphere, torus, tube } from './geometry';
import type { Mat4, Vec3 } from './math';
import { clamp, mix, mixVec, multiply, noise, trs } from './math';
import type { Blob, DrawItem, GpuMesh, Material } from './renderer';

/** Everything both characters are built from: meshes, colours, rig maths and costumes. */

export type MeshName =
  | 'body' | 'sphere' | 'ear' | 'limb' | 'tail' | 'smile' | 'antenna'
  | 'disc' | 'cylinder' | 'cone' | 'torus' | 'box' | 'drop';

export type Parts = Record<MeshName, GpuMesh>;

export function buildMeshes(): Record<MeshName, Mesh> {
  return {
    // A pear-ish egg: wide and heavy near the ground, tapering to a soft crown.
    body: lathe((v) => {
      const a = v * Math.PI;
      const r = Math.sin(a) * (1.0 - 0.20 * v + 0.10 * Math.sin(a));
      return [r, -Math.cos(a) * 0.96 + 0.04];
    }, 52, 40),
    sphere: sphere(40, 28),
    ear: lathe((v) => {
      const a = v * Math.PI;
      return [Math.pow(Math.sin(a), 0.8) * (1 - 0.52 * v), -Math.cos(a)];
    }, 30, 24),
    // A true capsule: the round caps become the hands and feet of each limb.
    limb: lathe((v) => {
      const y = v * 2 - 1;
      const straight = 0.5;
      const bulge = Math.abs(y) - straight;
      return [bulge <= 0 ? 1 : Math.sqrt(Math.max(0, 1 - (bulge / (1 - straight)) ** 2)), y];
    }, 26, 22),
    tail: tube(
      (t) => [0, Math.sin(t * 2.2) * 0.35 + t * 0.55, -t * 1.15],
      (t) => 0.26 * (1 - 0.62 * t) + 0.06 * Math.sin(t * Math.PI),
      22,
      16
    ),
    // Half a torus bent back at the tips so it hugs the face; flipped on Y it frowns.
    smile: tube(
      (t) => {
        const a = Math.PI * (0.15 + 0.7 * t);
        return [Math.cos(a), -Math.sin(a) * 0.85, -0.2 * Math.cos(a) * Math.cos(a)];
      },
      () => 0.17,
      20,
      12
    ),
    antenna: tube((t) => [0, t, -0.12 * t * t], (t) => 0.075 * (1 - 0.35 * t), 12, 10),
    // A teardrop, point up: the duck tail and the hair fringe both come from this.
    drop: lathe((v) => {
      const a = v * Math.PI;
      return [Math.pow(Math.sin(a), 0.75) * (1 - 0.62 * v * v), -Math.cos(a)];
    }, 30, 24),
    disc: disc(56),
    cylinder: cylinder(),
    cone: cone(),
    torus: torus(0.2),
    box: box()
  };
}

/* ---------------- palette ---------------- */

export function rgb(hex: number): Vec3 {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

export const DARK = rgb(0x243044);
export const WHITE = rgb(0xfdfdff);

const PINK = rgb(0xff9dbb);
const ILL = rgb(0x9fb894);
const BLUE = rgb(0x93a9cf);

interface SpeciesColors {
  body: number;
  belly: number;
  accent: number;
  iris: number;
  mood: number;
}

const SPECIES: Record<PetSpecies, SpeciesColors> = {
  byte: { body: 0x74dfc4, belly: 0xf2fffb, accent: 0xff9dbb, iris: 0x243044, mood: 0x6ee7b7 },
  gugu: { body: 0xffd23f, belly: 0xfff6e0, accent: 0xff9a3c, iris: 0x3a2418, mood: 0xffc94d }
};

export interface Palette {
  body: Vec3;
  belly: Vec3;
  accent: Vec3;
  iris: Vec3;
  cheek: Vec3;
  mood: Vec3;
  sky: Vec3;
  ground: Vec3;
  backdrop: [Vec3, Vec3];
  light: Vec3;
  rim: Vec3;
  glow: number;
  grime: number;
}

const MOOD_LIGHT: Record<PetMood, number> = {
  ecstatic: 0x54f0c8,
  happy: 0x6ee7b7,
  content: 0x8fd3f4,
  bored: 0xc8b6ff,
  sleepy: 0x9aa7d8,
  sad: 0x7f9cd1,
  sick: 0xc9d86a
};

export function paletteFor(species: PetSpecies, mood: PetMood, vitals: PetVitals): Palette {
  const own = SPECIES[species];
  const sick = 1 - clamp(vitals.health / 70);
  const blue = 1 - clamp(vitals.joy / 70);
  const grime = 1 - clamp(vitals.hygiene / 80);

  let body = mixVec(rgb(own.body), ILL, sick * 0.85);
  body = mixVec(body, BLUE, blue * 0.45);
  body = mixVec(body, [0.34, 0.33, 0.30], grime * 0.35);

  const warm = clamp(vitals.health / 100);
  return {
    body,
    belly: mixVec(rgb(own.belly), body, 0.25 + grime * 0.3),
    accent: mixVec(rgb(own.accent), body, 0.1 + sick * 0.35),
    iris: rgb(own.iris),
    cheek: mixVec(PINK, rgb(0xff7aa2), warm),
    mood: rgb(MOOD_LIGHT[mood]),
    sky: mixVec(rgb(0x4a6b8a), rgb(0x86b6d8), warm),
    ground: rgb(0x141c2e),
    backdrop: [
      mixVec(rgb(0x1b2340), rgb(0x25405c), warm),
      mixVec(rgb(0x0a0e1c), rgb(0x101a2c), warm)
    ],
    light: mixVec(rgb(0xffe8c8), rgb(0xfff4e2), warm),
    rim: mixVec(rgb(0x5f7fd8), rgb(0x8fe9ff), warm),
    glow: 0.16 + 0.22 * warm,
    grime
  };
}

/* ---------------- mood styles ---------------- */

export interface MoodStyle {
  hop: number;
  rate: number;
  breath: number;
  eyeOpen: number;
  smile: number;
  droop: number;
  slump: number;
  sway: number;
  wag: number;
}

export const MOOD_STYLE: Record<PetMood, MoodStyle> = {
  ecstatic: { hop: 0.26, rate: 1.85, breath: 2.4, eyeOpen: 0.15, smile: 1.0, droop: -0.25, slump: -0.06, sway: 0.05, wag: 1.9 },
  happy:    { hop: 0.15, rate: 1.15, breath: 1.8, eyeOpen: 1.0, smile: 0.85, droop: -0.1, slump: -0.02, sway: 0.04, wag: 1.3 },
  content:  { hop: 0.04, rate: 0.62, breath: 1.3, eyeOpen: 0.95, smile: 0.55, droop: 0.05, slump: 0.0, sway: 0.05, wag: 0.7 },
  bored:    { hop: 0.0, rate: 0.4, breath: 1.0, eyeOpen: 0.55, smile: -0.15, droop: 0.45, slump: 0.06, sway: 0.12, wag: 0.25 },
  sleepy:   { hop: 0.0, rate: 0.28, breath: 0.55, eyeOpen: 0.05, smile: 0.3, droop: 0.75, slump: 0.1, sway: 0.09, wag: 0.12 },
  sad:      { hop: 0.0, rate: 0.34, breath: 0.9, eyeOpen: 0.7, smile: -0.9, droop: 0.95, slump: 0.16, sway: 0.06, wag: 0.1 },
  sick:     { hop: 0.0, rate: 0.45, breath: 1.5, eyeOpen: 0.45, smile: -0.6, droop: 0.7, slump: 0.13, sway: 0.22, wag: 0.15 }
};

export function easeStyle(from: MoodStyle, to: MoodStyle, t: number): MoodStyle {
  const out = {} as MoodStyle;
  for (const key of Object.keys(to) as (keyof MoodStyle)[]) out[key] = mix(from[key], to[key], t);
  return out;
}

export const SKIN: Omit<Material, 'color'> = { spec: 0.34, shine: 28, rim: 0.55, translucency: 0.16, ao: 0.55 };
export const GLOSS: Material = { color: [1, 1, 1], spec: 1.0, shine: 90, rim: 0.3, ao: 0.15 };
/** Ink stays matte so a face never washes out under the rim light. */
export const INK: Omit<Material, 'color'> = { spec: 0.18, shine: 40, rim: 0.12, ao: 0 };
export const CLOTH: Omit<Material, 'color'> = { spec: 0.12, shine: 18, rim: 0.3, ao: 0.4 };

/* ---------------- rig ---------------- */

export interface PoseInput {
  species: PetSpecies;
  time: number;
  style: MoodStyle;
  vitals: PetVitals;
  palette: Palette;
  /** Pointer position in -1..1, used for the head turn and eye tracking. */
  look: [number, number];
  /** 0-1 impulse from a click or a fresh reward. */
  cheer: number;
  blink: number;
  /** 0-1 rain-cloud weather, eased so gloom rolls in rather than snapping. */
  gloom: number;
  stress: PetStress;
  /** 0-1 eased collapse, so passing out is a fall rather than a cut. */
  faint: number;
  accessory: PetAccessory;
  /** World X the pet should walk to, used by the mini-games. */
  driftX: number;
}

export interface Pose {
  opaque: DrawItem[];
  blended: DrawItem[];
  blobs: Blob[];
  headY: number;
}

/** Places a part in body-local space, already carrying the root transform. */
export type Place = (pos: Vec3, rot: Vec3, scale: Vec3) => Mat4;

export interface Rig {
  at: Place;
  root: Mat4;
  cycle: number;
  rise: number;
  wobble: number;
  breath: number;
  sy: number;
  /** 0 calm .. 1 frantic, the amount of pacing and fidgeting. */
  fret: number;
  paceX: number;
  hop: number;
  skin: (color: Vec3, extra?: Partial<Material>) => Material;
}

const FRET: Record<PetStress, number> = { calm: 0, anxious: 0.45, panicking: 1, fainted: 0 };

export function buildRig(input: PoseInput): Rig {
  const { time: t, style, palette: p } = input;
  const fret = FRET[input.stress] * (1 - input.faint);

  const hopAmp = style.hop + input.cheer * 0.3 + fret * 0.05;
  const rate = style.rate + input.cheer * 0.9 + fret * 1.4;
  const cycle = t * rate * Math.PI * 2;
  const rise = hopAmp > 0.005 ? Math.pow(Math.max(0, Math.sin(cycle)), 0.7) : 0;
  const land = hopAmp > 0.005 ? Math.max(0, -Math.sin(cycle)) : 0;

  const breath = Math.sin(t * style.breath) * 0.5 + 0.5;
  const wobble = noise(t * 0.7) * 0.35 + noise(t * 1.9) * 0.12;

  // Volume-preserving squash: stretch on the way up, flatten on the landing.
  const sy = 1 + 0.15 * rise - 0.13 * land + (breath - 0.5) * 0.055;
  const sxz = 1 / Math.sqrt(sy);
  const hop = rise * hopAmp;

  // Overloaded pets walk it off: a nervous shuffle across the stage.
  const paceRate = t * (1.3 + fret * 1.4);
  const paceX = fret * 0.62 * Math.sin(paceRate);
  const paceLean = -Math.cos(paceRate) * fret * 0.22 + noise(t * 9) * fret * 0.05;

  const lean = mix(style.slump + Math.sin(t * 0.51) * 0.02 + input.look[1] * -0.09, 0.1, input.faint);
  const yaw = mix(input.look[0] * 0.42 + Math.sin(t * 0.23) * 0.07 + paceLean * 0.8, 0, input.faint);
  const roll = mix(wobble * style.sway + Math.sin(cycle) * 0.02 * hopAmp + paceLean, -1.45, input.faint);

  // Tipping over swings the body sideways, so slide back to keep it in frame.
  const baseX = paceX + input.driftX - 0.62 * input.faint;
  const root = trs([baseX, mix(sy + hop, 0.72, input.faint), 0], [lean, yaw, roll], [sxz, sy, sxz]);

  return {
    root,
    at: (pos, rot, scale) => multiply(root, trs(pos, rot, scale)),
    cycle,
    rise,
    wobble,
    breath,
    sy,
    fret,
    paceX: baseX,
    hop,
    skin: (color, extra = {}) => ({ ...SKIN, ...extra, color, rimColor: p.rim })
  };
}

/* ---------------- shared face parts ---------------- */

export interface EyeSpec {
  /** Half-separation, height and depth of one eye in body-local space. */
  centre: Vec3;
  sclera: Vec3;
  iris: number;
  irisColor: Vec3;
  open: number;
  gaze: [number, number];
  faint: number;
  /** Decides whether closed eyes read as a happy peak or a tired curve. */
  smile: number;
  rim: Vec3;
  lash?: boolean;
}

export function drawEyes(out: DrawItem[], parts: Parts, at: Place, spec: EyeSpec): void {
  const [hx, y, z] = spec.centre;
  const [sx, sy, sz] = spec.sclera;
  const open = spec.open;

  for (const side of [-1, 1]) {
    const x = side * hx;

    if (spec.faint > 0.5) {
      // Crossed eyes: two strokes of the mouth arc, flattened into an X.
      for (const tilt of [0.7, -0.7]) {
        out.push({
          mesh: parts.smile,
          matrix: at([x, y, z + sz * 0.75], [0, side * 0.18, tilt], [sx * 0.8, 0.03, sz * 0.5]),
          material: { ...INK, color: DARK }
        });
      }
      continue;
    }

    if (open > 0.14) {
      out.push({
        mesh: parts.sphere,
        matrix: at([x, y, z], [0, side * 0.2, 0], [sx, sy * open, sz]),
        material: { color: WHITE, spec: 0.55, shine: 70, rim: 0.35, rimColor: spec.rim, ao: 0.1 }
      });
      const gx = spec.gaze[0] * sx * 0.2;
      const gy = spec.gaze[1] * sy * 0.15 * open;
      out.push({
        mesh: parts.sphere,
        matrix: at([x + gx, y + gy, z + sz * 0.8], [0, 0, 0], [sx * spec.iris, sy * spec.iris * open, sz * 0.5]),
        material: { color: spec.irisColor, spec: 0.9, shine: 120, rim: 0.5, rimColor: spec.rim, ao: 0 }
      });
      out.push({
        mesh: parts.sphere,
        matrix: at(
          [x + gx - side * sx * 0.2, y + gy + sy * 0.24, z + sz * 1.02],
          [0, 0, 0],
          [sx * 0.22, sy * 0.19 * open, sz * 0.2]
        ),
        material: GLOSS
      });
      out.push({
        mesh: parts.sphere,
        matrix: at(
          [x + gx + side * sx * 0.22, y + gy - sy * 0.22, z + sz * 1.0],
          [0, 0, 0],
          [sx * 0.12, sy * 0.1 * open, sz * 0.12]
        ),
        material: { ...GLOSS, spec: 0.6 }
      });
      if (spec.lash) {
        // Tracks the lid rather than floating above it, which would read as an angry brow.
        out.push({
          mesh: parts.smile,
          matrix: at(
            [x, y + sy * (0.5 + 0.3 * open), z + sz * 0.55],
            [0, side * 0.16, side * 0.04],
            [sx * 0.95, -sy * 0.2, sz * 0.45]
          ),
          material: { ...INK, color: DARK }
        });
      }
    } else {
      const curve = spec.smile > 0.6 ? -1 : 1;
      out.push({
        mesh: parts.smile,
        matrix: at([x, y, z + sz * 0.7], [0, side * 0.18, side * 0.1], [sx * 0.9, sy * 0.5 * curve, sz * 0.7]),
        material: { ...INK, color: DARK }
      });
    }
  }
}

/* ---------------- costumes ---------------- */

/**
 * Props are authored in two unit spaces so one costume fits both characters:
 * `head` is the skull (crown at y 0.85), `face` is the eye plane (one eye at x 1).
 */
export function costume(
  kind: PetAccessory,
  parts: Parts,
  head: Place,
  face: Place,
  p: Palette
): DrawItem[] {
  const out: DrawItem[] = [];
  const cloth = (color: Vec3, extra: Partial<Material> = {}): Material => ({ ...CLOTH, ...extra, color, rimColor: p.rim });

  const NAVY = rgb(0x1e2a4a);
  const GOLD = rgb(0xf2c14e);
  const BLACK = rgb(0x14161f);
  const CREAM = rgb(0xfbfbf7);

  if (kind === 'grad') {
    out.push({ mesh: parts.cylinder, matrix: head([0, 0.72, -0.05], [0.06, 0, 0], [0.52, 0.16, 0.5]), material: cloth(NAVY) });
    out.push({ mesh: parts.box, matrix: head([0, 0.88, -0.05], [0.06, 0.5, 0], [0.8, 0.035, 0.8]), material: cloth(NAVY) });
    out.push({ mesh: parts.sphere, matrix: head([0, 0.94, -0.05], [0, 0, 0], [0.08, 0.05, 0.08]), material: cloth(GOLD, { spec: 0.5 }) });
    out.push({ mesh: parts.antenna, matrix: head([0.36, 0.91, 0.26], [0.5, 0, 0.35], [0.45, 0.45, 0.45]), material: cloth(GOLD, { spec: 0.5 }) });
    out.push({ mesh: parts.sphere, matrix: head([0.5, 0.62, 0.36], [0, 0, 0], [0.06, 0.12, 0.06]), material: cloth(GOLD, { spec: 0.5 }) });
  }

  if (kind === 'pirate') {
    out.push({ mesh: parts.sphere, matrix: head([0, 0.78, -0.05], [0.08, 0, 0], [0.62, 0.4, 0.56]), material: cloth(BLACK) });
    out.push({ mesh: parts.torus, matrix: head([0, 0.68, -0.05], [0.08, 0, 0], [0.86, 0.22, 0.76]), material: cloth(BLACK) });
    out.push({ mesh: parts.sphere, matrix: head([0, 0.86, 0.42], [0, 0, 0], [0.12, 0.14, 0.08]), material: cloth(CREAM, { rim: 0.5 }) });
  }

  if (kind === 'chef') {
    out.push({ mesh: parts.cylinder, matrix: head([0, 0.74, -0.04], [0.05, 0, 0], [0.52, 0.14, 0.5]), material: cloth(CREAM) });
    out.push({ mesh: parts.sphere, matrix: head([0, 1.0, -0.04], [0, 0, 0], [0.62, 0.44, 0.58]), material: cloth(CREAM) });
    out.push({ mesh: parts.sphere, matrix: head([-0.27, 0.92, 0.07], [0, 0, 0], [0.3, 0.27, 0.28]), material: cloth(CREAM) });
    out.push({ mesh: parts.sphere, matrix: head([0.25, 0.93, -0.13], [0, 0, 0], [0.28, 0.25, 0.27]), material: cloth(CREAM) });
  }

  if (kind === 'visor') {
    const cyan = rgb(0x4ce0ff);
    out.push({ mesh: parts.smile, matrix: face([0, -0.05, 0.75], [0, 0, 0], [1.75, -0.62, 0.8]), material: cloth(BLACK, { spec: 0.4 }) });
    out.push({
      mesh: parts.smile,
      matrix: face([0, -0.05, 0.9], [0, 0, 0], [1.55, -0.45, 0.7]),
      material: { color: cyan, emissive: [cyan[0] * 0.6, cyan[1] * 0.6, cyan[2] * 0.6], spec: 0.9, shine: 80, rim: 0.8, rimColor: cyan, ao: 0 }
    });
  }

  if (kind === 'glasses') {
    for (const side of [-1, 1]) {
      out.push({
        mesh: parts.torus,
        matrix: face([side * 0.82, 0.02, 0.86], [Math.PI / 2, 0, 0], [0.66, 0.25, 0.66]),
        material: cloth(NAVY, { spec: 0.5, shine: 60 })
      });
    }
    out.push({ mesh: parts.box, matrix: face([0, 0.02, 0.88], [0, 0, 0], [0.22, 0.04, 0.04]), material: cloth(NAVY, { spec: 0.5 }) });
  }

  return out;
}

/* ---------------- shared scenery ---------------- */

export function groundBlobs(parts: Parts, rig: Rig, p: Palette, vitals: PetVitals, faint: number): Blob[] {
  const shade = 0.55 - rig.rise * 0.22;
  return [
    {
      mesh: parts.disc,
      matrix: trs([rig.paceX, 0.02, 0.05], [0, 0, 0], [mix(1.15, 1.5, faint) - rig.rise * 0.25, 1, 0.85 - rig.rise * 0.2]),
      color: [0.02, 0.03, 0.06],
      strength: shade,
      falloff: 1.7
    },
    {
      mesh: parts.disc,
      matrix: trs([0, 0.005, 0], [0, 0, 0], [2.9, 1, 2.2]),
      color: p.mood,
      strength: 0.14 + 0.1 * clamp(vitals.health / 100),
      falloff: 2.6
    }
  ];
}

/** The rain cloud that follows a pet through a bad day. */
export function rainCloud(out: DrawItem[], parts: Parts, p: Palette, gloom: number, wobble: number): void {
  if (gloom <= 0.02) return;
  const puffs: Vec3[] = [[-0.40, 2.42, -0.35], [0.02, 2.54, -0.3], [0.44, 2.40, -0.32]];
  puffs.forEach((puff, i) => {
    out.push({
      mesh: parts.sphere,
      matrix: trs([puff[0] + wobble * 0.05, puff[1], puff[2]], [0, 0, 0], [0.34 - i * 0.02, 0.21, 0.26]),
      material: { color: [0.44, 0.47, 0.55], alpha: 0.92 * gloom, spec: 0.1, rim: 0.5, rimColor: p.rim, ao: 0 }
    });
  });
}

/** Smudges that build up as hygiene falls. */
export function grime(out: DrawItem[], parts: Parts, at: Place, amount: number, spots: Vec3[]): void {
  if (amount <= 0.08) return;
  spots.forEach((spot, i) => {
    out.push({
      mesh: parts.sphere,
      matrix: at(spot, [0, 0, i], [0.15 + i * 0.02, 0.1, 0.09]),
      material: { color: [0.24, 0.22, 0.18], alpha: clamp(amount - 0.08) * 0.5, spec: 0, rim: 0.1, ao: 0 }
    });
  });
}
