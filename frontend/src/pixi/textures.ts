import { Texture } from 'pixi.js';

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D, size: number) => void): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  const tex = Texture.from(canvas);
  return tex;
}

const cache = new Map<string, Texture>();

function cached(key: string, make: () => Texture): Texture {
  let tex = cache.get(key);
  if (!tex) {
    tex = make();
    cache.set(key, tex);
  }
  return tex;
}

/** Soft white radial glow (tint in sprites). */
export function glowTexture(): Texture {
  return cached('glow', () =>
    canvasTexture(256, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.25, 'rgba(255,255,255,0.72)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.28)');
      g.addColorStop(0.8, 'rgba(255,255,255,0.08)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    })
  );
}

/** Tight bright ring glow for halos around cards. */
export function shadowTexture(): Texture {
  return cached('shadow', () =>
    canvasTexture(256, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(0,0,0,0.85)');
      g.addColorStop(0.4, 'rgba(0,0,0,0.5)');
      g.addColorStop(0.72, 'rgba(0,0,0,0.16)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    })
  );
}

/** White point spark for particles. */
export function sparkTexture(): Texture {
  return cached('spark', () =>
    canvasTexture(64, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.8)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    })
  );
}

/** Subtle film-grain / felt texture tiled over the table. */
export function grainTexture(): Texture {
  return cached('grain', () =>
    canvasTexture(160, (ctx, s) => {
      const img = ctx.createImageData(s, s);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random();
        const bright = v > 0.5 ? 255 : 0;
        img.data[i] = bright;
        img.data[i + 1] = bright;
        img.data[i + 2] = bright;
        img.data[i + 3] = Math.floor(Math.abs(v - 0.5) * 44);
      }
      ctx.putImageData(img, 0, 0);
    })
  );
}

/** Screen vignette texture (black edges, transparent centre). */
export function vignetteTexture(): Texture {
  return cached('vignette', () =>
    canvasTexture(512, (ctx, s) => {
      const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.28, s / 2, s / 2, s * 0.72);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.62, 'rgba(0,0,0,0.18)');
      g.addColorStop(0.86, 'rgba(0,0,0,0.5)');
      g.addColorStop(1, 'rgba(0,0,0,0.78)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    })
  );
}

/** Small confetti chip (tinted in sprites). */
export function confettiTexture(): Texture {
  return cached('confetti', () =>
    canvasTexture(48, (ctx, s) => {
      ctx.translate(s / 2, s / 2);
      ctx.rotate(-0.35);
      ctx.fillStyle = '#ffffff';
      const w = s * 0.56;
      const h = s * 0.28;
      const r = h * 0.28;
      ctx.beginPath();
      ctx.moveTo(-w / 2 + r, -h / 2);
      ctx.lineTo(w / 2 - r, -h / 2);
      ctx.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
      ctx.lineTo(w / 2, h / 2 - r);
      ctx.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
      ctx.lineTo(-w / 2 + r, h / 2);
      ctx.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
      ctx.lineTo(-w / 2, -h / 2 + r);
      ctx.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
      ctx.closePath();
      ctx.fill();
    })
  );
}

/** Soft vertical fibre pattern for the wood/rail edge. */
export function railTexture(): Texture {
  return cached('rail', () =>
    canvasTexture(128, (ctx, s) => {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 110; i++) {
        const x = Math.random() * s;
        const h = 8 + Math.random() * 48;
        const alpha = 0.03 + Math.random() * 0.05;
        ctx.strokeStyle = `rgba(0,0,0,${alpha})`;
        ctx.lineWidth = 0.6 + Math.random() * 1.4;
        ctx.beginPath();
        ctx.moveTo(x, Math.random() * s);
        ctx.lineTo(x + (Math.random() - 0.5) * 6, Math.random() * s + h);
        ctx.stroke();
      }
    })
  );
}
