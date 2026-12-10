// Copied unchanged from Scott's stp-shiny project (src/recolor.ts). Change it there and copy it back here, so the two stay the same.
/**
 * The recolour engine. Pure: typed arrays in, typed arrays out, no file or network
 * access, so another app (Solodex, Tier List Creator) can bundle it as is.
 *
 * How it works
 * 1. The artwork's colours are grouped into clusters (k-means in Lab).
 * 2. The sprite's normal colours come from the colour table, with how many pixels each covers.
 * 3. Art clusters are matched to sprite colours by optimal transport: close colours match,
 *    and each side's share of the picture has to roughly balance. The balance is what tells
 *    Drowzee's grey-brown legs apart from its yellow body, even though the art's brown is
 *    much greyer than the sprite's.
 * 4. Each pixel moves the way its matched sprite colour moves (normal -> shiny): the hue turns
 *    by the same angle, chroma scales by the same ratio and lightness shifts by the same
 *    amount, so the artwork keeps its own shading.
 * Near-black line art is left alone, and an override can protect regions (an ear, an eye)
 * that the automatic match gets wrong.
 *
 * Guide (optional, the species' HOME colour pairs): a game sprite has few colours, and its tiny
 * ones (a white eye glint, a grey claw) can swallow a big part of the art, while gen 2's two-colour
 * sprites can't tell body parts apart at all. HOME's renders are shaded like the artwork, so the
 * art is matched to the HOME colours instead (step 3), and each HOME pair is then swapped for the
 * game pair that looks like it: a similar normal colour (matchCost, which forgives the HOME
 * renders being greyer than the sprite), a similar shiny colour, and a similar change between the
 * two (so a colour that changes never stands for one that stays). The colours applied are still
 * the game's own.
 *
 * Scored on all 649 official artworks against the official shiny art (tools: recolour every artwork,
 * average Lab distance per species), the guide and the gentler saturation for big changes below cut
 * the badly-off species (average error over 25) from 56 to 29 with Black/White's colours, 54 to 25
 * with Platinum's and 65 to 35 with Emerald's.
 */
import { rgbToLab, labToRgb, hexToRgb } from './color.js'
import type { ColorPair } from './palette.js'

export interface RGBAImage {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** Coordinates are fractions of the image width/height (0-1), so they fit any size of the same art. */
export type Protect =
  | { type: 'fill'; at: [number, number]; note?: string }
  | { type: 'poly'; points: [number, number][]; note?: string }

export interface Override {
  protect?: Protect[]
  /** Number of art colour clusters (default 20). */
  clusters?: number
  note?: string
}

export interface ClusterReport {
  color: string
  share: number
  targets: { normal: string; shiny: string; weight: number }[]
}

const OUTLINE_L = 14

function smooth(x: number, a: number, b: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

function rng(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface PairInfo {
  N: number[]
  S: number[]
  count: number
  dL: number
  dA: number
  dB: number
  dh: number
  ratio: number
  /** chroma to add when the shiny is more colourful than the normal */
  dC: number
  /** 0-1: how much of the change to apply (tiny changes are sprite rounding noise) */
  amount: number
  /** 0 = grey source colour (shift a/b), 1 = coloured (rotate hue, scale chroma) */
  t: number
  changed: boolean
  /** how far the colour moves (Lab distance) */
  dist: number
}

function pairInfo(p: ColorPair): PairInfo {
  const N = rgbToLab(...hexToRgb(p[0]))
  const S = rgbToLab(...hexToRgb(p[1]))
  const CN = Math.hypot(N[1], N[2])
  const CS = Math.hypot(S[1], S[2])
  let dh = Math.atan2(S[2], S[1]) - Math.atan2(N[2], N[1])
  if (dh > Math.PI) dh -= 2 * Math.PI
  if (dh < -Math.PI) dh += 2 * Math.PI
  const dist = Math.hypot(S[0] - N[0], S[1] - N[1], S[2] - N[2])
  return {
    N, S, count: p[2],
    dL: S[0] - N[0], dA: S[1] - N[1], dB: S[2] - N[2], dh,
    ratio: Math.min(4, Math.max(0.15, (CS + 3) / (CN + 3))),
    dC: CS - CN,
    amount: smooth(dist, 4, 14),
    t: smooth(CN, 6, 14),
    changed: dist > 3,
    dist,
  }
}

interface Target {
  q: PairInfo
  w: number
  /** chroma multiplier: takes the art cluster's own chroma to the shiny colour's */
  gain: number
  /** hue turn: takes the art cluster's own hue to the shiny colour's */
  dh: number
  /** 0 = art cluster is grey, so its hue means nothing: use the shiny hue directly */
  hueTrust: number
  hS: number
}

function transfer(L: number, a: number, b: number, t: Target, out: number[]) {
  const q = t.q
  const C = Math.hypot(a, b) * t.gain
  const h = Math.atan2(b, a) + t.dh
  // coloured source: turn the hue / scale the chroma; a grey art cluster takes the shiny hue outright
  const ca = t.hueTrust * C * Math.cos(h) + (1 - t.hueTrust) * Math.max(C, Math.hypot(q.S[1], q.S[2]) * 0.5) * Math.cos(t.hS)
  const cb = t.hueTrust * C * Math.sin(h) + (1 - t.hueTrust) * Math.max(C, Math.hypot(q.S[1], q.S[2]) * 0.5) * Math.sin(t.hS)
  // grey source colour (white ruff, grey stone): shift a/b by the same amount the sprite shifts
  const a2 = a + q.dA, b2 = b + q.dB
  const m = q.amount
  out[0] = Math.min(100, Math.max(0, L + q.dL * m))
  out[1] = a + (q.t * ca + (1 - q.t) * a2 - a) * m
  out[2] = b + (q.t * cb + (1 - q.t) * b2 - b) * m
}

/** Colour distance for matching art to sprite: hue counts most, chroma and lightness less,
 *  because the artwork is usually lighter and more (or less) saturated than the sprite. */
function matchCost(L1: number, a1: number, b1: number, L2: number, a2: number, b2: number) {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2)
  let dh = Math.atan2(b1, a1) - Math.atan2(b2, a2)
  if (dh > Math.PI) dh -= 2 * Math.PI
  if (dh < -Math.PI) dh += 2 * Math.PI
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin(dh / 2)
  // art more colourful than the sprite colour is a worse match than art paler than it
  // (artwork is lit and shaded; a tinted highlight should not match the sprite's pure white)
  const dC = C1 > C2 ? 0.6 * (C1 - C2) : 0.3 * (C2 - C1)
  return Math.hypot(0.4 * (L1 - L2), dC, dH)
}

function protectMask(img: RGBAImage, lab: Float32Array, protect: Protect[]): Uint8Array {
  const { width: W, height: H } = img
  const mask = new Uint8Array(W * H)
  for (const p of protect) {
    if (p.type === 'poly') {
      const pts = p.points.map(([x, y]) => [x * W, y * H])
      let x0 = W, x1 = 0, y0 = H, y1 = 0
      for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, Math.ceil(y1)); y++)
        for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, Math.ceil(x1)); x++) {
          let inside = false
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, yi] = pts[i], [xj, yj] = pts[j]
            if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
          }
          if (inside) mask[y * W + x] = 1
        }
    } else {
      // flood fill inside the line art from the seed, then grow over the anti-aliased edge
      const sx = Math.round(p.at[0] * W), sy = Math.round(p.at[1] * H)
      const open = (i: number) => img.data[i * 4 + 3] >= 128 && lab[i * 3] > 30
      const region = new Uint8Array(W * H)
      const stack = [sy * W + sx]
      if (!open(stack[0])) continue
      region[stack[0]] = 1
      while (stack.length) {
        const i = stack.pop()!
        const x = i % W, y = (i / W) | 0
        for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1])
          if (j >= 0 && !region[j] && open(j)) { region[j] = 1; stack.push(j) }
      }
      const r = Math.max(2, Math.round(W / 400))
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          if (!region[y * W + x]) continue
          for (let dy = -r; dy <= r; dy++)
            for (let dx = -r; dx <= r; dx++) {
              const xx = x + dx, yy = y + dy
              if (xx >= 0 && yy >= 0 && xx < W && yy < H) mask[yy * W + xx] = 1
            }
        }
    }
  }
  return mask
}

export function recolor(
  art: RGBAImage,
  pairs: ColorPair[],
  override: Override = {},
  guide?: ColorPair[],
): { image: RGBAImage; clusters: ClusterReport[] } {
  const { width: W, height: H, data } = art
  const n = W * H
  const lab = new Float32Array(n * 3)
  const tmp: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    rgbToLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2], tmp)
    lab[i * 3] = tmp[0]; lab[i * 3 + 1] = tmp[1]; lab[i * 3 + 2] = tmp[2]
  }
  const body = (i: number) => data[i * 4 + 3] >= 128 && lab[i * 3] >= OUTLINE_L

  // --- sprite colours -------------------------------------------------------
  const gameInfos = pairs.map(pairInfo).filter((q) => q.N[0] >= OUTLINE_L)
  const out = new Uint8ClampedArray(data)
  if (!gameInfos.some((q) => q.changed)) return { image: { width: W, height: H, data: out }, clusters: [] }
  // With a guide, the art is matched to the guide's colours, and each guide pair stands for the game
  // pair that looks like it (see the top of this file).
  const guideInfos = guide?.length ? guide.map(pairInfo).filter((q) => q.N[0] >= OUTLINE_L) : null
  const infos = guideInfos ?? gameInfos
  const toGame = new Map<PairInfo, PairInfo>()
  const gameFor = (h: PairInfo): PairInfo => {
    if (!guideInfos) return h
    let g = toGame.get(h)
    if (!g) {
      let bd = Infinity
      for (const q of gameInfos) {
        const d = matchCost(h.N[0], h.N[1], h.N[2], q.N[0], q.N[1], q.N[2])
          + matchCost(h.S[0], h.S[1], h.S[2], q.S[0], q.S[1], q.S[2])
          + Math.hypot(h.dL - q.dL, h.dA - q.dA, h.dB - q.dB)
        if (d < bd) { bd = d; g = q }
      }
      toGame.set(h, g!)
    }
    return g!
  }
  const spriteTotal = infos.reduce((s, q) => s + q.count, 0)
  const b = infos.map((q) => q.count / spriteTotal)

  // --- k-means on the art ---------------------------------------------------
  const K = override.clusters ?? 20
  const sample: number[] = []
  let bodyCount = 0
  for (let i = 0; i < n; i++) if (body(i)) bodyCount++
  const stride = Math.max(1, Math.floor(bodyCount / 40000))
  let seen = 0
  for (let i = 0; i < n; i++) if (body(i) && seen++ % stride === 0) sample.push(i)
  const rand = rng(12345)
  const cent: number[][] = []
  const d2 = new Float64Array(sample.length).fill(Infinity)
  let pick = sample[Math.floor(rand() * sample.length)]
  for (let k = 0; k < K; k++) {
    cent.push([lab[pick * 3], lab[pick * 3 + 1], lab[pick * 3 + 2]])
    let sum = 0
    for (let s = 0; s < sample.length; s++) {
      const i = sample[s]
      const c = cent[k]
      const d = (lab[i * 3] - c[0]) ** 2 + (lab[i * 3 + 1] - c[1]) ** 2 + (lab[i * 3 + 2] - c[2]) ** 2
      if (d < d2[s]) d2[s] = d
      sum += d2[s]
    }
    if (sum === 0) break
    let r = rand() * sum
    for (let s = 0; s < sample.length; s++) { r -= d2[s]; if (r <= 0) { pick = sample[s]; break } }
  }
  const nearest = (L: number, a: number, bb: number) => {
    let best = 0, bd = Infinity
    for (let k = 0; k < cent.length; k++) {
      const c = cent[k]
      const d = (L - c[0]) ** 2 + (a - c[1]) ** 2 + (bb - c[2]) ** 2
      if (d < bd) { bd = d; best = k }
    }
    return best
  }
  for (let it = 0; it < 15; it++) {
    const acc = cent.map(() => [0, 0, 0, 0])
    for (const i of sample) {
      const k = nearest(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2])
      acc[k][0] += lab[i * 3]; acc[k][1] += lab[i * 3 + 1]; acc[k][2] += lab[i * 3 + 2]; acc[k][3]++
    }
    for (let k = 0; k < cent.length; k++) if (acc[k][3]) cent[k] = [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]]
  }
  const mass = cent.map(() => 0)
  for (const i of sample) mass[nearest(lab[i * 3], lab[i * 3 + 1], lab[i * 3 + 2])]++
  const a = mass.map((m) => m / sample.length)

  // --- unbalanced optimal transport: art clusters -> sprite colours ----------
  const J = cent.length, I = infos.length
  const eps = 0.08, tau = 0.08, fi = tau / (tau + eps)
  const Kmat = cent.map((c) =>
    infos.map((q) => Math.exp(-matchCost(c[0], c[1], c[2], q.N[0], q.N[1], q.N[2]) / 20 / eps)),
  )
  let u = new Array(J).fill(1), v = new Array(I).fill(1)
  for (let it = 0; it < 400; it++) {
    u = u.map((_, j) => { let s = 0; for (let i = 0; i < I; i++) s += Kmat[j][i] * v[i]; return a[j] > 0 ? Math.pow(a[j] / Math.max(s, 1e-300), fi) : 0 })
    v = v.map((_, i) => { let s = 0; for (let j = 0; j < J; j++) s += Kmat[j][i] * u[j]; return Math.pow(b[i] / Math.max(s, 1e-300), fi) })
  }
  const mk = (j: number, q: PairInfo, w: number): Target => {
    const c = cent[j]
    const Ccl = Math.hypot(c[1], c[2])
    const CS = Math.hypot(q.S[1], q.S[2])
    const hS = Math.atan2(q.S[2], q.S[1])
    return {
      q, w,
      // the cluster's chroma scales like the sprite's, plus whatever colour the shiny adds:
      // greyer art than sprite (Drowzee's legs) still gains the full colour, but is not blown up
      // Small changes follow the art: its chroma scales like the sprite's, plus any colour the
      // shiny adds. Big changes (brown -> crimson, orange -> blue) take the shiny colour's own
      // strength, because the official shiny art is about as colourful as the shiny sprite even
      // where the normal art is much greyer than the normal sprite.
      gain: (() => {
        const rel = (Math.max(Ccl, 3) * q.ratio + Math.max(0, q.dC)) / Math.max(Ccl, 3)
        const anchored = CS / Math.max(Ccl, 3)
        // With a game palette (guided), 0.75 rather than all the way: game sprites are more saturated
        // than the artwork, so the shiny sprite colour's full strength overshoots (0.75 scored best of
        // 0.5-1.25 on the 649 artworks). HOME renders are shaded like the art and keep the full strength.
        const m = smooth(q.dist, 10, 30) * (guideInfos ? 0.75 : 1)
        return Math.min(8, Math.max(0.15, rel * (1 - m) + anchored * m))
      })(),
      dh: hS - Math.atan2(c[2], c[1]),
      hueTrust: Math.max(smooth(Ccl, 8, 16), 1 - smooth(Math.abs(q.dC), 6, 15)),
      hS,
    }
  }
  const targets: Target[][] = cent.map((_, j) => {
    const row = infos.map((q, i) => ({ q: gameFor(q), w: u[j] * Kmat[j][i] * v[i] }))
    let sum = row.reduce((s, r) => s + r.w, 0)
    if (!(sum > 0)) {
      // nothing matched (shouldn't happen): fall back to the nearest sprite colour
      let bi = 0, bd = Infinity
      infos.forEach((q, i) => { const d = matchCost(cent[j][0], cent[j][1], cent[j][2], q.N[0], q.N[1], q.N[2]); if (d < bd) { bd = d; bi = i } })
      return [mk(j, gameFor(infos[bi]), 1)]
    }
    // a second target only if it moves colours the same way: blending blue with brown makes mud
    const sorted = row.sort((x, y) => y.w - x.w)
    const first = sorted[0].q
    const top = sorted
      .filter((r, k) => k === 0 || (r.w >= 0.3 * sum && Math.hypot(r.q.dL - first.dL, r.q.dA - first.dA, r.q.dB - first.dB) < 15))
      .slice(0, 2)
    sum = top.reduce((s, r) => s + r.w, 0)
    return top.map((r) => mk(j, r.q, r.w / sum))
  })

  // --- per pixel -------------------------------------------------------------
  const prot = override.protect?.length ? protectMask(art, lab, override.protect) : null
  const sigma2 = 2 * 6 * 6
  const res = [0, 0, 0]
  const dist = new Float64Array(J)
  const own = new Int16Array(n).fill(-1)
  const put = (i: number, L: number, A: number, B: number, keep: number, nl: number, na: number, nb: number) => {
    const [r, g, bl] = labToRgb(nl * (1 - keep) + L * keep, na * (1 - keep) + A * keep, nb * (1 - keep) + B * keep)
    out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = bl
  }
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] === 0 || (prot && prot[i])) continue
    const L = lab[i * 3], A = lab[i * 3 + 1], B = lab[i * 3 + 2]
    const keep = 1 - smooth(L, OUTLINE_L - 6, OUTLINE_L + 4)
    if (keep >= 1) continue
    let dmin = Infinity
    for (let k = 0; k < J; k++) {
      const c = cent[k]
      dist[k] = (L - c[0]) ** 2 + (A - c[1]) ** 2 + (B - c[2]) ** 2
      if (dist[k] < dmin) { dmin = dist[k]; own[i] = k }
    }
    let sl = 0, sa = 0, sb = 0, sw = 0
    for (let k = 0; k < J; k++) {
      const w = Math.exp(-(dist[k] - dmin) / sigma2)
      if (w < 0.05) continue
      for (const t of targets[k]) {
        transfer(L, A, B, t, res)
        const ww = w * t.w
        sl += res[0] * ww; sa += res[1] * ww; sb += res[2] * ww; sw += ww
      }
    }
    put(i, L, A, B, keep, sl / sw, sa / sw, sb / sw)
  }

  // --- coloured line art follows the colour it outlines -----------------------
  // A dark red edge round an orange flame matches the sprite's all-purpose dark outline,
  // which barely changes; in the art it belongs to the flame, so it takes the flame's change.
  const change = cent.map((c, k) => {
    transfer(c[0], c[1], c[2], targets[k][0], res)
    return Math.hypot(res[0] - c[0], res[1] - c[1], res[2] - c[2])
  })
  const hueOf = (i: number) => Math.atan2(lab[i * 3 + 2], lab[i * 3 + 1])
  const chromaOf = (i: number) => Math.hypot(lab[i * 3 + 1], lab[i * 3 + 2])
  // small radius, so the search does not reach across a black line into a neighbouring part
  const R = Math.max(2, Math.round(W / 200))
  const step = 1
  const votes = new Float64Array(J)
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (own[i] < 0) continue
      const L = lab[i * 3]
      if (L > 70 || chromaOf(i) < 10) continue
      votes.fill(0)
      const h = hueOf(i)
      let best = -1
      for (let dy = -R; dy <= R; dy += step)
        for (let dx = -R; dx <= R; dx += step) {
          const xx = x + dx, yy = y + dy
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
          const j = yy * W + xx, k = own[j]
          if (k < 0 || k === own[i] || change[k] < 20 || chromaOf(j) < 10) continue
          let dh = Math.abs(hueOf(j) - h)
          if (dh > Math.PI) dh = 2 * Math.PI - dh
          if (dh > 1.2) continue
          votes[k]++
          if (best < 0 || votes[k] > votes[best]) best = k
        }
      if (best < 0) continue
      // only a darker line of the same colour as the region it borders
      const cb = cent[best]
      let dhc = Math.abs(Math.atan2(cb[2], cb[1]) - h)
      if (dhc > Math.PI) dhc = 2 * Math.PI - dhc
      if (change[own[i]] > 0.5 * change[best] || Math.hypot(cb[1], cb[2]) < 15 || dhc > 0.9 || L > cb[0] + 10) continue
      transfer(L, lab[i * 3 + 1], lab[i * 3 + 2], targets[best][0], res)
      put(i, L, lab[i * 3 + 1], lab[i * 3 + 2], 1 - smooth(L, OUTLINE_L - 6, OUTLINE_L + 4), res[0], res[1], res[2])
    }

  const hex = (l: number[]) => { const [r, g, bl] = labToRgb(l[0], l[1], l[2]); return '#' + [r, g, bl].map((x) => x.toString(16).padStart(2, '0')).join('') }
  const clusters: ClusterReport[] = cent
    .map((c, j) => ({
      color: hex(c),
      share: a[j],
      targets: targets[j].map((t) => ({ normal: hex(t.q.N), shiny: hex(t.q.S), weight: Math.round(t.w * 100) / 100 })),
    }))
    .sort((x, y) => y.share - x.share)
  return { image: { width: W, height: H, data: out }, clusters }
}
