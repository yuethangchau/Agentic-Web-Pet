import type { Vec3 } from './math';
import { clamp, multiply, trs } from './math';
import type { DrawItem } from './renderer';
import type { Parts, Place, PoseInput, Rig } from './rig';
import { DARK, GLOSS, INK, drawEyes, grime } from './rig';

/**
 * "Byte" — a rounded blob creature. Head and body are one shape so the whole
 * character can squash and stretch as a single unit, which is what sells the
 * toy-like feel at small sizes.
 */

export interface SpeciesPose {
  opaque: DrawItem[];
  blended: DrawItem[];
  /** Unit-skull space for hats; unit-eye space for glasses and visors. */
  head: Place;
  face: Place;
  headY: number;
}

const GRIME_SPOTS: Vec3[] = [[-0.55, -0.35, 0.62], [0.62, 0.42, 0.42], [-0.18, 0.68, 0.62], [0.30, -0.62, 0.60]];

export function poseByte(parts: Parts, input: PoseInput, rig: Rig): SpeciesPose {
  const { time: t, palette: p, vitals, style } = input;
  const { at, skin, cycle, wobble, fret } = rig;
  const opaque: DrawItem[] = [];
  const blended: DrawItem[] = [];

  opaque.push({
    mesh: parts.body,
    matrix: multiply(rig.root, trs([0, 0, 0], [0, 0, 0], [0.98, 1, 0.98])),
    material: skin(p.body)
  });
  opaque.push({
    mesh: parts.sphere,
    matrix: at([0, -0.32, 0.50], [0.12, 0, 0], [0.54, 0.48, 0.48]),
    material: skin(p.belly, { rim: 0.25, spec: 0.2 })
  });

  /* ears — droop is the loudest mood signal at a glance */
  for (const side of [-1, 1]) {
    const flop = style.droop * 0.95 - input.cheer * 0.3;
    const flick = Math.sin(t * (2.1 + fret * 6) + side) * (0.05 + fret * 0.12) * (1 - style.droop);
    const rot: Vec3 = [-0.22 + flop * 0.5, side * 0.22, side * (-0.42 - flop + flick)];
    opaque.push({ mesh: parts.ear, matrix: at([side * 0.42, 0.92, -0.04], rot, [0.30, 0.58, 0.25]), material: skin(p.body) });
    opaque.push({
      mesh: parts.ear,
      matrix: at([side * 0.42, 0.92, 0.05], rot, [0.18, 0.45, 0.15]),
      material: skin(p.accent, { rim: 0.2, translucency: 0.5 })
    });
  }

  /* antenna: a mood light that stays readable even when the face is turned away */
  opaque.push({
    mesh: parts.antenna,
    matrix: at([0, 0.9, -0.06], [-0.1 + wobble * 0.1, 0, wobble * 0.22], [0.9, 0.38, 0.9]),
    material: skin(p.body, { rim: 0.3 })
  });
  opaque.push({
    mesh: parts.sphere,
    matrix: at([wobble * 0.06, 1.22, -0.1], [0, 0, 0], [0.13, 0.13, 0.13]),
    material: {
      color: p.mood,
      emissive: [p.mood[0] * 0.55, p.mood[1] * 0.55, p.mood[2] * 0.55],
      spec: 0.9, shine: 60, rim: 0.9, rimColor: p.mood, ao: 0
    }
  });

  /* limbs */
  for (const side of [-1, 1]) {
    const swing = Math.sin(cycle + (side > 0 ? 0 : Math.PI)) * (0.25 + style.hop + fret * 0.5) * (1 - style.droop * 0.6);
    opaque.push({
      mesh: parts.limb,
      matrix: at(
        [side * 0.80, -0.04, 0.18],
        [swing * 0.4, 0, side * (1.15 + style.droop * 0.3) + swing * 0.3],
        [0.19, 0.40, 0.19]
      ),
      material: skin(p.body)
    });
    opaque.push({
      mesh: parts.sphere,
      matrix: at([side * 0.36, -0.90, 0.30], [0.1, side * 0.14, 0], [0.30, 0.19, 0.36]),
      material: skin(p.body, { ao: 0.85 })
    });
  }

  opaque.push({
    mesh: parts.tail,
    matrix: at([0, -0.30, -0.78], [0.25, Math.sin(t * style.wag * 3.4) * 0.5 * (1 - style.droop * 0.7), 0], [0.42, 0.42, 0.42]),
    material: skin(p.body)
  });

  /* face */
  drawEyes(opaque, parts, at, {
    centre: [0.33, 0.33, 0.70],
    sclera: [0.235, 0.29, 0.20],
    iris: 0.53,
    irisColor: p.iris,
    open: clamp(style.eyeOpen * (1 - input.blink) + input.cheer * 0.2),
    gaze: input.look,
    faint: input.faint,
    smile: style.smile,
    rim: p.rim
  });

  for (const side of [-1, 1]) {
    blended.push({
      mesh: parts.sphere,
      matrix: at([side * 0.55, 0.13, 0.68], [0, side * 0.4, 0], [0.21, 0.14, 0.17]),
      material: {
        color: p.cheek,
        alpha: 0.62 + 0.2 * clamp(vitals.joy / 100),
        spec: 0.1, rim: 0.4, rimColor: p.cheek, ao: 0.2
      }
    });
  }

  const smile = clamp(style.smile + input.cheer * 0.6, -1, 1);
  opaque.push({
    mesh: parts.smile,
    matrix: at(
      [0, 0.10 + smile * 0.02, 0.985],
      [0, 0, 0],
      [0.26, 0.22 * (smile >= 0 ? Math.max(0.35, smile) : smile), 0.24]
    ),
    material: { ...INK, color: input.faint > 0.5 ? DARK : DARK }
  });

  // A dropped jaw sells the panic that the pacing starts.
  if (fret > 0.7) {
    opaque.push({
      mesh: parts.sphere,
      matrix: at([0, 0.04, 0.94], [0, 0, 0], [0.13, 0.16, 0.08]),
      material: { ...INK, color: DARK }
    });
    opaque.push({
      mesh: parts.sphere,
      matrix: at([0, -0.02, 0.99], [0, 0, 0], [0.07, 0.07, 0.04]),
      material: { ...GLOSS, color: [0.9, 0.45, 0.5], spec: 0.3 }
    });
  }

  grime(blended, parts, at, p.grime, GRIME_SPOTS);

  return {
    opaque,
    blended,
    head: (pos, rot, scale) =>
      at([pos[0] * 0.88, 0.25 + pos[1] * 0.88, pos[2] * 0.88], rot, [scale[0] * 0.88, scale[1] * 0.88, scale[2] * 0.88]),
    face: (pos, rot, scale) =>
      at([pos[0] * 0.42, 0.33 + pos[1] * 0.42, 0.62 + pos[2] * 0.42], rot, [scale[0] * 0.42, scale[1] * 0.42, scale[2] * 0.42]),
    headY: rig.sy + rig.hop + 0.9
  };
}
