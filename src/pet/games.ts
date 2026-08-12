import type { PetGame } from '../lib/types';
import type { Vec3 } from './math';

/**
 * Three small games played on the pet's own stage. They own no rendering and no
 * input plumbing — the scene draws `targets`, projects them to decide what was
 * clicked, and stands the pet at `petX`.
 */

export interface GameTarget {
  id: number;
  pos: Vec3;
  radius: number;
  color: Vec3;
  /** 0-1 emissive pulse, so a target can flash without changing colour. */
  glow: number;
}

export interface GameContext {
  dt: number;
  time: number;
  /** Pointer X across the stage, -1..1. */
  aim: number;
  pop(at: Vec3, good: boolean): void;
}

export interface Game {
  readonly kind: PetGame;
  readonly label: string;
  score: number;
  /** Seconds remaining, or -1 for a game that ends on a mistake instead. */
  timeLeft: number;
  message: string;
  over: boolean;
  petX: number;
  targets: GameTarget[];
  step(ctx: GameContext): void;
  hit(id: number): void;
}

export const GAME_LABEL: Record<PetGame, string> = {
  catch: 'Catch',
  feed: 'Feed',
  copy: 'Copycat'
};

export function createGame(kind: PetGame): Game {
  if (kind === 'feed') return feedGame();
  if (kind === 'copy') return copyGame();
  return catchGame();
}

/* ---------------- catch: tap the treats before they wink out ---------------- */

interface Treat extends GameTarget {
  life: number;
  max: number;
}

function catchGame(): Game {
  const targets: Treat[] = [];
  let spawn = 0.2;
  let nextId = 1;
  let missed = 0;

  const game: Game = {
    kind: 'catch',
    label: GAME_LABEL.catch,
    score: 0,
    timeLeft: 30,
    message: 'Tap the treats',
    over: false,
    petX: 0,
    targets,
    step({ dt, time, pop }) {
      game.timeLeft -= dt;
      if (game.timeLeft <= 0) {
        game.timeLeft = 0;
        game.over = true;
        return;
      }

      spawn -= dt;
      if (spawn <= 0 && targets.length < 5) {
        // Speeds up as the round goes on so the last ten seconds still bite.
        const pace = 0.65 - 0.3 * (1 - game.timeLeft / 30);
        spawn = pace + Math.random() * 0.3;
        targets.push({
          id: nextId++,
          pos: [(Math.random() - 0.5) * 3.8, 0.75 + Math.random() * 1.9, 0.2 + Math.random() * 0.9],
          radius: 0.26,
          // Berry pink: the one hue that pops against both a mint blob and a yellow duck.
          color: [1, 0.42, 0.62],
          glow: 1,
          life: 0,
          max: 2.3
        });
      }

      for (let i = targets.length - 1; i >= 0; i--) {
        const treat = targets[i];
        treat.life += dt;
        treat.pos[1] += Math.sin(time * 2.6 + treat.id) * dt * 0.3;
        treat.glow = 0.55 + 0.45 * Math.sin(time * 7 + treat.id);
        if (treat.life >= treat.max) {
          missed++;
          pop(treat.pos, false);
          targets.splice(i, 1);
        }
      }
      game.message = missed ? `${missed} missed` : 'Tap the treats';
    },
    hit(id) {
      const index = targets.findIndex((treat) => treat.id === id);
      if (index < 0) return;
      game.score++;
      targets.splice(index, 1);
    }
  };
  return game;
}

/* ---------------- feed: steer the pet under falling snacks ---------------- */

function feedGame(): Game {
  const targets: GameTarget[] = [];
  let spawn = 0.4;
  let nextId = 1;
  let missed = 0;

  const game: Game = {
    kind: 'feed',
    label: GAME_LABEL.feed,
    score: 0,
    timeLeft: 30,
    message: 'Move your pointer',
    over: false,
    petX: 0,
    targets,
    step({ dt, aim, pop }) {
      game.petX = aim * 1.7;
      game.timeLeft -= dt;
      if (game.timeLeft <= 0) {
        game.timeLeft = 0;
        game.over = true;
        return;
      }

      spawn -= dt;
      if (spawn <= 0) {
        spawn = 0.62 + Math.random() * 0.3;
        targets.push({
          id: nextId++,
          pos: [(Math.random() - 0.5) * 3.6, 3.4, 0.75],
          radius: 0.22,
          color: [0.62, 0.94, 0.55],
          glow: 0.8
        });
      }

      for (let i = targets.length - 1; i >= 0; i--) {
        const snack = targets[i];
        snack.pos[1] -= 1.75 * dt;
        if (snack.pos[1] <= 1.55 && Math.abs(snack.pos[0] - game.petX) < 0.62) {
          game.score++;
          pop(snack.pos, true);
          targets.splice(i, 1);
        } else if (snack.pos[1] <= 0.12) {
          missed++;
          pop(snack.pos, false);
          targets.splice(i, 1);
        }
      }
      game.message = missed ? `${missed} dropped` : 'Move your pointer';
    },
    hit() {
      /* caught by standing under it, not by clicking */
    }
  };
  return game;
}

/* ---------------- copycat: repeat the colour sequence ---------------- */

function copyGame(): Game {
  // A triangle that clears the pet's silhouette and stays inside both framings.
  const targets: GameTarget[] = [
    { id: 1, pos: [-1.3, 1.55, 0.7], radius: 0.32, color: [1, 0.42, 0.46], glow: 0 },
    { id: 2, pos: [0, 0.45, 1.35], radius: 0.32, color: [0.5, 0.95, 0.6], glow: 0 },
    { id: 3, pos: [1.3, 1.55, 0.7], radius: 0.32, color: [0.45, 0.7, 1], glow: 0 }
  ];

  const sequence: number[] = [];
  let phase: 'show' | 'input' = 'show';
  let cursor = 0;
  let timer = 0.6;
  let expected = 0;

  const grow = (): void => {
    sequence.push(1 + Math.floor(Math.random() * 3));
    phase = 'show';
    cursor = 0;
    timer = 0.6;
    expected = 0;
    game.message = 'Watch…';
  };

  const game: Game = {
    kind: 'copy',
    label: GAME_LABEL.copy,
    score: 0,
    timeLeft: -1,
    message: 'Watch…',
    over: false,
    petX: 0,
    targets,
    step({ dt }) {
      for (const target of targets) target.glow = Math.max(0, target.glow - dt * 3);

      if (phase !== 'show') {
        game.message = `Round ${sequence.length} — your turn`;
        return;
      }

      timer -= dt;
      if (timer > 0) return;
      if (cursor >= sequence.length) {
        phase = 'input';
        return;
      }
      const lit = targets.find((target) => target.id === sequence[cursor]);
      if (lit) lit.glow = 1;
      cursor++;
      timer = 0.52;
      game.message = 'Watch…';
    },
    hit(id) {
      if (phase !== 'input' || game.over) return;
      const target = targets.find((entry) => entry.id === id);
      if (target) target.glow = 1;

      if (id !== sequence[expected]) {
        game.over = true;
        game.message = `Wrong one — ${game.score} round${game.score === 1 ? '' : 's'}`;
        phase = 'show';
        return;
      }
      expected++;
      if (expected >= sequence.length) {
        game.score++;
        if (sequence.length >= 10) {
          game.over = true;
          game.message = 'Perfect memory!';
          return;
        }
        grow();
      }
    }
  };

  grow();
  return game;
}
