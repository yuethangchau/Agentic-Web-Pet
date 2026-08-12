import type { PetMood, PetVitals } from '../lib/types';
import type { Mesh } from './geometry';
import { disc, lathe, sphere, tube } from './geometry';
import type { Mat4, Vec3 } from './math';
import { clamp, mix, mixVec, multiply, noise, trs } from './math';
import type { Blob, DrawItem, GpuMesh, Material } from './renderer';

/**
 * "Byte" — a rounded blob creature. Head and body are one shape so the whole
 * character can squash and stretch as a single unit, which is what sells the
 * toy-like feel at small sizes.
 */

export type MeshName =
  | 'body' | 'sphere' | 'ear' | 'limb' | 'tail' | 'smile' | 'antenna' | 'disc';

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
    disc: disc(56)
  };
}

/* ---------------- palette ---------------- */

function rgb(hex: number): Vec3 {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

const HEALTHY = rgb(0x74dfc4);
const ILL = rgb(0x9fb894);
const BLUE = rgb(0x93a9cf);
const BELLY = rgb(0xf2fffb);
const PINK = rgb(0xff9dbb);
const DARK = rgb(0x243044);

export interface Palette {
  body: Vec3;
  belly: Vec3;
  ear: Vec3;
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

export function paletteFor(mood: PetMood, vitals: PetVitals): Palette {
  const sick = 1 - clamp(vitals.health / 70);
  const blue = 1 - clamp(vitals.joy / 70);
  const grime = 1 - clamp(vitals.hygiene / 80);

  let body = mixVec(HEALTHY, ILL, sick * 0.85);
  body = mixVec(body, BLUE, blue * 0.45);
  body = mixVec(body, [0.34, 0.33, 0.30], grime * 0.35);

  const warm = clamp(vitals.health / 100);
  const backTop = mixVec(rgb(0x1b2340), rgb(0x25405c), warm);
  const backBottom = mixVec(rgb(0x0a0e1c), rgb(0x101a2c), warm);

  return {
    body,
    belly: mixVec(BELLY, body, 0.25 + grime * 0.3),
    ear: mixVec(PINK, body, 0.15 + sick * 0.4),
    cheek: mixVec(PINK, rgb(0xff7aa2), warm),
    mood: rgb(MOOD_LIGHT[mood]),
    sky: mixVec(rgb(0x4a6b8a), rgb(0x86b6d8), warm),
    ground: rgb(0x141c2e),
    backdrop: [backTop, backBottom],
    light: mixVec(rgb(0xffe8c8), rgb(0xfff4e2), warm),
    rim: mixVec(rgb(0x5f7fd8), rgb(0x8fe9ff), warm),
    glow: 0.16 + 0.22 * warm,
    grime
  };
}

/* ---------------- posing ---------------- */

export interface PoseInput {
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
}

export interface Pose {
  opaque: DrawItem[];
  blended: DrawItem[];
  blobs: Blob[];
  /** Where the head is, so particles can orbit it. */
  headY: number;
}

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

const SKIN: Omit<Material, 'color'> = { spec: 0.34, shine: 28, rim: 0.55, translucency: 0.16, ao: 0.55 };
const GLOSS: Material = { color: [1, 1, 1], spec: 1.0, shine: 90, rim: 0.3, ao: 0.15 };
/** Ink stays matte so the face never washes out under the rim light. */
const INK: Omit<Material, 'color'> = { spec: 0.18, shine: 40, rim: 0.12, ao: 0 };

export function posePet(parts: Parts, input: PoseInput): Pose {
  const { time: t, palette: p, vitals, style } = input;
  const opaque: DrawItem[] = [];
  const blended: DrawItem[] = [];

  const cheer = input.cheer;
  const hopAmp = style.hop + cheer * 0.30;
  const rate = style.rate + cheer * 0.9;
  const cycle = t * rate * Math.PI * 2;
  const rise = hopAmp > 0.005 ? Math.pow(Math.max(0, Math.sin(cycle)), 0.7) : 0;
  const land = hopAmp > 0.005 ? Math.max(0, -Math.sin(cycle)) : 0;

  const breath = Math.sin(t * style.breath) * 0.5 + 0.5;
  const wobble = noise(t * 0.7) * 0.35 + noise(t * 1.9) * 0.12;

  // Volume-preserving squash: stretch on the way up, flatten on the landing.
  const sy = 1 + 0.15 * rise - 0.13 * land + (breath - 0.5) * 0.055;
  const sxz = 1 / Math.sqrt(sy);

  const hop = rise * hopAmp;
  const lean = style.slump + Math.sin(t * 0.51) * 0.02 + input.look[1] * -0.09;
  const yaw = input.look[0] * 0.42 + Math.sin(t * 0.23) * 0.07;
  const roll = wobble * style.sway + Math.sin(cycle) * 0.02 * hopAmp;

  const root = trs([0, sy + hop, 0], [lean, yaw, roll], [sxz, sy, sxz]);
  const at = (pos: Vec3, rot: Vec3, scale: Vec3): Mat4 => multiply(root, trs(pos, rot, scale));

  const skin = (color: Vec3, extra: Partial<Material> = {}): Material => ({ ...SKIN, ...extra, color, rimColor: p.rim });

  /* body + belly */
  opaque.push({ mesh: parts.body, matrix: multiply(root, trs([0, 0, 0], [0, 0, 0], [0.98, 1, 0.98])), material: skin(p.body) });
  opaque.push({
    mesh: parts.sphere,
    matrix: at([0, -0.32, 0.50], [0.12, 0, 0], [0.54, 0.48, 0.48]),
    material: skin(p.belly, { rim: 0.25, spec: 0.2 })
  });

  /* ears — droop is the loudest mood signal at a glance */
  for (const side of [-1, 1]) {
    const flop = style.droop * 0.95 - cheer * 0.3;
    const flick = Math.sin(t * 2.1 + side) * 0.05 * (1 - style.droop);
    const rot: Vec3 = [-0.22 + flop * 0.5, side * 0.22, side * (-0.42 - flop + flick)];
    opaque.push({ mesh: parts.ear, matrix: at([side * 0.42, 0.92, -0.04], rot, [0.30, 0.58, 0.25]), material: skin(p.body) });
    opaque.push({
      mesh: parts.ear,
      matrix: at([side * 0.42, 0.92, 0.05], rot, [0.18, 0.45, 0.15]),
      material: skin(p.ear, { rim: 0.2, translucency: 0.5 })
    });
  }

  /* antenna: a mood light that stays readable even when the face is turned away */
  opaque.push({ mesh: parts.antenna, matrix: at([0, 0.9, -0.06], [-0.1 + wobble * 0.1, 0, wobble * 0.22], [0.9, 0.38, 0.9]), material: skin(p.body, { rim: 0.3 }) });
  opaque.push({
    mesh: parts.sphere,
    matrix: at([wobble * 0.06, 1.22, -0.1], [0, 0, 0], [0.13, 0.13, 0.13]),
    material: { color: p.mood, emissive: [p.mood[0] * 0.55, p.mood[1] * 0.55, p.mood[2] * 0.55], spec: 0.9, shine: 60, rim: 0.9, rimColor: p.mood, ao: 0 }
  });

  /* limbs */
  for (const side of [-1, 1]) {
    const swing = Math.sin(cycle + (side > 0 ? 0 : Math.PI)) * (0.25 + hopAmp) * (1 - style.droop * 0.6);
    opaque.push({
      mesh: parts.limb,
      matrix: at([side * 0.80, -0.04, 0.18], [swing * 0.4, 0, side * (1.15 + style.droop * 0.3) + swing * 0.3], [0.19, 0.40, 0.19]),
      material: skin(p.body)
    });
    opaque.push({
      mesh: parts.sphere,
      matrix: at([side * 0.36, -0.90, 0.30], [0.1, side * 0.14, 0], [0.30, 0.19, 0.36]),
      material: skin(p.body, { ao: 0.85 })
    });
  }

  /* tail */
  opaque.push({
    mesh: parts.tail,
    matrix: at([0, -0.30, -0.78], [0.25, Math.sin(t * style.wag * 3.4) * 0.5 * (1 - style.droop * 0.7), 0], [0.42, 0.42, 0.42]),
    material: skin(p.body)
  });

  /* face */
  const open = clamp(style.eyeOpen * (1 - input.blink) + cheer * 0.2);
  const gaze: Vec3 = [input.look[0] * 0.045, input.look[1] * 0.04, 0];

  for (const side of [-1, 1]) {
    const x = side * 0.33;
    if (open > 0.14) {
      opaque.push({
        mesh: parts.sphere,
        matrix: at([x, 0.33, 0.70], [0, side * 0.2, 0], [0.235, 0.29 * open, 0.20]),
        material: { color: [0.99, 0.99, 1], spec: 0.55, shine: 70, rim: 0.35, rimColor: p.rim, ao: 0.1 }
      });
      opaque.push({
        mesh: parts.sphere,
        matrix: at([x + gaze[0], 0.33 + gaze[1] * open, 0.855], [0, 0, 0], [0.125, 0.135 * open, 0.09]),
        material: { color: DARK, spec: 0.9, shine: 120, rim: 0.5, rimColor: p.mood, ao: 0 }
      });      opaque.push({
        mesh: parts.sphere,
        matrix: at([x + gaze[0] - side * 0.045, 0.40 + gaze[1] * open, 0.90], [0, 0, 0], [0.048, 0.05 * open, 0.04]),
        material: GLOSS
      });
      opaque.push({
        mesh: parts.sphere,
        matrix: at([x + gaze[0] + side * 0.05, 0.27 + gaze[1] * open, 0.89], [0, 0, 0], [0.026, 0.027 * open, 0.022]),
        material: { ...GLOSS, spec: 0.6 }
      });
    } else {
      // Joy closes the eyes into peaks; low moods leave a flat, tired curve.
      const curve = style.smile > 0.6 ? -1 : 1;
      opaque.push({
        mesh: parts.smile,
        matrix: at([x, 0.35, 0.87], [0, side * 0.18, side * 0.1], [0.21, 0.15 * curve, 0.14]),
        material: { ...INK, color: DARK }
      });
    }

    blended.push({
      mesh: parts.sphere,
      matrix: at([side * 0.55, 0.13, 0.68], [0, side * 0.4, 0], [0.21, 0.14, 0.17]),
      material: { color: p.cheek, alpha: 0.62 + 0.2 * clamp(vitals.joy / 100), spec: 0.1, rim: 0.4, rimColor: p.cheek, ao: 0.2 }
    });
  }

  const smile = clamp(style.smile + cheer * 0.6, -1, 1);
  opaque.push({
    mesh: parts.smile,
    matrix: at([0, 0.10 + smile * 0.02, 0.985], [0, 0, 0], [0.26, 0.22 * (smile >= 0 ? Math.max(0.35, smile) : smile), 0.24]),
    material: { ...INK, color: DARK }
  });

  /* neglect: smudges that build up as hygiene falls */
  if (p.grime > 0.08) {
    const spots: Vec3[] = [[-0.55, -0.35, 0.62], [0.62, 0.42, 0.42], [-0.18, 0.68, 0.62], [0.30, -0.62, 0.60]];
    spots.forEach((spot, i) => {
      blended.push({
        mesh: parts.sphere,
        matrix: at(spot, [0, 0, i], [0.15 + i * 0.02, 0.10, 0.09]),
        material: { color: [0.24, 0.22, 0.18], alpha: clamp(p.grime - 0.08) * 0.5, spec: 0, rim: 0.1, ao: 0 }
      });
    });
  }

  /* a private rain cloud when things are grim */
  if (input.gloom > 0.02) {
    const puffs: Vec3[] = [[-0.40, 2.42, -0.35], [0.02, 2.54, -0.3], [0.44, 2.40, -0.32]];
    puffs.forEach((puff, i) => {
      blended.push({
        mesh: parts.sphere,
        matrix: trs([puff[0] + wobble * 0.05, puff[1], puff[2]], [0, 0, 0], [0.34 - i * 0.02, 0.21, 0.26]),
        material: { color: [0.44, 0.47, 0.55], alpha: 0.92 * input.gloom, spec: 0.1, rim: 0.5, rimColor: p.rim, ao: 0 }
      });
    });
  }

  const shade = 0.55 - rise * 0.22;
  const blobs: Blob[] = [
    {
      mesh: parts.disc,
      matrix: trs([0, 0.02, 0.05], [0, 0, 0], [1.15 - rise * 0.25, 1, 0.85 - rise * 0.2]),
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

  return { opaque, blended, blobs, headY: sy + hop + 0.9 };
}

/** Eases the pet between moods so a stat change never snaps. */
export function blendVitals(from: PetVitals, to: PetVitals, t: number): PetVitals {
  return {
    health: mix(from.health, to.health, t),
    energy: mix(from.energy, to.energy, t),
    focus: mix(from.focus, to.focus, t),
    hygiene: mix(from.hygiene, to.hygiene, t),
    joy: mix(from.joy, to.joy, t)
  };
}
