import type { PetVitals } from '../lib/types';
import type { SpeciesPose } from './byte';
import { poseByte } from './byte';
import { poseGugu } from './gugu';
import { mix } from './math';
import type { Parts, Pose, PoseInput, Rig } from './rig';
import { buildRig, costume, groundBlobs, rainCloud } from './rig';

export type { MeshName, MoodStyle, Palette, Parts, Pose, PoseInput } from './rig';
export { MOOD_STYLE, buildMeshes, easeStyle, paletteFor } from './rig';

type SpeciesPoser = (parts: Parts, input: PoseInput, rig: Rig) => SpeciesPose;

const SPECIES: Record<string, SpeciesPoser> = { byte: poseByte, gugu: poseGugu };

export function posePet(parts: Parts, input: PoseInput): Pose {
  const rig = buildRig(input);
  const pose = (SPECIES[input.species] ?? poseByte)(parts, input, rig);

  // Costumes come off when the pet passes out; nothing is being read at that point.
  if (input.accessory !== 'none' && input.faint < 0.5) {
    pose.opaque.push(...costume(input.accessory, parts, pose.head, pose.face, input.palette));
  }
  rainCloud(pose.blended, parts, input.palette, input.gloom, rig.wobble);

  return {
    opaque: pose.opaque,
    blended: pose.blended,
    blobs: groundBlobs(parts, rig, input.palette, input.vitals, input.faint),
    headY: pose.headY
  };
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
