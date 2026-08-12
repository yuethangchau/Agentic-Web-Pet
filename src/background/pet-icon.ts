import type { PetMood, PetSnapshot } from '../lib/types';

/**
 * The toolbar face. It is redrawn on every vitals change so the pet is visible
 * without opening anything — the extension button *is* the pet.
 */

const BODY: Record<PetMood, string> = {
  ecstatic: '#5fe4c0',
  happy: '#6fdcb8',
  content: '#7fd2cd',
  bored: '#b4bed6',
  sleepy: '#93a2ca',
  sad: '#89a0c8',
  sick: '#a7b785'
};

const GUGU: Record<PetMood, string> = {
  ecstatic: '#ffd23f',
  happy: '#fdcc44',
  content: '#f3c85c',
  bored: '#d8ca90',
  sleepy: '#bfb583',
  sad: '#b8b48f',
  sick: '#b6b06a'
};

const INK = '#1d2739';

export async function paintPet(pet: PetSnapshot): Promise<void> {
  try {
    const imageData: Record<number, ImageData> = {};
    for (const size of [16, 32, 48]) imageData[size] = draw(size, pet);
    await chrome.action.setIcon({ imageData });

    const health = Math.round(pet.vitals.health);
    await chrome.action.setBadgeText({ text: String(health) });
    await chrome.action.setBadgeBackgroundColor({
      color: health >= 70 ? '#16a34a' : health >= 45 ? '#d97706' : '#dc2626'
    });
    await chrome.action.setTitle({
      title: `${pet.name} the ${pet.title} · ${pet.mood} · ${health}% health\n"${pet.says}"`
    });
  } catch {
    /* no canvas in this context; the static icon stays */
  }
}

export async function clearPetIcon(): Promise<void> {
  await chrome.action.setBadgeText({ text: '' }).catch(() => {});
  await chrome.action
    .setIcon({ path: { 16: 'icons/icon16.png', 48: 'icons/icon48.png', 128: 'icons/icon128.png' } })
    .catch(() => {});
}

function draw(size: number, pet: PetSnapshot): ImageData {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No 2D context');
  ctx.scale(size / 32, size / 32);

  const mood = pet.mood;
  const gugu = pet.species === 'gugu';
  const body = gugu ? GUGU[mood] : BODY[mood];
  const droop = mood === 'sad' || mood === 'sick' || mood === 'sleepy' ? 1 : mood === 'bored' ? 0.5 : 0;
  const grime = 1 - Math.min(1, pet.vitals.hygiene / 80);

  // Soft mood halo so the face reads on both light and dark toolbars.
  ctx.fillStyle = body;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.arc(16, 16, 15.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.fillStyle = body;
  if (gugu) {
    // Hood, then the duck bill on top of it.
    ctx.beginPath();
    ctx.ellipse(16, 16.4, 11.4, 11.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ff9f2e';
    ctx.beginPath();
    ctx.ellipse(16, 7.4, 4.2, 1.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#231a1c';
    ctx.beginPath();
    ctx.ellipse(16, 13.2, 8.4, 7.6, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffdcc2';
    ctx.beginPath();
    ctx.ellipse(16, 18.6, 6.9, 6.4, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(16 + side * 7.6, 8.4 + droop * 3);
      ctx.rotate(side * (0.3 + droop * 0.9));
      ctx.beginPath();
      ctx.ellipse(0, 0, 3.1, 4.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.ellipse(16, 17.4, 11, 10.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (grime > 0.15) {
    ctx.fillStyle = 'rgba(30,28,22,0.45)';
    for (const [x, y, r] of [[10, 21, 1.7], [21, 13, 1.3], [18, 23, 1.1]]) {
      ctx.beginPath();
      ctx.arc(x, y, r * grime, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const eyeY = gugu ? 18.2 : 15.8;
  const mouthY = gugu ? 22.4 : 20.4;

  ctx.fillStyle = 'rgba(255,120,160,0.45)';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(16 + side * (gugu ? 5.6 : 7.4), eyeY + 3.4, 2.1, 1.4, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.7;

  const closed = mood === 'sleepy' || mood === 'ecstatic';
  for (const side of [-1, 1]) {
    const x = 16 + side * (gugu ? 3 : 4.2);
    if (closed) {
      ctx.beginPath();
      ctx.arc(x, eyeY, 2.2, mood === 'sleepy' ? 0 : Math.PI, mood === 'sleepy' ? Math.PI : Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.ellipse(x, eyeY, gugu ? 1.9 : 2.1, (gugu ? 2.7 : 2.5) - droop * 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(x - side * 0.7, eyeY - 0.9, 0.75, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = INK;
    }
  }

  const glum = mood === 'sad' || mood === 'sick' || mood === 'bored';
  ctx.beginPath();
  if (glum) ctx.arc(16, mouthY + 4, 3.4, Math.PI * 1.15, Math.PI * 1.85);
  else ctx.arc(16, mouthY, 3.4, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();

  return ctx.getImageData(0, 0, size, size);
}
