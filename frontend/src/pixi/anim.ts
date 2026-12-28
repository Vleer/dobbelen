export type Ease = (t: number) => number;

export const easing = {
  linear: ((t) => t) as Ease,
  easeOutQuad: ((t) => 1 - (1 - t) * (1 - t)) as Ease,
  easeOutCubic: ((t) => 1 - Math.pow(1 - t, 3)) as Ease,
  easeInCubic: ((t) => t * t * t) as Ease,
  easeInOutQuad: ((t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)) as Ease,
  easeInOutCubic: ((t) =>
    t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2) as Ease,
  easeOutBack: ((t) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }) as Ease,
  easeOutElastic: ((t) => {
    if (t === 0 || t === 1) return t;
    const c4 = (2 * Math.PI) / 3;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  }) as Ease,
  easeOutBounce: ((t) => {
    const n1 = 7.5625;
    const d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
    return n1 * (t -= 2.625 / d1) * t + 0.984375;
  }) as Ease,
};

export function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * (1 - Math.exp(-lambda * dt));
}

interface Tween {
  delay: number;
  elapsed: number;
  duration: number;
  ease: Ease;
  update: (p: number, raw: number) => void;
  complete?: () => void;
  cancel?: () => void;
  dead?: boolean;
}

export class TweenManager {
  private tweens: Tween[] = [];

  add(
    delayMs: number,
    durationMs: number,
    ease: Ease,
    update: (p: number, raw: number) => void,
    complete?: () => void
  ): Tween {
    const tween: Tween = {
      delay: Math.max(0, delayMs),
      elapsed: 0,
      duration: Math.max(1, durationMs),
      ease,
      update,
      complete,
    };
    this.tweens.push(tween);
    return tween;
  }

  /** Convenience: tween object-like numeric fields with from/to maps. */
  animate(
    delayMs: number,
    durationMs: number,
    ease: Ease,
    from: Record<string, number>,
    to: Record<string, number>,
    apply: (values: Record<string, number>) => void,
    complete?: () => void
  ) {
    const keys = Object.keys(to);
    let lastP = -1;
    return this.add(
      delayMs,
      durationMs,
      ease,
      (p) => {
        if (p === lastP) return;
        lastP = p;
        const values: Record<string, number> = {};
        for (const k of keys) {
          const a = from[k] ?? 0;
          const b = to[k] ?? 0;
          values[k] = a + (b - a) * p;
        }
        apply(values);
      },
      complete
    );
  }

  cancel(tween: Tween | null | undefined) {
    if (!tween) return;
    tween.dead = true;
    tween.cancel?.();
  }

  clear() {
    this.tweens.forEach((t) => {
      t.dead = true;
    });
    this.tweens = [];
  }

  update(dtMs: number) {
    if (this.tweens.length === 0) return;
    const alive: Tween[] = [];
    for (const t of this.tweens) {
      if (t.dead) continue;
      t.elapsed += dtMs;
      if (t.elapsed < t.delay) {
        alive.push(t);
        continue;
      }
      const raw = Math.min(1, (t.elapsed - t.delay) / t.duration);
      const p = t.ease(raw);
      try {
        t.update(p, raw);
      } catch {
        /* ignore */
      }
      if (raw >= 1) {
        t.dead = true;
        try {
          t.complete?.();
        } catch {
          /* ignore */
        }
      } else {
        alive.push(t);
      }
    }
    this.tweens = alive;
  }
}
