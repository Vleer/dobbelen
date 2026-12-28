import { Container, Graphics, Rectangle, Sprite, Text } from 'pixi.js';
import type { TextStyleFontWeight } from 'pixi.js';
import type { TweenManager } from '../anim';
import { clamp, easing } from '../anim';
import type { Palette } from '../theme';
import { darken, lighten, mixColor } from '../theme';
import { glowTexture } from '../textures';
import { audioService } from '../../services/audioService';
import { isPixiAnimationsEnabled } from '../prefs';

export const UI_FONT =
  "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export interface ButtonStyle {
  fill: number;
  border: number;
  text: number;
  glow?: number;
  fillAlpha?: number;
  borderAlpha?: number;
}

export interface PixiButtonOptions {
  width: number;
  height: number;
  label: string;
  fontSize?: number;
  fontWeight?: TextStyleFontWeight;
  radius?: number;
  palette: Palette;
  manager: TweenManager;
  style: ButtonStyle;
  disabledStyle?: ButtonStyle;
  disabled?: boolean;
  onTap?: () => void;
  onDisabledTap?: () => void;
  silent?: boolean;
  accentGlow?: number;
}

export class PixiButton extends Container {
  private visual = new Container();
  private glow = new Sprite(glowTexture());
  private bg = new Graphics();
  private overlay = new Graphics();
  private labelText: Text;

  private w: number;
  private h: number;
  private radius: number;
  private palette: Palette;
  private style: ButtonStyle;
  private disabledStyle: ButtonStyle;
  private manager: TweenManager;
  private disabled: boolean;
  private accentGlow: number;
  private silent: boolean;

  private hover = 0;
  private hoverTarget = 0;
  private pressed = false;
  private bounce = 0;
  private shakeX = 0;
  private pulse = 0;
  private pulseBoost = 0;

  onTap?: () => void;
  onDisabledTap?: () => void;

  constructor(opts: PixiButtonOptions) {
    super();
    this.w = opts.width;
    this.h = opts.height;
    this.radius = opts.radius ?? Math.min(14, opts.height * 0.28);
    this.palette = opts.palette;
    this.style = { ...opts.style };
    this.disabledStyle = opts.disabledStyle
      ? { ...opts.disabledStyle }
      : {
          fill: opts.palette.surfaceSoft,
          border: opts.palette.border,
          text: opts.palette.textMuted,
          fillAlpha: 0.6,
          borderAlpha: 0.75,
        };
    this.manager = opts.manager;
    this.disabled = !!opts.disabled;
    this.accentGlow = opts.accentGlow ?? opts.style.glow ?? opts.palette.highlight;
    this.silent = !!opts.silent;
    this.onTap = opts.onTap;
    this.onDisabledTap = opts.onDisabledTap;

    this.addChild(this.visual);
    this.visual.addChild(this.glow, this.bg, this.overlay);

    this.labelText = new Text({
      text: opts.label,
      style: {
        fontFamily: UI_FONT,
        fontSize: opts.fontSize ?? Math.min(16, opts.height * 0.36),
        fontWeight: opts.fontWeight ?? '700',
        fill: opts.style.text,
        align: 'center',
        letterSpacing: 0.4,
      },
    });
    this.labelText.anchor.set(0.5);
    this.labelText.resolution = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    this.visual.addChild(this.labelText);

    this.glow.anchor.set(0.5);
    this.glow.blendMode = this.palette.isLight ? 'normal' : 'add';

    this.eventMode = 'static';
    this.cursor = this.disabled ? 'not-allowed' : 'pointer';

    this.on('pointerover', () => {
      if (!this.silent) audioService.playHover();
      this.hoverTarget = 1;
    });
    this.on('pointerout', () => {
      this.hoverTarget = 0;
      this.pressed = false;
    });
    this.on('pointerdown', () => {
      this.pressed = true;
      if (this.disabled) {
        if (!this.silent) audioService.playInvalid();
        this.doShake();
      } else if (!this.silent) {
        audioService.playPress();
      }
    });
    this.on('pointerup', () => {
      this.pressed = false;
    });
    this.on('pointerupoutside', () => {
      this.pressed = false;
    });
    this.on('pointertap', () => {
      this.pressed = false;
      if (this.disabled) {
        if (!this.silent) audioService.playInvalid();
        this.doShake();
        this.onDisabledTap?.();
        return;
      }
      this.doBounce();
      if (!this.silent) audioService.playRelease();
      this.onTap?.();
    });

    this.redraw();
    this.hitArea = new Rectangle(0, 0, this.w, this.h);
  }

  setLabel(label: string) {
    if (this.labelText.text === label) return;
    this.labelText.text = label;
    this.fitLabel();
  }

  private fitLabel() {
    this.labelText.scale.set(1);
    const maxW = Math.max(8, this.w - 10);
    const maxH = Math.max(8, this.h - 6);
    const bw = this.labelText.width || 1;
    const bh = this.labelText.height || 1;
    const f = Math.min(1, maxW / bw, maxH / bh);
    this.labelText.scale.set(f, f);
  }

  setDisabled(disabled: boolean) {
    if (this.disabled === disabled) return;
    this.disabled = disabled;
    this.cursor = disabled ? 'not-allowed' : 'pointer';
    if (disabled) this.hoverTarget = 0;
    this.redraw();
  }

  setStyle(style: ButtonStyle, palette?: Palette) {
    if (palette) this.palette = palette;
    this.style = { ...style };
    this.accentGlow = style.glow ?? this.palette.highlight;
    this.redraw();
  }

  setPalette(palette: Palette, style?: ButtonStyle, disabledStyle?: ButtonStyle) {
    this.palette = palette;
    this.style = style ? { ...style } : { ...this.rebaseStyle(this.style) };
    if (disabledStyle) this.disabledStyle = { ...disabledStyle };
    this.glow.blendMode = palette.isLight ? 'normal' : 'add';
    this.redraw();
  }

  private rebaseStyle(style: ButtonStyle): ButtonStyle {
    // Styles carry explicit colors from caller; callers usually pass fresh style on theme change.
    return style;
  }

  setSize(width: number, height: number) {
    if (Math.abs(width - this.w) < 0.4 && Math.abs(height - this.h) < 0.4) return;
    this.w = width;
    this.h = height;
    this.radius = Math.min(14, height * 0.28);
    this.hitArea = new Rectangle(0, 0, width, height);
    this.redraw();
  }

  setFontSize(size: number) {
    if (Math.abs((this.labelText.style.fontSize as number) - size) < 0.2) return;
    this.labelText.style.fontSize = size;
  }

  resetAnimations() {
    this.hover = 0;
    this.pressed = false;
    this.bounce = 0;
    this.shakeX = 0;
    this.pulse = 0;
    this.pulseBoost = 0;
    this.visual.scale.set(1, 1);
    this.visual.position.set(0, 0);
    this.overlay.alpha = 0;
    this.glow.alpha = 0;
    this.glow.visible = false;
  }

  /** Visually mark as the "pressed/selected" answer briefly. */
  pulseOnce() {
    if (!isPixiAnimationsEnabled()) return;
    const start = this.pulseBoost;
    this.manager.add(0, 320, easing.easeOutQuad, (p) => {
      this.pulseBoost = start + Math.sin(p * Math.PI) * 0.6;
    }, () => {
      this.pulseBoost = 0;
    });
  }

  private doShake() {
    if (!isPixiAnimationsEnabled()) return;
    this.manager.add(0, 320, easing.easeOutQuad, (p) => {
      this.shakeX = Math.sin(p * Math.PI * 6) * 4 * (1 - p);
    }, () => {
      this.shakeX = 0;
    });
  }

  private doBounce() {
    if (!isPixiAnimationsEnabled()) return;
    this.manager.add(0, 340, easing.easeOutBack, (p) => {
      this.bounce = Math.sin(p * Math.PI) * 0.12;
    }, () => {
      this.bounce = 0;
    });
  }

  setCurrentPalette(palette: Palette, style: ButtonStyle, disabledStyle: ButtonStyle) {
    this.palette = palette;
    this.style = { ...style };
    this.disabledStyle = { ...disabledStyle };
    this.glow.blendMode = palette.isLight ? 'normal' : 'add';
    this.redraw();
  }

  private redraw() {
    const st = this.disabled ? this.disabledStyle : this.style;
    const p = this.palette;
    const w = this.w;
    const h = this.h;
    const r = this.radius;
    const g = this.bg;
    g.clear();
    const alpha = st.fillAlpha ?? 0.96;
    const borderAlpha = st.borderAlpha ?? 1;
    const fill = st.fill;
    const border = st.border;
    g.roundRect(1, 1, w - 2, h - 2, r).fill({ color: fill, alpha });
    // Bottom shade + top gloss (flat layers keep every button cheap to batch)
    g.roundRect(2, h * 0.5, w - 4, h * 0.5 - 2, r).fill({
      color: darken(fill, p.isLight ? 0.08 : 0.22),
      alpha: alpha * 0.55,
    });
    g.roundRect(1, 1, w - 2, h - 2, r).stroke({ width: 1.8, color: border, alpha: borderAlpha });
    g.roundRect(3, 2.5, w - 6, h * 0.36, Math.max(4, r - 2)).fill({
      color: 0xffffff,
      alpha: p.isLight ? 0.35 : 0.07,
    });

    this.labelText.style.fill = st.text;
    this.labelText.position.set(w / 2, h / 2);
    this.fitLabel();

    this.glow.width = w + 36;
    this.glow.height = h + 36;
    this.glow.position.set(w / 2, h / 2);
    this.glow.tint = this.accentGlow;

    this.overlay.clear();
    this.overlay.roundRect(1, 1, w - 2, h - 2, r).fill({ color: 0xffffff, alpha: 1 });
    this.overlay.alpha = 0;
    this.overlay.eventMode = 'none';
    this.bg.eventMode = 'none';
    this.labelText.eventMode = 'none';
    this.glow.eventMode = 'none';
  }

  update(dt: number, time: number) {
    const p = this.palette;
    const isPrimaryGlow = !this.disabled && (this.style.glow !== undefined || this.accentGlow !== this.palette.highlight);

    if (!isPixiAnimationsEnabled()) {
      this.hover = this.hoverTarget;
      this.bounce = 0;
      this.shakeX = 0;
      this.pulse = 0;
      this.pulseBoost = 0;
      const staticGlow = this.disabled ? 0 : this.hover * 0.5 + (isPrimaryGlow ? 0.18 : 0);
      this.glow.alpha = p.isLight ? staticGlow * 0.3 : staticGlow * 0.75;
      this.glow.visible = staticGlow > 0.01;
      this.visual.scale.set(1, 1);
      this.visual.position.set(0, 0);
      this.overlay.alpha = this.disabled ? 0 : this.hover * 0.13 + (this.pressed ? 0.1 : 0);
      return;
    }

    this.hover += (this.hoverTarget - this.hover) * Math.min(1, dt * 14);
    this.pulse += (this.pulseBoost - this.pulse) * Math.min(1, dt * 12);

    const idlePulse = isPrimaryGlow ? 0.18 + 0.12 * Math.sin(time * 3.2) : 0;
    const glowStrength = this.disabled
      ? 0
      : clamp(this.hover * 0.5 + this.pulse * 0.7 + idlePulse, 0, 1);
    this.glow.alpha = p.isLight ? glowStrength * 0.3 : glowStrength * 0.75;
    this.glow.visible = glowStrength > 0.01;

    const s = 1 + this.hover * 0.045 - (this.pressed ? 0.075 : 0) + this.bounce + this.pulse * 0.04;
    this.visual.scale.set(s, s);
    this.visual.position.set(
      this.w / 2 + this.shakeX - (this.w / 2) * s,
      this.h / 2 - this.h * 0.5 * s - this.hover * 1.5
    );

    this.overlay.alpha = this.disabled ? 0 : this.hover * 0.13 + (this.pressed ? 0.1 : 0);
    if (!this.silent && this.labelText) {
      // no per-frame label mutation
    }
  }
}
