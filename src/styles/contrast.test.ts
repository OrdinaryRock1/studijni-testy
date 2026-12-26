import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Hlídá kontrast dvojic text/pozadí v obou režimech (WCAG 2.1 AA). */
const css = readFileSync(resolve(__dirname, 'index.css'), 'utf8');

function readTokens(selector: string): Record<string, string> {
  const block = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!block?.[1]) throw new Error(`Blok ${selector} nenalezen`);
  const tokens: Record<string, string> = {};
  for (const match of block[1].matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    tokens[match[1] as string] = match[2] as string;
  }
  return tokens;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return (
    0.2126 * (channels[0] as number) +
    0.7152 * (channels[1] as number) +
    0.0722 * (channels[2] as number)
  );
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_PAIRS: Array<[string, string]> = [
  ['fg', 'bg'],
  ['fg', 'surface'],
  ['fg', 'surface-muted'],
  ['muted', 'bg'],
  ['muted', 'surface'],
  ['muted', 'surface-muted'],
  ['on-accent', 'accent'],
  ['accent', 'on-accent'], // tlačítko onAccent: zelený text na tmavém podkladu
  ['accent-text', 'bg'],
  ['accent-text', 'surface'],
  ['on-primary', 'primary'],
  ['on-danger', 'danger'],
  ['warning-fg', 'warning-bg'],
];
const UI_PAIRS: Array<[string, string]> = [
  ['focus', 'bg'],
  ['focus', 'surface'],
];

describe.each([
  ['světlý režim', ':root'],
  ['tmavý režim', '.dark'],
])('kontrast tokenů: %s', (_name, selector) => {
  const tokens = readTokens(selector);

  it.each(TEXT_PAIRS)('text %s na %s má alespoň 4.5:1', (fg, bg) => {
    expect(contrast(tokens[fg] as string, tokens[bg] as string)).toBeGreaterThanOrEqual(4.5);
  });

  it.each(UI_PAIRS)('prvek %s na %s má alespoň 3:1', (fg, bg) => {
    expect(contrast(tokens[fg] as string, tokens[bg] as string)).toBeGreaterThanOrEqual(3);
  });
});
