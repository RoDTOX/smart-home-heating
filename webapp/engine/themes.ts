export type ThemeId =
  | 'ha-charcoal'
  | 'glass-glow'
  | 'smartiva-dark'
  | 'nordic-light'
  | 'smartiva-glass'
  | 'meteo-live';

export interface ThemeTokens {
  id: ThemeId;
  label: string;
  mode: 'dark' | 'light';
  /** Layer 1 canvas background */
  bg: string;
  /** Layer 1 solid content card surface (never translucent glass) */
  surface: string;
  /** Layer 1 elevated control / inset fill */
  elev: string;
  /** Subtle 1px hairline separator */
  border: string;
  /** Primary text (>= 4.5:1 contrast) */
  fg: string;
  /** Secondary metadata text (>= 4.5:1 contrast) */
  muted: string;
  /** Selective system tint for active selection / primary CTA */
  tint: string;
  tintFg: string;
  /** Thermal semantic accents */
  heat: string;
  heatFg: string;
  glow: string;
  idle: string;
  ok: string;
  okFg: string;
  warn: string;
  warnFg: string;
  danger: string;
  frost: string;
  frostFg: string;
  /** Layer 2 Liquid Glass tokens (floating navigation, popovers, toasts ONLY) */
  glassBg: string;
  glassBorder: string;
  glassSpecular: string;
  glassShadow: string;
  cardShadow: string;
  radius: string;
  blur: string;
}

export const THEMES: Record<ThemeId, ThemeTokens> = {
  'smartiva-glass': {
    id: 'smartiva-glass',
    label: 'Carbon',
    mode: 'dark',
    bg: '#0E1014',
    surface: '#161920',
    elev: '#1F232D',
    border: 'rgba(255, 255, 255, 0.09)',
    fg: '#F3F4F6',
    muted: '#9CA3AF',
    tint: '#2563EB',
    tintFg: '#FFFFFF',
    heat: '#EA7A1E',
    heatFg: '#16171B',
    glow: 'rgba(234, 122, 30, 0.20)',
    idle: '#7D9EC0',
    ok: '#30D158',
    okFg: '#16171B',
    warn: '#FFD60A',
    warnFg: '#16171B',
    danger: '#FF453A',
    frost: '#64D2FF',
    frostFg: '#06131F',
    glassBg: 'rgba(22, 25, 32, 0.90)',
    glassBorder: 'rgba(255, 255, 255, 0.12)',
    glassSpecular: 'rgba(255, 255, 255, 0.12)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.38)',
    cardShadow: '0 1px 3px rgba(0, 0, 0, 0.36)',
    radius: '20px',
    blur: '24px',
  },
  'nordic-light': {
    id: 'nordic-light',
    label: 'Alpin',
    mode: 'light',
    bg: '#F3F4F6',
    surface: '#FFFFFF',
    elev: '#EAECF0',
    border: 'rgba(15, 23, 42, 0.08)',
    fg: '#111827',
    muted: '#525866',
    tint: '#1D4ED8',
    tintFg: '#FFFFFF',
    heat: '#B04D00',
    heatFg: '#FFFFFF',
    glow: 'rgba(176, 77, 0, 0.16)',
    idle: '#416588',
    ok: '#1A6E31',
    okFg: '#FFFFFF',
    warn: '#9A4600',
    warnFg: '#FFFFFF',
    danger: '#D70015',
    frost: '#0369A1',
    frostFg: '#FFFFFF',
    glassBg: 'rgba(255, 255, 255, 0.92)',
    glassBorder: 'rgba(15, 23, 42, 0.08)',
    glassSpecular: 'rgba(255, 255, 255, 0.70)',
    glassShadow: '0 8px 32px rgba(15, 23, 42, 0.08)',
    cardShadow: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 16px -4px rgba(15, 23, 42, 0.06)',
    radius: '20px',
    blur: '24px',
  },
  'ha-charcoal': {
    id: 'ha-charcoal',
    label: 'Ardezie',
    mode: 'dark',
    bg: '#121316',
    surface: '#1C1E24',
    elev: '#272A32',
    border: 'rgba(255, 255, 255, 0.09)',
    fg: '#F2F3F7',
    muted: '#989BA8',
    tint: '#0A84FF',
    tintFg: '#FFFFFF',
    heat: '#FFA63D',
    heatFg: '#16171B',
    glow: 'rgba(255, 166, 61, 0.28)',
    idle: '#7498BC',
    ok: '#3EC27A',
    okFg: '#16171B',
    warn: '#F2C230',
    warnFg: '#16171B',
    danger: '#FF5449',
    frost: '#5FD0E8',
    frostFg: '#06131F',
    glassBg: 'rgba(28, 30, 36, 0.88)',
    glassBorder: 'rgba(255, 255, 255, 0.12)',
    glassSpecular: 'rgba(255, 255, 255, 0.15)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.38)',
    cardShadow: '0 1px 3px rgba(0, 0, 0, 0.30)',
    radius: '20px',
    blur: '24px',
  },
  'smartiva-dark': {
    id: 'smartiva-dark',
    label: 'Noapte OLED',
    mode: 'dark',
    bg: '#000000',
    surface: '#121214',
    elev: '#1F1F24',
    border: 'rgba(255, 255, 255, 0.11)',
    fg: '#FAFAFC',
    muted: '#9696A0',
    tint: '#0A84FF',
    tintFg: '#FFFFFF',
    heat: '#FF8A1F',
    heatFg: '#16171B',
    glow: 'rgba(255, 138, 31, 0.32)',
    idle: '#6A8CAF',
    ok: '#30D158',
    okFg: '#16171B',
    warn: '#FFD60A',
    warnFg: '#16171B',
    danger: '#FF453A',
    frost: '#5AC8FA',
    frostFg: '#06131F',
    glassBg: 'rgba(18, 18, 20, 0.88)',
    glassBorder: 'rgba(255, 255, 255, 0.13)',
    glassSpecular: 'rgba(255, 255, 255, 0.16)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.45)',
    cardShadow: 'none',
    radius: '20px',
    blur: '24px',
  },
  'glass-glow': {
    id: 'glass-glow',
    label: 'Nordic',
    mode: 'dark',
    bg: '#0C1220',
    surface: '#161E31',
    elev: '#212B42',
    border: 'rgba(255, 255, 255, 0.10)',
    fg: '#F5F7FC',
    muted: '#9AA7C2',
    tint: '#3B9EFF',
    tintFg: '#FFFFFF',
    heat: '#FF9A4D',
    heatFg: '#16171B',
    glow: 'rgba(255, 154, 77, 0.30)',
    idle: '#80B3FF',
    ok: '#4ADE80',
    okFg: '#16171B',
    warn: '#FFD75E',
    warnFg: '#16171B',
    danger: '#FF6B6B',
    frost: '#7DE3FF',
    frostFg: '#06131F',
    glassBg: 'rgba(22, 30, 49, 0.88)',
    glassBorder: 'rgba(255, 255, 255, 0.13)',
    glassSpecular: 'rgba(255, 255, 255, 0.16)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.40)',
    cardShadow: '0 2px 10px rgba(0, 0, 0, 0.28)',
    radius: '20px',
    blur: '24px',
  },
  'meteo-live': {
    id: 'meteo-live',
    label: 'Atmosferă',
    mode: 'dark',
    bg: '#0B1422',
    surface: '#121C2D',
    elev: '#1C2940',
    border: 'rgba(255, 255, 255, 0.14)',
    fg: '#F8FAFC',
    muted: '#A3B6D1',
    tint: '#38A3FF',
    tintFg: '#FFFFFF',
    heat: '#FFA834',
    heatFg: '#16171B',
    glow: 'rgba(255, 168, 52, 0.30)',
    idle: '#7EC4F8',
    ok: '#4ADE80',
    okFg: '#16171B',
    warn: '#FBBF24',
    warnFg: '#16171B',
    danger: '#FF5A5F',
    frost: '#67E8F9',
    frostFg: '#06131F',
    glassBg: 'rgba(18, 28, 45, 0.92)',
    glassBorder: 'rgba(255, 255, 255, 0.16)',
    glassSpecular: 'rgba(255, 255, 255, 0.18)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.42)',
    cardShadow: '0 2px 12px rgba(0, 0, 0, 0.36)',
    radius: '20px',
    blur: '24px',
  },
};

export const THEME_ORDER: ThemeId[] = [
  'smartiva-glass',
  'nordic-light',
  'ha-charcoal',
  'smartiva-dark',
  'glass-glow',
  'meteo-live',
];

export function applyThemeTokens(themeId: ThemeId): void {
  const theme = THEMES[themeId] ?? THEMES['smartiva-glass'];
  const root = document.documentElement;
  root.dataset.theme = theme.id;
  root.dataset.mode = theme.mode;
  root.style.setProperty('--bg', theme.bg);
  root.style.setProperty('--surface', theme.surface);
  root.style.setProperty('--elev', theme.elev);
  root.style.setProperty('--border', theme.border);
  root.style.setProperty('--fg', theme.fg);
  root.style.setProperty('--muted', theme.muted);
  root.style.setProperty('--tint', theme.tint);
  root.style.setProperty('--tint-fg', theme.tintFg);
  root.style.setProperty('--heat', theme.heat);
  root.style.setProperty('--heat-fg', theme.heatFg);
  root.style.setProperty('--glow', theme.glow);
  root.style.setProperty('--idle', theme.idle);
  root.style.setProperty('--ok', theme.ok);
  root.style.setProperty('--ok-fg', theme.okFg);
  root.style.setProperty('--warn', theme.warn);
  root.style.setProperty('--warn-fg', theme.warnFg);
  root.style.setProperty('--danger', theme.danger);
  root.style.setProperty('--frost', theme.frost);
  root.style.setProperty('--frost-fg', theme.frostFg);
  root.style.setProperty('--glass-bg', theme.glassBg);
  root.style.setProperty('--glass-border', theme.glassBorder);
  root.style.setProperty('--glass-specular', theme.glassSpecular);
  root.style.setProperty('--glass-shadow', theme.glassShadow);
  root.style.setProperty('--card-shadow', theme.cardShadow);
  root.style.setProperty('--radius', theme.radius);
  root.style.setProperty('--blur', theme.blur);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme.bg);
  }
}
