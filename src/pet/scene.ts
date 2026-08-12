import type { PetMood, PetSnapshot, PetVitals } from '../lib/types';
import { buildMeshes } from './model';
import type { MeshName, MoodStyle, Parts } from './model';
import { MOOD_STYLE, blendVitals, easeStyle, paletteFor, posePet } from './model';
import type { Vec3 } from './math';
import { clamp, mixVec } from './math';
import { PARTICLE_STRIDE, PetRenderer } from './renderer';

export interface PetScene {
  update(snapshot: PetSnapshot): void;
  /** Play the reward animation: a burst of hearts and a big hop. */
  cheer(): void;
  destroy(): void;
}

const MAX_PARTICLES = 90;

/** Atlas cells, laid out for the shader's `tile` index. */
const SPRITE = { sparkle: 0, heart: 1, snooze: 2, dot: 3 } as const;
type Sprite = (typeof SPRITE)[keyof typeof SPRITE];

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number;
  size: number; rot: number; spin: number;
  tile: Sprite;
  color: Vec3;
  fade: number;
}

export function mountPet(canvas: HTMLCanvasElement, initial: PetSnapshot): PetScene {
  const renderer = new PetRenderer(canvas, spriteAtlas());
  const meshes = buildMeshes();
  const parts = Object.fromEntries(
    (Object.keys(meshes) as MeshName[]).map((name) => [name, renderer.upload(meshes[name])])
  ) as Parts;

  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.35 : 1;

  let snapshot = initial;
  let mood: PetMood = initial.mood;
  let vitals: PetVitals = { ...initial.vitals };
  let style: MoodStyle = { ...MOOD_STYLE[mood] };
  let moodLight: Vec3 = paletteFor(mood, vitals).mood;
  let gloom = mood === 'sad' ? 1 : 0;

  let time = 0;
  let cheer = 0;
  let blink = 0;
  let nextBlink = 2;
  const look: [number, number] = [0, 0];
  const target: [number, number] = [0, 0];

  const particles: Particle[] = [];
  const instances = new Float32Array(MAX_PARTICLES * PARTICLE_STRIDE);
  let emitClock = 0;

  const pointerMove = (event: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    target[0] = clamp(((event.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    target[1] = clamp(-(((event.clientY - rect.top) / rect.height) * 2 - 1), -1, 1);
  };
  const pointerLeave = (): void => {
    target[0] = 0;
    target[1] = 0;
  };
  const poke = (): void => burst();

  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerleave', pointerLeave);
  canvas.addEventListener('pointerdown', poke);

  function burst(): void {
    cheer = 1;
    for (let i = 0; i < 14; i++) {
      spawn({
        tile: i % 3 === 0 ? SPRITE.heart : SPRITE.sparkle,
        color: i % 3 === 0 ? [1, 0.45, 0.62] : [1, 0.92, 0.6],
        x: (Math.random() - 0.5) * 1.4,
        y: 1.5 + Math.random() * 1.1,
        z: (Math.random() - 0.5) * 0.8,
        vy: 0.7 + Math.random() * 0.8,
        max: 1.1 + Math.random() * 0.6,
        size: 0.14 + Math.random() * 0.12
      });
    }
  }

  function spawn(seed: Partial<Particle> & { tile: Sprite; color: Vec3 }): void {
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push({
      x: 0, y: 1.6, z: 0,
      vx: (Math.random() - 0.5) * 0.5, vy: 0.4, vz: (Math.random() - 0.5) * 0.3,
      life: 0, max: 1.4, size: 0.16,
      rot: Math.random() * Math.PI * 2, spin: (Math.random() - 0.5) * 2.4,
      fade: 1,
      ...seed
    });
  }

  function ambientEmission(dt: number): void {
    emitClock += dt;
    const every = (interval: number): boolean => emitClock % interval < dt;

    if (vitals.hygiene < 55 && every(0.55)) {
      // Flies orbit rather than drift, so neglect reads as something buzzing around.
      const a = Math.random() * Math.PI * 2;
      spawn({
        tile: SPRITE.dot,
        color: [0.16, 0.15, 0.13],
        x: Math.cos(a) * 1.3, y: 1.2 + Math.random() * 1.2, z: Math.sin(a) * 1.0,
        vx: -Math.sin(a) * 1.1, vy: (Math.random() - 0.5) * 0.5, vz: Math.cos(a) * 1.1,
        max: 1.6, size: 0.055
      });
    }
    if (mood === 'sleepy' && every(1.1)) {
      spawn({
        tile: SPRITE.snooze,
        color: [0.75, 0.82, 1],
        x: 0.45, y: 1.9, z: 0.4,
        vx: 0.25, vy: 0.55, vz: 0.05,
        max: 2.6, size: 0.2
      });
    }
    if (gloom > 0.4 && every(0.16)) {
      spawn({
        tile: SPRITE.dot,
        color: [0.55, 0.72, 1],
        x: (Math.random() - 0.5) * 0.9, y: 2.35, z: -0.3,
        vx: 0, vy: -1.9, vz: 0,
        max: 1.0, size: 0.06
      });
    }
    if (mood === 'ecstatic' && every(0.22)) {
      spawn({
        tile: SPRITE.sparkle,
        color: [1, 0.94, 0.68],
        x: (Math.random() - 0.5) * 2.2, y: 0.5 + Math.random() * 1.8, z: (Math.random() - 0.5) * 1.2,
        vx: 0, vy: 0.35, vz: 0,
        max: 1.5, size: 0.13
      });
    }
    if (mood === 'sick' && every(0.9)) {
      spawn({
        tile: SPRITE.dot,
        color: [0.66, 0.78, 0.36],
        x: (Math.random() - 0.5) * 0.7, y: 1.7, z: 0.5,
        vx: (Math.random() - 0.5) * 0.2, vy: 0.5, vz: 0.1,
        max: 1.8, size: 0.1
      });
    }
  }

  function stepParticles(dt: number): number {
    let count = 0;
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.max) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 0.35 * dt;
      p.rot += p.spin * dt;

      const t = p.life / p.max;
      const alpha = Math.sin(Math.PI * Math.min(1, t * 1.6)) * p.fade;
      const at = count * PARTICLE_STRIDE;
      instances[at] = p.x;
      instances[at + 1] = p.y;
      instances[at + 2] = p.z;
      instances[at + 3] = p.size * (1 + t * 0.35);
      instances[at + 4] = p.rot;
      instances[at + 5] = p.tile;
      instances[at + 6] = clamp(alpha);
      instances[at + 7] = p.color[0];
      instances[at + 8] = p.color[1];
      instances[at + 9] = p.color[2];
      count++;
    }
    return count;
  }

  let last = performance.now();
  let frame = 0;
  let alive = true;

  function loop(now: number): void {
    if (!alive) return;
    frame = requestAnimationFrame(loop);

    const dt = Math.min(0.05, (now - last) / 1000) * calm;
    last = now;
    time += dt;

    const ease = 1 - Math.exp(-dt * 2.2);
    vitals = blendVitals(vitals, snapshot.vitals, ease);
    style = easeStyle(style, MOOD_STYLE[mood], 1 - Math.exp(-dt * 3));
    gloom += ((mood === 'sad' ? 1 : 0) - gloom) * ease;
    look[0] += (target[0] - look[0]) * (1 - Math.exp(-dt * 6));
    look[1] += (target[1] - look[1]) * (1 - Math.exp(-dt * 6));
    cheer = Math.max(0, cheer - dt * 0.75);

    nextBlink -= dt;
    if (nextBlink <= 0) {
      nextBlink = 2.4 + Math.random() * 3.6;
      blink = 1;
    }
    blink = Math.max(0, blink - dt * 7);

    const palette = paletteFor(mood, vitals);
    moodLight = mixVec(moodLight, palette.mood, ease);
    palette.mood = moodLight;

    ambientEmission(dt);
    const particleCount = stepParticles(dt);

    const pose = posePet(parts, {
      time,
      style,
      vitals,
      palette,
      look,
      cheer: easeOut(cheer),
      blink: Math.min(1, blink),
      gloom
    });

    const rect = canvas.getBoundingClientRect();
    renderer.resize(rect.width || 320, rect.height || 240, Math.min(2, devicePixelRatio || 1));

    const orbit = look[0] * 0.3;
    renderer.render({
      eye: [Math.sin(orbit) * 4.9, 1.6 + look[1] * 0.35, Math.cos(orbit) * 4.9],
      target: [0, 1.16, 0],
      fov: 0.64,
      lightDir: [0.55, 0.85, 0.7],
      lightColor: palette.light,
      sky: palette.sky,
      ground: palette.ground,
      backdrop: palette.backdrop,
      glow: palette.glow,
      opaque: pose.opaque,
      blended: pose.blended,
      blobs: pose.blobs,
      particles: instances,
      particleCount
    });
  }

  frame = requestAnimationFrame(loop);

  const onVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(frame);
    } else if (alive) {
      last = performance.now();
      frame = requestAnimationFrame(loop);
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    update(next) {
      const rewarded = next.habits.tasksDone > snapshot.habits.tasksDone || next.fedAt > snapshot.fedAt;
      snapshot = next;
      mood = next.mood;
      if (rewarded) burst();
    },
    cheer: burst,
    destroy() {
      alive = false;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerleave', pointerLeave);
      canvas.removeEventListener('pointerdown', poke);
    }
  };
}

const easeOut = (v: number): number => 1 - Math.pow(1 - v, 2.2);

/**
 * Sprite sheet drawn at runtime. Cells are addressed by the shader as
 * `(tile % 2, floor(tile / 2))` against a Y-flipped texture, so tile 0 is the
 * bottom-left of this canvas.
 */
function spriteAtlas(): HTMLCanvasElement {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size * 2;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.fillStyle = '#fff';

  const cell = (tile: Sprite, draw: () => void): void => {
    ctx.save();
    ctx.translate((tile % 2) * size, tile < 2 ? size : 0);
    ctx.translate(size / 2, size / 2);
    draw();
    ctx.restore();
  };

  cell(SPRITE.sparkle, () => {
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const b = a + Math.PI / 4;
      ctx.lineTo(Math.cos(a) * 52, Math.sin(a) * 52);
      ctx.quadraticCurveTo(Math.cos(b) * 8, Math.sin(b) * 8, Math.cos(b) * 11, Math.sin(b) * 11);
    }
    ctx.closePath();
    ctx.fill();
  });

  cell(SPRITE.heart, () => {
    ctx.beginPath();
    ctx.moveTo(0, 46);
    ctx.bezierCurveTo(-62, 4, -34, -50, 0, -18);
    ctx.bezierCurveTo(34, -50, 62, 4, 0, 46);
    ctx.closePath();
    ctx.fill();
  });

  cell(SPRITE.snooze, () => {
    ctx.font = 'bold 92px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('z', 0, 4);
  });

  cell(SPRITE.dot, () => {
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 46);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.92)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, 46, 0, Math.PI * 2);
    ctx.fill();
  });

  return canvas;
}
