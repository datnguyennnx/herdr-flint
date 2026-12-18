const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const RADIUS = Object.freeze({ xs: 4, sm: 6, md: 8, lg: 11, pill: 999 });
export const SPACE = Object.freeze({ xxs: 2, xs: 4, sm: 6, md: 8, lg: 12, xl: 16, xxl: 24 });
export const TYPE = Object.freeze({
  title: 20,
  rowTitle: 13,
  body: 12.5,
  bodySmall: 12,
  meta: 11,
  label: 11.5,
  mono: 11,
  titleLineHeight: 1.25,
  bodyLineHeight: 1.5,
});
export const CONTROL = Object.freeze({ sm: 24, md: 28, header: 38, menuMaxH: 240 });

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function parseColor(value) {
  if (typeof value !== "string") return null;
  const match = HEX.exec(value.trim());
  if (!match) return null;
  let raw = match[1].toLowerCase();
  if (raw.length === 3) raw = raw.replace(/./g, (c) => c + c);
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
    a: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1,
  };
}

function toHex(r, g, b) {
  const part = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

function alphaHex(value) {
  return clamp(Math.round(clamp(Number(value) || 0, 0, 1) * 255), 0, 255)
    .toString(16)
    .padStart(2, "0");
}

function formatColor(color) {
  const rgb = toHex(color.r, color.g, color.b);
  return color.a >= 1 ? rgb : `${rgb}${alphaHex(color.a)}`;
}

function over(fg, bg) {
  const alpha = clamp(fg.a, 0, 1);
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

export function compositeHex(value, backdrop, fallback = backdrop) {
  const base = parseColor(backdrop) ?? parseColor("#121212");
  const opaqueBase = base.a < 1 ? over(base, { r: 0, g: 0, b: 0, a: 1 }) : base;
  const color = parseColor(value) ?? parseColor(fallback) ?? parseColor("#808080");
  const solid = color.a < 1 ? over(color, opaqueBase) : color;
  return toHex(solid.r, solid.g, solid.b);
}

export function normalizeHex(value, fallback = "#808080") {
  const color = parseColor(value);
  if (color) return formatColor(color);
  const fb = parseColor(fallback) ?? parseColor("#808080");
  return formatColor(fb);
}

export function parseHex(value) {
  const color = parseColor(value);
  if (!color) return null;
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

function channel(v) {
  const n = v / 255;
  return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
}

export function luminance(value) {
  const rgb = parseHex(value);
  if (!rgb) return 0;
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function inkOn(value) {
  const bg = normalizeHex(value, "#808080");
  return contrast(bg, "#000000") >= contrast(bg, "#ffffff") ? "#000000" : "#ffffff";
}

function mix(a, b, amount) {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return normalizeHex(a);
  return toHex(
    ca.r + (cb.r - ca.r) * amount,
    ca.g + (cb.g - ca.g) * amount,
    ca.b + (cb.b - ca.b) * amount,
  );
}

export function ensureContrast(value, background, min = 4.5) {
  const bg = compositeHex(background, "#121212", "#121212");
  const fg = compositeHex(value, bg, "#d0d0d0");
  if (contrast(fg, bg) >= min) return fg;
  const target = contrast("#000000", bg) >= contrast("#ffffff", bg) ? "#000000" : "#ffffff";
  for (let step = 1; step <= 10; step += 1) {
    const next = mix(fg, target, step / 10);
    if (contrast(next, bg) >= min) return next;
  }
  return target;
}

export function withAlpha(value, alpha) {
  const color = parseColor(value) ?? parseColor("#808080");
  return `${toHex(color.r, color.g, color.b)}${alphaHex(alpha)}`;
}

function ensureContrastOn(value, backgrounds, min, fallback) {
  const bgs = backgrounds.map((bg) => compositeHex(bg, "#121212", "#121212"));
  const fg = compositeHex(value, bgs[0] ?? "#121212", fallback);
  if (bgs.every((bg) => contrast(fg, bg) >= min)) return fg;
  const target =
    Math.min(...bgs.map((bg) => contrast("#000000", bg))) >=
    Math.min(...bgs.map((bg) => contrast("#ffffff", bg)))
      ? "#000000"
      : "#ffffff";
  for (let step = 1; step <= 10; step += 1) {
    const next = mix(fg, target, step / 10);
    if (bgs.every((bg) => contrast(next, bg) >= min)) return next;
  }
  return target;
}

export function isLightTheme(theme) {
  const t = asObject(theme);
  const raw = parseColor(t.background ?? t.canvas ?? t.popover);
  const bg = raw ? toHex(raw.r, raw.g, raw.b) : "#121212";
  return luminance(bg) > 0.42;
}

export function tokens(theme) {
  const t = asObject(theme);
  const light = isLightTheme(t);
  const bg = compositeHex(
    t.canvas ?? t.background,
    light ? "#ffffff" : "#000000",
    light ? "#f6f8fa" : "#121417",
  );
  const surface = compositeHex(t.popover ?? t.surface, bg, bg);
  const opaque = surface;
  const subtle = compositeHex(t.surface ?? t.background, surface, surface);
  const inset = compositeHex(t.background ?? t.canvas, bg, bg);
  const raised = compositeHex(t.raised ?? t.popover ?? t.surface, surface, surface);
  const hover = compositeHex(t.hover ?? t.selected, raised, raised);
  const selected = compositeHex(t.selected ?? t.hover, hover, hover);
  const border = compositeHex(t.border, bg, light ? "#b6bcc4" : "#3a4048");
  const borderMuted = withAlpha(border, light ? 0.55 : 0.65);
  const textSurfaces = [bg, surface];
  const fg = ensureContrastOn(
    t.foreground ?? t.terminal_foreground,
    textSurfaces,
    4.5,
    light ? "#1f2328" : "#e6edf3",
  );
  const muted = ensureContrastOn(t.muted ?? t.dim ?? t.foreground, textSurfaces, 3.5, fg);
  const dim = ensureContrastOn(t.dim ?? t.muted ?? t.foreground, textSurfaces, 3, muted);

  const accent = ensureContrastOn(
    t.accent ?? t.ansi4 ?? t.solid,
    textSurfaces,
    4.5,
    light ? "#0969da" : "#58a6ff",
  );
  const success = ensureContrastOn(
    t.ansi2 ?? t.done ?? t.solid,
    textSurfaces,
    4.5,
    light ? "#1a7f37" : "#3fb950",
  );
  const danger = ensureContrastOn(
    t.ansi1 ?? t.blocked,
    textSurfaces,
    4.5,
    light ? "#cf222e" : "#f85149",
  );
  const warning = ensureContrastOn(
    t.ansi3 ?? t.working,
    textSurfaces,
    4.5,
    light ? "#9a6700" : "#d29922",
  );
  const info = ensureContrastOn(t.ansi4 ?? t.accent, textSurfaces, 4.5, accent);
  const merged = ensureContrastOn(t.ansi5 ?? t.unknown ?? t.accent, textSurfaces, 4.5, accent);
  const neutral = ensureContrastOn(t.idle ?? t.muted, textSurfaces, 3.5, muted);

  const result = {
    __themeTokens: true,
    light,
    bg,
    canvas: bg,
    surface,
    opaque,
    subtle,
    inset,
    raised,
    hover,
    selected,
    border,
    borderMuted,
    fg,
    muted,
    dim,
    accent,
    accentBg: withAlpha(accent, light ? 0.14 : 0.18),
    onAccent: inkOn(accent),
    success,
    danger,
    warning,
    info,
    merged,
    neutral,
    dangerBg: withAlpha(danger, light ? 0.1 : 0.16),
    warningBg: withAlpha(warning, light ? 0.12 : 0.16),
    successBg: withAlpha(success, light ? 0.12 : 0.16),
    infoBg: withAlpha(info, light ? 0.1 : 0.14),
    badgeBg: raised,
    tabUnderline: accent,
    additionBg: withAlpha(success, light ? 0.18 : 0.16),
    deletionBg: withAlpha(danger, light ? 0.16 : 0.14),
    additionNumBg: withAlpha(success, light ? 0.3 : 0.34),
    deletionNumBg: withAlpha(danger, light ? 0.28 : 0.32),
    hunkBg: withAlpha(info, light ? 0.12 : 0.14),
    hunkText: info,
    wordAddBg: withAlpha(success, 0.42),
    wordDelBg: withAlpha(danger, 0.42),
  };
  return result;
}

export const themeTokens = tokens;

export function statusColors(theme) {
  const c = tokens(theme);
  return {
    open: c.success,
    closed: c.danger,
    merged: c.merged,
    draft: c.neutral,
    success: c.success,
    danger: c.danger,
    warning: c.warning,
    info: c.info,
    neutral: c.neutral,
    ink: inkOn,
  };
}

export function diffColors(theme) {
  const c = tokens(theme);
  return {
    bg: c.bg,
    subtle: c.subtle,
    border: c.borderMuted,
    fg: c.fg,
    muted: c.muted,
    dim: c.dim,
    success: c.success,
    danger: c.danger,
    accent: c.accent,
    additionBg: c.additionBg,
    deletionBg: c.deletionBg,
    additionNumBg: c.additionNumBg,
    deletionNumBg: c.deletionNumBg,
    hunkBg: c.hunkBg,
    hunkText: c.hunkText,
    wordAddBg: c.wordAddBg,
    wordDelBg: c.wordDelBg,
  };
}

export function labelColor(label, themeOrTokens) {
  return labelColors(label, themeOrTokens).bg;
}

export function labelColors(label, themeOrTokens) {
  const c =
    themeOrTokens && themeOrTokens.__themeTokens ? themeOrTokens : tokens(themeOrTokens);
  const item = typeof label === "string" ? { color: label } : asObject(label);
  const color = parseColor(item.color);
  const bg = color ? compositeHex(formatColor(color), c.raised, c.raised) : c.raised;
  return { bg, fg: inkOn(bg) };
}
