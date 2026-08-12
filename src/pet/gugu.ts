import type { Vec3 } from './math';
import { clamp } from './math';
import type { DrawItem, Material } from './renderer';
import type { SpeciesPose } from './byte';
import type { Parts, PoseInput, Rig } from './rig';
import { CLOTH, DARK, INK, drawEyes, grime, rgb } from './rig';

/**
 * "Gugu" — a chibi in a duck kigurumi. The hood is a separate shell from the
 * face, so the character keeps a real silhouette from any angle instead of
 * relying on a painted-on front.
 */

const SKIN_TONE = rgb(0xffdcc2);
const HAIR = rgb(0x231a1c);
const BILL = rgb(0xff9f2e);
const FOOT = rgb(0xff8c1a);

const GRIME_SPOTS: Vec3[] = [[-0.48, -0.55, 0.55], [0.52, -0.2, 0.5], [-0.3, 0.1, 0.62], [0.3, -0.8, 0.5]];

export function poseGugu(parts: Parts, input: PoseInput, rig: Rig): SpeciesPose {
  const { time: t, palette: p, vitals, style } = input;
  const { at, cycle, wobble, fret } = rig;
  const opaque: DrawItem[] = [];
  const blended: DrawItem[] = [];

  const cloth = (color: Vec3, extra: Partial<Material> = {}): Material => ({ ...CLOTH, ...extra, color, rimColor: p.rim });
  // The head leads every motion, which is what makes a big-headed chibi read as alive.
  const nod = style.droop * 0.18 + Math.sin(t * style.breath * 0.7) * 0.02 + input.look[1] * -0.05;
  const turn = input.look[0] * 0.2 + wobble * 0.05;

  /* onesie body */
  opaque.push({
    mesh: parts.body,
    matrix: at([0, -0.43, 0], [0, 0, 0], [0.86, 0.62, 0.84]),
    material: cloth(p.body)
  });
  opaque.push({
    mesh: parts.sphere,
    matrix: at([0, -0.46, 0.38], [0.1, 0, 0], [0.44, 0.36, 0.34]),
    material: cloth(p.belly, { rim: 0.25 })
  });
  // Duck tail: a little upward flick at the back.
  opaque.push({
    mesh: parts.drop,
    matrix: at([0, -0.42, -0.62], [-0.9, 0, Math.sin(t * style.wag * 3) * 0.2], [0.2, 0.3, 0.16]),
    material: cloth(p.body)
  });

  /* mitten sleeves and duck feet */
  for (const side of [-1, 1]) {
    const swing = Math.sin(cycle + (side > 0 ? 0 : Math.PI)) * (0.2 + style.hop + fret * 0.6);
    const raise = input.cheer * 1.1 - style.droop * 0.5;
    opaque.push({
      mesh: parts.limb,
      matrix: at(
        [side * 0.62, -0.32, 0.1],
        [swing * 0.35, 0, side * (1.05 - raise) + swing * 0.3],
        [0.17, 0.3, 0.17]
      ),
      material: cloth(p.body)
    });
    opaque.push({
      mesh: parts.sphere,
      matrix: at([side * 0.30, -0.95, 0.26], [0.1, side * 0.16, 0], [0.27, 0.14, 0.35]),
      material: cloth(FOOT, { ao: 0.85 })
    });
  }

  /* hood shell, then the face inside it */
  const headCentre: Vec3 = [0, 0.62, 0];
  const head = (pos: Vec3, rot: Vec3, scale: Vec3): ReturnType<typeof at> =>
    at(
      [headCentre[0] + pos[0], headCentre[1] + pos[1], headCentre[2] + pos[2]],
      [rot[0] + nod, rot[1] + turn, rot[2]],
      scale
    );

  opaque.push({ mesh: parts.sphere, matrix: head([0, 0, -0.02], [0, 0, 0], [0.98, 0.92, 0.94]), material: cloth(p.body) });

  // Hair first: the bob sits between the hood and the face.
  opaque.push({ mesh: parts.sphere, matrix: head([0, -0.02, 0.16], [0, 0, 0], [0.82, 0.8, 0.78]), material: cloth(HAIR, { spec: 0.4, shine: 50 }) });
  opaque.push({ mesh: parts.sphere, matrix: head([0, 0.26, 0.72], [0.2, 0, 0], [0.54, 0.15, 0.28]), material: cloth(HAIR, { spec: 0.4, shine: 50 }) });
  for (const side of [-1, 1]) {
    opaque.push({
      mesh: parts.sphere,
      matrix: head([side * 0.52, -0.16, 0.3], [0, 0, side * 0.16], [0.24, 0.46, 0.34]),
      material: cloth(HAIR, { spec: 0.4, shine: 50 })
    });
  }

  opaque.push({
    mesh: parts.sphere,
    matrix: head([0, -0.1, 0.52], [0.05, 0, 0], [0.6, 0.6, 0.44]),
    material: { ...CLOTH, color: SKIN_TONE, spec: 0.24, shine: 34, rim: 0.4, rimColor: p.rim, translucency: 0.2, ao: 0.2 }
  });

  /* the duck rides on top of the hood, well clear of the face */
  opaque.push({ mesh: parts.sphere, matrix: head([0, 0.6, 0.62], [0.14, 0, 0], [0.3, 0.12, 0.24]), material: cloth(BILL, { spec: 0.3 }) });
  opaque.push({ mesh: parts.sphere, matrix: head([0, 0.52, 0.58], [0.14, 0, 0], [0.24, 0.08, 0.19]), material: cloth(BILL, { spec: 0.3 }) });
  for (const side of [-1, 1]) {
    opaque.push({
      mesh: parts.sphere,
      matrix: head([side * 0.29, 0.72, 0.5], [0, 0, 0], [0.085, 0.095, 0.07]),
      material: { ...INK, color: DARK }
    });
  }

  /* mood clip: Gugu has no antenna, so the status light rides in the hair */
  opaque.push({
    mesh: parts.sphere,
    matrix: head([0.52, 0.22, 0.5], [0, 0, 0], [0.11, 0.11, 0.09]),
    material: {
      color: p.mood,
      emissive: [p.mood[0] * 0.55, p.mood[1] * 0.55, p.mood[2] * 0.55],
      spec: 0.9, shine: 60, rim: 0.9, rimColor: p.mood, ao: 0
    }
  });

  /* face — big anime eyes, lashes on */
  const eyes = (pos: Vec3, rot: Vec3, scale: Vec3): ReturnType<typeof at> => head(pos, rot, scale);
  drawEyes(opaque, parts, eyes, {
    centre: [0.235, -0.1, 0.86],
    sclera: [0.19, 0.235, 0.12],
    iris: 0.66,
    irisColor: p.iris,
    open: clamp(style.eyeOpen * (1 - input.blink) + input.cheer * 0.2),
    gaze: input.look,
    faint: input.faint,
    smile: style.smile,
    rim: p.rim,
    lash: true
  });

  for (const side of [-1, 1]) {
    blended.push({
      mesh: parts.sphere,
      matrix: head([side * 0.42, -0.26, 0.78], [0, side * 0.35, 0], [0.16, 0.1, 0.1]),
      material: { color: p.cheek, alpha: 0.66 + 0.2 * clamp(vitals.joy / 100), spec: 0.1, rim: 0.4, rimColor: p.cheek, ao: 0.2 }
    });
  }

  const smile = clamp(style.smile + input.cheer * 0.6, -1, 1);
  if (smile > 0.55 || fret > 0.7) {
    // An open, delighted mouth — the look from the reference art.
    opaque.push({ mesh: parts.sphere, matrix: head([0, -0.42, 0.92], [0, 0, 0], [0.11, 0.1, 0.06]), material: { ...INK, color: DARK } });
    opaque.push({
      mesh: parts.sphere,
      matrix: head([0, -0.45, 0.95], [0, 0, 0], [0.07, 0.05, 0.035]),
      material: { ...INK, color: [0.86, 0.42, 0.48] }
    });
  } else {
    opaque.push({
      mesh: parts.smile,
      matrix: head(
        [0, -0.4, 0.9],
        [0, 0, 0],
        [0.15, 0.13 * (smile >= 0 ? Math.max(0.35, smile) : smile), 0.1]
      ),
      material: { ...INK, color: DARK }
    });
  }

  grime(blended, parts, at, p.grime, GRIME_SPOTS);

  return {
    opaque,
    blended,
    // The hood is the head as far as hats are concerned, so they ride on top of it.
    head: (pos, rot, scale) =>
      head([pos[0] * 1.05, pos[1] * 1.05 + 0.04, pos[2] * 1.05], rot, [scale[0] * 1.05, scale[1] * 1.05, scale[2] * 1.05]),
    face: (pos, rot, scale) =>
      head([pos[0] * 0.3, -0.1 + pos[1] * 0.3, 0.62 + pos[2] * 0.3], rot, [scale[0] * 0.3, scale[1] * 0.3, scale[2] * 0.3]),
    headY: rig.sy + rig.hop + 1.4
  };
}
