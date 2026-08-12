import type { Vec3 } from './math';
import { cross, normalize } from './math';

/** Procedural meshes. Everything the pet is made of is generated from a parametric surface. */
export interface Mesh {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint16Array;
}

type Point = (u: number, v: number) => Vec3;

/**
 * Tessellates a parametric patch. `wrapU` stitches the seam by reusing the first
 * column of vertices, which keeps revolved shapes free of a shading crack.
 */
export function surface(uSteps: number, vSteps: number, point: Point, wrapU = true): Mesh {
  const cols = wrapU ? uSteps : uSteps + 1;
  const rows = vSteps + 1;
  const positions = new Float32Array(cols * rows * 3);

  for (let row = 0; row < rows; row++) {
    const v = row / vSteps;
    for (let col = 0; col < cols; col++) {
      const p = point(col / uSteps, v);
      const at = (row * cols + col) * 3;
      positions[at] = p[0];
      positions[at + 1] = p[1];
      positions[at + 2] = p[2];
    }
  }

  const indices: number[] = [];
  for (let row = 0; row < rows - 1; row++) {
    for (let col = 0; col < cols - (wrapU ? 0 : 1); col++) {
      const next = (col + 1) % cols;
      const a = row * cols + col;
      const b = row * cols + next;
      const c = (row + 1) * cols + col;
      const d = (row + 1) * cols + next;
      indices.push(a, c, b, b, c, d);
    }
  }

  return finish(positions, new Uint16Array(indices));
}

/** Surface of revolution around Y. `profile(v)` returns `[radius, y]`. */
export function lathe(profile: (v: number) => [number, number], uSteps = 44, vSteps = 34): Mesh {
  return surface(uSteps, vSteps, (u, v) => {
    const [r, y] = profile(v);
    const a = u * Math.PI * 2;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });
}

export function sphere(uSteps = 44, vSteps = 30): Mesh {
  return lathe((v) => [Math.sin(v * Math.PI), -Math.cos(v * Math.PI)], uSteps, vSteps);
}

/** Swept circle along an arbitrary path, used for the tail and the smile. */
export function tube(
  path: (t: number) => Vec3,
  radius: (t: number) => number,
  steps = 26,
  segments = 18
): Mesh {
  return surface(segments, steps, (u, v) => {
    const center = path(v);
    const ahead = path(Math.min(1, v + 0.01));
    const behind = path(Math.max(0, v - 0.01));
    const tangent = normalize([ahead[0] - behind[0], ahead[1] - behind[1], ahead[2] - behind[2]]);
    // Any stable reference works while the path never runs parallel to it.
    const reference: Vec3 = Math.abs(tangent[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
    const side = normalize(cross(tangent, reference));
    const up = cross(tangent, side);
    const a = u * Math.PI * 2;
    const r = radius(v);
    const cos = Math.cos(a) * r;
    const sin = Math.sin(a) * r;
    return [
      center[0] + side[0] * cos + up[0] * sin,
      center[1] + side[1] * cos + up[1] * sin,
      center[2] + side[2] * cos + up[2] * sin
    ];
  });
}

/** Flat unit disc on the XZ plane — the contact shadow. */
export function disc(segments = 48): Mesh {
  const positions = new Float32Array((segments + 1) * 3);
  const normals = new Float32Array((segments + 1) * 3);
  const indices: number[] = [];
  normals[1] = 1;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const at = (i + 1) * 3;
    positions[at] = Math.cos(a);
    positions[at + 2] = Math.sin(a);
    normals[at + 1] = 1;
    indices.push(0, i + 1, ((i + 1) % segments) + 1);
  }
  return { positions, normals, indices: new Uint16Array(indices) };
}

/** Capped cylinder spanning -1..1 on Y, radius 1. */
export function cylinder(segments = 32): Mesh {
  return lathe(
    (v) => {
      if (v < 0.06) return [v / 0.06, -1];
      if (v > 0.94) return [(1 - v) / 0.06, 1];
      return [1, ((v - 0.06) / 0.88) * 2 - 1];
    },
    segments,
    18
  );
}

/** Capped cone, wide at the bottom. */
export function cone(segments = 32): Mesh {
  return lathe(
    (v) => (v < 0.08 ? [v / 0.08, -1] : [1 - (v - 0.08) / 0.92, ((v - 0.08) / 0.92) * 2 - 1]),
    segments,
    20
  );
}

/** Ring of unit radius lying in the XZ plane. */
export function torus(tubeRadius = 0.2, segments = 34, sides = 14): Mesh {
  return tube(
    (t) => [Math.cos(t * Math.PI * 2), 0, Math.sin(t * Math.PI * 2)],
    () => tubeRadius,
    segments,
    sides
  );
}

/** Unit cube with hard edges — the only shape here that must not be smoothed. */
export function box(): Mesh {
  const faces: [Vec3, Vec3, Vec3][] = [
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]]
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  faces.forEach(([n, u, v], face) => {
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      positions.push(n[0] + u[0] * su + v[0] * sv, n[1] + u[1] * su + v[1] * sv, n[2] + u[2] * su + v[2] * sv);
      normals.push(n[0], n[1], n[2]);
    }
    const base = face * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint16Array(indices)
  };
}

/**
 * Area-weighted vertex normals, then averaged across coincident positions so that
 * poles and seams shade as one smooth surface.
 */
function finish(positions: Float32Array, indices: Uint16Array): Mesh {
  const normals = new Float32Array(positions.length);

  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const e1: Vec3 = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]];
    const e2: Vec3 = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]];
    const n = cross(e1, e2);
    for (const at of [a, b, c]) {
      normals[at] += n[0];
      normals[at + 1] += n[1];
      normals[at + 2] += n[2];
    }
  }

  const shared = new Map<string, [number, number, number]>();
  for (let i = 0; i < positions.length; i += 3) {
    const key = `${positions[i].toFixed(4)},${positions[i + 1].toFixed(4)},${positions[i + 2].toFixed(4)}`;
    const acc = shared.get(key);
    if (acc) {
      acc[0] += normals[i];
      acc[1] += normals[i + 1];
      acc[2] += normals[i + 2];
    } else {
      shared.set(key, [normals[i], normals[i + 1], normals[i + 2]]);
    }
  }

  for (let i = 0; i < positions.length; i += 3) {
    const key = `${positions[i].toFixed(4)},${positions[i + 1].toFixed(4)},${positions[i + 2].toFixed(4)}`;
    const acc = shared.get(key) ?? [0, 1, 0];
    const n = normalize(acc);
    normals[i] = n[0];
    normals[i + 1] = n[1];
    normals[i + 2] = n[2];
  }

  return { positions, normals, indices };
}
