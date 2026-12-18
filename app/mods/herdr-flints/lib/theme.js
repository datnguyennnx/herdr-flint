const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function hexParts(value) {
  if (typeof value !== "string") return null;
  const match = HEX.exec(value.trim());
  if (!match) return null;
  let raw = match[1].toLowerCase();
  if (raw.length === 3) raw = raw.replace(/./g, (c) => c + c);
  return raw.slice(0, 6);
}

export function normalizeHex(value, fallback = "#808080") {
  const parts = hexParts(value);
  return parts ? `#${parts}` : normalizeHex(fallback, "#808080");
}

export function parseHex(value) {
  const parts = hexParts(value);
  if (!parts) return null;
  return {
    r: parseInt(parts.slice(0, 2), 16),
    g: parseInt(parts.slice(2, 4), 16),
    b: parseInt(parts.slice(4, 6), 16),
  };
}

function toHex(r, g, b) {
  const part = (v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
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
  const bg = normalizeHex(background, "#121212");
  const fg = normalizeHex(value, "#d0d0d0");
  if (contrast(fg, bg) >= min) return fg;
  const target = contrast("#000000", bg) >= contrast("#ffffff", bg) ? "#000000" : "#ffffff";
  for (let step = 1; step <= 10; step += 1) {
    const next = mix(fg, target, step / 10);
    if (contrast(next, bg) >= min) return next;
  }
  return target;
}

export function withAlpha(value, alpha) {
  const hex = normalizeHex(value, "#808080");
  const a = Math.round(clamp(Number(alpha) || 0, 0, 1) * 255)
    .toString(16)
    .padStart(2, "0");
  return `${hex}${a}`;
}

export function isLightTheme(theme) {
  const t = asObject(theme);
  const bg = normalizeHex(t.background ?? t.canvas ?? t.popover, "#121212");
  return luminance(bg) > 0.42;
}

export function tokens(theme) {
  const t = asObject(theme);
  const light = isLightTheme(t);
  const bg = normalizeHex(t.canvas ?? t.background, light ? "#f6f8fa" : "#121417");
  const surface = normalizeHex(t.popover ?? t.surface, bg);
  const subtle = normalizeHex(t.surface ?? t.background, surface);
  const inset = normalizeHex(t.background ?? t.canvas, bg);
  const raised = normalizeHex(t.raised ?? t.surface, surface);
  const hover = normalizeHex(t.hover ?? t.selected, raised);
  const selected = normalizeHex(t.selected ?? t.hover, hover);
  const border = normalizeHex(t.border, light ? "#b6bcc4" : "#3a4048");
  const borderMuted = normalizeHex(t.hover ?? t.border, border);
  const fg = ensureContrast(t.foreground ?? t.terminal_foreground, bg, 4.5);
  const muted = ensureContrast(t.muted ?? t.dim ?? t.foreground, bg, 3.5);
  const dim = ensureContrast(t.dim ?? t.muted ?? t.foreground, bg, 3);

  const accent = ensureContrast(t.accent ?? t.ansi4 ?? t.solid, bg, 4.5);
  const success = ensureContrast(t.ansi2 ?? t.done ?? t.solid, bg, 4.5);
  const danger = ensureContrast(t.ansi1 ?? t.blocked, bg, 4.5);
  const warning = ensureContrast(t.ansi3 ?? t.working, bg, 4.5);
  const info = ensureContrast(t.ansi4 ?? t.accent, bg, 4.5);
  const merged = ensureContrast(t.ansi5 ?? t.unknown ?? t.accent, bg, 4.5);
  const neutral = ensureContrast(t.idle ?? t.muted, bg, 3.5);

  const result = {
    __themeTokens: true,
    light,
    bg,
    canvas: bg,
    surface,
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
    accentBg: withAlpha(t.accent ?? info, light ? 0.14 : 0.18),
    onAccent: inkOn(accent),
    success,
    danger,
    warning,
    info,
    merged,
    neutral,
    badgeBg: raised,
    tabUnderline: accent,
    additionBg: withAlpha(success, light ? 0.18 : 0.16),
    deletionBg: withAlpha(danger, light ? 0.16 : 0.14),
    additionNumBg: withAlpha(success, light ? 0.3 : 0.34),
    deletionNumBg: withAlpha(danger, light ? 0.28 : 0.32),
    hunkBg: withAlpha(info, light ? 0.12 : 0.14),
    hunkText: ensureContrast(t.ansi4 ?? t.accent ?? info, bg, 4.5),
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
  const parts = hexParts(item.color);
  const bg = parts ? `#${parts}` : c.raised;
  return { bg, fg: inkOn(bg) };
}
