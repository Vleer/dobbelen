import { audioService } from '../services/audioService';

const activePops = new WeakMap<Element, Animation>();
const lastPopAt = new WeakMap<Element, number>();

export interface HoverPopOptions {
  /** Slightly stronger spring pop used for dice. */
  juicy?: boolean;
  /** Play the sound only; the CSS `dice-hover-pop` class handles the motion. */
  soundOnly?: boolean;
}

function popTransform(scale: number, deg: number, lift = 0, scaleY = scale) {
  return `translateY(${lift}px) rotate(${deg}deg) scale(${scale}, ${scaleY})`;
}

/**
 * Plays the hover pop sound and gives the hovered element a springy
 * squeeze → pop → settle animation.
 */
export function playHoverPop(target?: Element | null, options: HoverPopOptions = {}) {
  if (target) {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = lastPopAt.get(target) ?? -9999;
    if (now - last < 90) return;
    lastPopAt.set(target, now);
  }
  audioService.playHover();
  if (options.soundOnly) return;
  if (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('animations-off')
  ) {
    return;
  }
  if (!target || typeof target.animate !== 'function') return;
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ) {
    return;
  }

  const rect = target.getBoundingClientRect();
  const maxDim = Math.max(rect.width, rect.height);
  const compact = maxDim > 0 && maxDim <= 96;
  const origin = { transformOrigin: 'center' };
  const juicy = !!options.juicy;
  const frames: Keyframe[] = [];
  let duration: number;

  if (juicy) {
    frames.push(
      { transform: popTransform(1, 0), ...origin, offset: 0, easing: 'ease-out' },
      { transform: popTransform(0.9, 0), ...origin, offset: 0.16, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      { transform: popTransform(1.2, -2.5, -3), ...origin, offset: 0.38, easing: 'ease-in-out' },
      { transform: popTransform(0.97, 1.6), ...origin, offset: 0.55, easing: 'ease-in-out' },
      { transform: popTransform(1.06, -0.8, -1), ...origin, offset: 0.7, easing: 'ease-in-out' },
      { transform: popTransform(0.99, 0.3), ...origin, offset: 0.84, easing: 'ease-out' },
      { transform: popTransform(1, 0), ...origin, offset: 1 }
    );
    duration = 420;
  } else {
    const squeeze = compact ? 0.94 : 0.975;
    const pop = compact ? 1.11 : 1.03;
    const dip = compact ? 0.98 : 0.992;
    const rebound = compact ? 1.035 : 1.01;
    frames.push(
      { transform: popTransform(1, 0), ...origin, offset: 0, easing: 'ease-out' },
      { transform: popTransform(squeeze, 0), ...origin, offset: 0.18, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      { transform: popTransform(pop, compact ? -1.2 : -0.35), ...origin, offset: 0.42, easing: 'ease-in-out' },
      { transform: popTransform(dip, compact ? 0.8 : 0.2), ...origin, offset: 0.66, easing: 'ease-in-out' },
      { transform: popTransform(rebound, compact ? -0.3 : -0.1), ...origin, offset: 0.84, easing: 'ease-out' },
      { transform: popTransform(1, 0), ...origin, offset: 1 }
    );
    duration = compact ? 320 : 250;
  }

  activePops.get(target)?.cancel();
  const anim = target.animate(frames, { duration, easing: 'linear', composite: 'replace' });
  activePops.set(target, anim);
  anim.addEventListener('finish', () => {
    if (activePops.get(target) === anim) activePops.delete(target);
  });
}
