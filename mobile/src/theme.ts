// Colours, shapes, logo and font. The app follows the phone's light or dark setting: light is a Sehhaty-style
// layout in the prototype's colours (teal, moonlight blue, warm sand); dark is a deep teal. Screens read the colours from C
// while rendering and build their style sheets with themed(), so both follow a switch without a restart.
import { Appearance, type ImageSourcePropType } from 'react-native';

export type Scheme = 'light' | 'dark';

const DARK = {
  bg: '#0F1A1C', card: '#172427', edge: '#22393C', ink: '#EEF6F4', inkSoft: '#B5C9C6', muted: '#86A09C',
  teal: '#5AA7A7', tealMid: '#6FBDB5', mint: '#96D7C6', mintSoft: '#173A38', mintCard: '#1A3234',
  dark: '#0B1E20', darkBar: '#1E4C55', lime: '#E2D36B', yellow: '#2B2713', yellowInk: '#E2D36B',
  lavender: '#1B2733', blue: '#8EA9D6', line: '#24373A', red: '#FF7A6B', white: '#FFFFFF',
  head: '#0F1A1C', headInk: '#EEF6F4', headSoft: '#A9C6C1', tile: '#1C3335', tileInk: '#96D7C6',
  amberBg: '#2E2712', amberInk: '#E2D36B', redBg: '#3A1C17', redInk: '#FF8A7A', grayBg: '#22302F', shadow: '#000000',
};
// Light: the prototype's colours (calm teal, moonlight blue, mint, warm sand background) under Aoun's logo.
const LIGHT: typeof DARK = {
  bg: '#FBF8F2', card: '#FFFFFF', edge: '#E7E6DE', ink: '#173F42', inkSoft: '#3A5658', muted: '#6B8285',
  teal: '#2F7F80', tealMid: '#5AA7A7', mint: '#2F7F80', mintSoft: '#E3F3EE', mintCard: '#EEF7F4',
  dark: '#173F42', darkBar: '#2F7F80', lime: '#B49A1E', yellow: '#FBF3D6', yellowInk: '#6E5A00',
  lavender: '#EEF1F8', blue: '#6C8CBF', line: '#ECEAE2', red: '#C0533F', white: '#FFFFFF',
  head: '#FFFFFF', headInk: '#173F42', headSoft: '#5A7375', tile: '#E3F3EE', tileInk: '#2F7F80',
  amberBg: '#FBF0D9', amberInk: '#7A5300', redBg: '#FBE9E4', redInk: '#8A2A1C', grayBg: '#F0EFEA', shadow: '#173F42',
};
// The prototype's signature gradient: teal to moonlight blue (hero card, Rufaida's listening bar).
const BRAND = ['#2F7F80', '#4A8C9C', '#6C8CBF'] as const;
const GRADS = {
  dark: { callBg: ['#1D4A4C', '#163A3D', '#0F2E30'], lock: ['#1E4547', '#183A3C', '#1A3540'], apptCard: ['#245F63', '#1B4650'],
    notebookHead: ['#6C8CBF', '#5AA7A7'], head: ['#0F1A1C', '#0F1A1C'], brand: ['#245F63', '#2F6475', '#4C6A96'] },
  light: { callBg: ['#1D4A4C', '#163A3D', '#0F2E30'], lock: ['#1E4547', '#183A3C', '#1A3540'], apptCard: BRAND,
    notebookHead: ['#6C8CBF', '#5AA7A7'], head: ['#FFFFFF', '#FFFFFF'], brand: BRAND },
} as const;
type Grad = { [K in keyof typeof GRADS.dark]: readonly [string, string, ...string[]] };

export let scheme: Scheme = Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
export const C = { ...(scheme === 'dark' ? DARK : LIGHT) };
export const GRAD: Grad = { ...(GRADS[scheme] as unknown as Grad) };
export const R = { card: 22, pill: 999, tile: 18, row: 16 };

// The phone call uses a blue surface in both system appearances.
export const callColors = {
  bg: '#0D3566', surface: '#164678', patient: '#225A93', dock: '#0A2B55',
  edge: '#48729D', ink: '#FFFFFF', secondary: '#D8E9FB', accent: '#B9DFFF',
  error: '#FFD2C8', gradient: ['#21578F', '#164678'] as const,
};

/** The new Aoun lockup: blue for light surfaces, white for dark ones. */
export const LOGO: Record<Scheme, ImageSourcePropType> = {
  light: require('../assets/logo-light.png'),
  dark: require('../assets/logo-dark.png'),
};
export const LOGO_RATIO = 1204 / 426;
export const logo = () => LOGO[scheme];

/** Switch every colour in place; the root remounts so screens pick them up. */
export function applyScheme(next: Scheme) {
  if (next === scheme) return false;
  scheme = next;
  Object.assign(C, next === 'dark' ? DARK : LIGHT);
  Object.assign(GRAD, GRADS[next]);
  return true;
}

/** A style sheet that is rebuilt from C for the current scheme (and cached per scheme). */
export function themed<T extends object>(make: () => T): T {
  const cache: Partial<Record<Scheme, T>> = {};
  const now = () => (cache[scheme] ??= make());
  return new Proxy({} as T, { get: (_t, key) => (now() as Record<string | symbol, unknown>)[key] });
}

// IBM Plex Sans Arabic for Arabic, Urdu and Latin-script languages; the phone's own font for Hindi and Bengali.
export const FONT = {
  400: 'IBMPlexSansArabic_400Regular', 500: 'IBMPlexSansArabic_500Medium',
  600: 'IBMPlexSansArabic_600SemiBold', 700: 'IBMPlexSansArabic_700Bold',
} as const;
export function fontFor(weight: string | number | undefined, lang: string): { fontFamily?: string; fontWeight?: '400' | '500' | '600' | '700' | '800' } {
  const w = Number(weight ?? 400);
  if (lang === 'hi' || lang === 'bn') return { fontWeight: (w >= 700 ? '700' : w >= 600 ? '600' : w >= 500 ? '500' : '400') };
  return { fontFamily: w >= 700 ? FONT[700] : w >= 600 ? FONT[600] : w >= 500 ? FONT[500] : FONT[400] };
}

// Tiles were drawn with deep colours for the dark look. In light mode each becomes the matching soft tint from
// the prototype's palette (mint, sand, moonlight, rose), with an ink dark enough to read on it.
const TINTS: Record<string, [string, string]> = {
  '#0F2638': ['#E3F3EE', '#2F7F80'], '#162837': ['#E6EEF6', '#3D6D94'], '#151537': ['#ECEFF8', '#4C6A96'],
  '#372C15': ['#FBF0D9', '#7A5300'], '#372D15': ['#FBF0D9', '#7A5300'], '#37151F': ['#FBE9EE', '#9A3B5A'],
};
/** [background, ink] for a tile, following the light or dark setting. */
export function tile(bg: string, ink: string): [string, string] {
  if (scheme === 'dark') return [bg, ink];
  return TINTS[bg.toUpperCase()] ?? TINTS[bg] ?? [bg, ink];
}
