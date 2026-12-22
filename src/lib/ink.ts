// Text colour for a coloured badge. The TTC's own pairing is kept when it is readable; white on the Line 5 orange is not.
const lum = (hex: string) => { const [r, g, b] = [0, 2, 4].map((i) => { const u = parseInt(hex.slice(i, i + 2), 16) / 255; return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export function inkOn(ground: string, preferred: string) {
  if (contrast(ground, preferred) >= 4.5) return preferred;
  // On a middling red or teal neither white nor the soft black reaches 4.5, but full black always does where white fails
  return ['ffffff', '10131a'].find((c) => contrast(ground, c) >= 4.5) ?? '000000';
}
