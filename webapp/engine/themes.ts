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
  warn: string;
  danger: string;
  frost: string;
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
    label: 'Liquid Dark',
    mode: 'dark',
    bg: '#000000',
    surface: '#1C1C1E',
    elev: '#2C2C2E',
    border: 'rgba(255, 255, 255, 0.10)',
    fg: '#F5F5F7',
    muted: 'rgba(235, 235, 245, 0.64)',
    tint: '#0A84FF',
    tintFg: '#FFFFFF',
    heat: '#FF9F0A',
    heatFg: '#16171B',
    glow: 'rgba(255, 159, 10, 0.28)',
    idle: '#7D9EC0',
    ok: '#30D158',
    warn: '#FFD60A',
    danger: '#FF453A',
    frost: '#64D2FF',
    glassBg: 'rgba(28, 28, 30, 0.72)',
    glassBorder: 'rgba(255, 255, 255, 0.12)',
    glassSpecular: 'rgba(255, 255, 255, 0.16)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.36)',
    cardShadow: '0 1px 3px rgba(0, 0, 0, 0.32)',
    radius: '20px',
    blur: '24px',
  },
  'nordic-light': {
    id: 'nordic-light',
    label: 'Liquid Light',
    mode: 'light',
    bg: '#F5F5F7',
    surface: '#FFFFFF',
    elev: '#F2F2F7',
    border: 'rgba(0, 0, 0, 0.08)',
    fg: '#1D1D1F',
    muted: '#6E6E73',
    tint: '#0071E3',
    tintFg: '#FFFFFF',
    heat: '#D96B00',
    heatFg: '#FFFFFF',
    glow: 'rgba(217, 107, 0, 0.22)',
    idle: '#4D7399',
    ok: '#248A3D',
    warn: '#B25000',
    danger: '#D70015',
    frost: '#0071A4',
    glassBg: 'rgba(255, 255, 255, 0.72)',
    glassBorder: 'rgba(0, 0, 0, 0.08)',
    glassSpecular: 'rgba(255, 255, 255, 0.65)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.08)',
    cardShadow: '0 2px 12px rgba(0, 0, 0, 0.04)',
    radius: '20px',
    blur: '24px',
  },
  'ha-charcoal': {
    id: 'ha-charcoal',
    label: 'Graphite',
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
    warn: '#F2C230',
    danger: '#FF5449',
    frost: '#5FD0E8',
    glassBg: 'rgba(28, 30, 36, 0.74)',
    glassBorder: 'rgba(255, 255, 255, 0.12)',
    glassSpecular: 'rgba(255, 255, 255, 0.15)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.38)',
    cardShadow: '0 1px 3px rgba(0, 0, 0, 0.30)',
    radius: '20px',
    blur: '24px',
  },
  'smartiva-dark': {
    id: 'smartiva-dark',
    label: 'OLED Pure',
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
    warn: '#FFD60A',
    danger: '#FF453A',
    frost: '#5AC8FA',
    glassBg: 'rgba(18, 18, 20, 0.76)',
    glassBorder: 'rgba(255, 255, 255, 0.13)',
    glassSpecular: 'rgba(255, 255, 255, 0.16)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.45)',
    cardShadow: 'none',
    radius: '20px',
    blur: '24px',
  },
  'glass-glow': {
    id: 'glass-glow',
    label: 'Midnight Slate',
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
    warn: '#FFD75E',
    danger: '#FF6B6B',
    frost: '#7DE3FF',
    glassBg: 'rgba(22, 30, 49, 0.74)',
    glassBorder: 'rgba(255, 255, 255, 0.13)',
    glassSpecular: 'rgba(255, 255, 255, 0.16)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.40)',
    cardShadow: '0 2px 10px rgba(0, 0, 0, 0.28)',
    radius: '20px',
    blur: '24px',
  },
  'meteo-live': {
    id: 'meteo-live',
    label: 'Meteo Live',
    mode: 'dark',
    bg: '#0B1422',
    surface: '#152033',
    elev: '#202E46',
    border: 'rgba(255, 255, 255, 0.12)',
    fg: '#F8FAFC',
    muted: '#A3B6D1',
    tint: '#38A3FF',
    tintFg: '#FFFFFF',
    heat: '#FFA834',
    heatFg: '#16171B',
    glow: 'rgba(255, 168, 52, 0.30)',
    idle: '#7EC4F8',
    ok: '#4ADE80',
    warn: '#FBBF24',
    danger: '#FF5A5F',
    frost: '#67E8F9',
    glassBg: 'rgba(21, 32, 51, 0.74)',
    glassBorder: 'rgba(255, 255, 255, 0.14)',
    glassSpecular: 'rgba(255, 255, 255, 0.18)',
    glassShadow: '0 8px 32px rgba(0, 0, 0, 0.40)',
    cardShadow: '0 2px 12px rgba(0, 0, 0, 0.32)',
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
  root.style.setProperty('--warn', theme.warn);
  root.style.setProperty('--danger', theme.danger);
  root.style.setProperty('--frost', theme.frost);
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
