// Copied unchanged from Scott's stp-shiny project (src/color.ts). Change it there and copy it back here, so the two stay the same.
/** sRGB (0-255) <-> CIE Lab (D65). Small, allocation-light helpers used per pixel. */

const lin = new Float64Array(256)
for (let i = 0; i < 256; i++) {
  const c = i / 255
  lin[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

const Xn = 0.95047
const Zn = 1.08883

function f(t: number) {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116
}
function finv(t: number) {
  const t3 = t * t * t
  return t3 > 216 / 24389 ? t3 : (116 * t - 16) / (24389 / 27)
}

export type Lab = [number, number, number]

export function rgbToLab(r: number, g: number, b: number, out: Lab = [0, 0, 0]): Lab {
  const R = lin[r], G = lin[g], B = lin[b]
  const x = (0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / Xn
  const y = 0.2126729 * R + 0.7151522 * G + 0.072175 * B
  const z = (0.0193339 * R + 0.119192 * G + 0.9503041 * B) / Zn
  const fx = f(x), fy = f(y), fz = f(z)
  out[0] = 116 * fy - 16
  out[1] = 500 * (fx - fy)
  out[2] = 200 * (fy - fz)
  return out
}

function gam(c: number) {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
  return Math.max(0, Math.min(255, Math.round(v * 255)))
}

export function labToRgb(L: number, a: number, b: number): [number, number, number] {
  const fy = (L + 16) / 116
  const x = finv(fy + a / 500) * Xn
  const y = finv(fy)
  const z = finv(fy - b / 200) * Zn
  return [
    gam(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    gam(-0.969266 * x + 1.8760108 * y + 0.041556 * z),
    gam(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  ]
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
}
