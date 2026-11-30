// Finds a bill's 4 corners in a photo, in plain JS (no OpenCV download), fast enough to
// run the moment the photo is taken. Bills are white or pale paper; the table, menu,
// hands and screens around them are darker or more colourful. So:
//   1. score every pixel for "paper" (bright, not colourful), on a small copy
//   2. split paper / not paper with Otsu's threshold, and close small gaps
//   3. take the biggest paper blob that isn't the whole frame
//   4. its corners: the extreme points along the blob's own diagonals (works when the
//      bill is tilted or photographed at an angle)
// Returns null when nothing looks like a bill; the screen then asks staff to drag.

export type Pt = { x: number; y: number }
export type Detected = { corners: Pt[]; confidence: number }

const WORK_SIDE = 360
const SAT_WEIGHT = 2.5 // how much colour counts against "paper" (skin, food, menus)
const EDGE_WALL = 28
const SHRINK = 0.035
const STEP = 22        // brightness step between two bright surfaces that counts as a wall   // how far to shrink (share of the short side) to break necks   // gradient strength that separates the bill from what's next to it

function otsu(hist: number[], total: number): number {
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]
  let sumB = 0, wB = 0, best = 0, at = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += t * hist[t]
    const mB = sumB / wB, mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) { best = between; at = t }
  }
  return at
}

// One pass of a 3x3 max (grow) or min (shrink) on a 0/1 mask.
function morph(m: Uint8Array, w: number, h: number, grow: boolean): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(m.length)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1
      for (let dy = -1; dy <= 1 && v === (grow ? 0 : 1); dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= h) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= w) continue
          if (m[yy * w + xx] === (grow ? 1 : 0)) { v = grow ? 1 : 0; break }
        }
      }
      out[y * w + x] = v
    }
  }
  return out
}

function hull(points: Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  if (p.length < 3) return p
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Pt[] = [], upper: Pt[] = []
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q) }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q) }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

const area = (q: Pt[]) => Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % q.length]; return s + p.x * n.y - n.x * p.y }, 0)) / 2

// Top-left, top-right, bottom-right, bottom-left.
export function orderCorners(pts: Pt[]): Pt[] {
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / 4, y: pts.reduce((s, p) => s + p.y, 0) / 4 }
  const byAngle = [...pts].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x))
  // Start from the one nearest the top-left.
  let start = 0
  byAngle.forEach((p, i) => { if (p.x + p.y < byAngle[start].x + byAngle[start].y) start = i })
  return [0, 1, 2, 3].map(i => byAngle[(start + i) % 4])
}

// The 4 corners of a blob: rotate into the blob's tightest bounding-box frame, then take
// the extreme points along its two diagonals.
function corners(h: Pt[]): Pt[] {
  let bestAngle = 0, bestArea = Infinity
  for (let i = 0; i < h.length; i++) {
    const a = h[i], b = h[(i + 1) % h.length]
    const ang = Math.atan2(b.y - a.y, b.x - a.x)
    const cos = Math.cos(-ang), sin = Math.sin(-ang)
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    for (const p of h) { const u = p.x * cos - p.y * sin, v = p.x * sin + p.y * cos; minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v) }
    const ar = (maxU - minU) * (maxV - minV)
    if (ar < bestArea) { bestArea = ar; bestAngle = ang }
  }
  const cos = Math.cos(-bestAngle), sin = Math.sin(-bestAngle)
  const uv = h.map(p => ({ p, u: p.x * cos - p.y * sin, v: p.x * sin + p.y * cos }))
  const pick = (f: (q: { u: number; v: number }) => number) => uv.reduce((best, q) => (f(q) > f(best) ? q : best)).p
  return orderCorners([pick(q => -q.u - q.v), pick(q => q.u - q.v), pick(q => q.u + q.v), pick(q => -q.u + q.v)])
}

// The outline reduced to its 4 real corners: drop the point that matters least (the one
// making the smallest triangle with its neighbours) until 4 are left. Follows the bill's
// own edges, so a bill shot at an angle gets a true 4-sided shape.
// The bill's 4 straight sides: the 4 longest edges of the simplified outline, extended
// until they meet. Recovers a corner hidden under a thumb or cut off by a fold.
function edgeQuad(h: Pt[], w: number, ht: number): Pt[] | null {
  const n = h.length
  if (n < 4) return null
  const segs = h.map((p, i) => ({ i, a: p, b: h[(i + 1) % n], len: Math.hypot(h[(i + 1) % n].x - p.x, h[(i + 1) % n].y - p.y) }))
  // merge runs of nearly parallel edges into one side
  const sides: { a: Pt; b: Pt; len: number; i: number }[] = []
  for (const sg of segs) {
    const last = sides[sides.length - 1]
    if (last) {
      const a1 = Math.atan2(last.b.y - last.a.y, last.b.x - last.a.x), a2 = Math.atan2(sg.b.y - sg.a.y, sg.b.x - sg.a.x)
      let d = Math.abs(a1 - a2); if (d > Math.PI) d = 2 * Math.PI - d
      if (d < 0.2) { last.b = sg.b; last.len = Math.hypot(last.b.x - last.a.x, last.b.y - last.a.y); continue }
    }
    sides.push({ a: sg.a, b: sg.b, len: sg.len, i: sg.i })
  }
  if (sides.length >= 2) {
    const first = sides[0], last = sides[sides.length - 1]
    const a1 = Math.atan2(last.b.y - last.a.y, last.b.x - last.a.x), a2 = Math.atan2(first.b.y - first.a.y, first.b.x - first.a.x)
    let d = Math.abs(a1 - a2); if (d > Math.PI) d = 2 * Math.PI - d
    if (d < 0.2 && sides.length > 4) { first.a = last.a; first.len = Math.hypot(first.b.x - first.a.x, first.b.y - first.a.y); sides.pop() }
  }
  if (sides.length < 4) return null
  const top4 = [...sides].sort((x, y) => y.len - x.len).slice(0, 4).sort((x, y) => x.i - y.i)
  const meet = (s1: { a: Pt; b: Pt }, s2: { a: Pt; b: Pt }): Pt | null => {
    const d1x = s1.b.x - s1.a.x, d1y = s1.b.y - s1.a.y, d2x = s2.b.x - s2.a.x, d2y = s2.b.y - s2.a.y
    const den = d1x * d2y - d1y * d2x
    if (Math.abs(den) < 1e-6) return null
    const u = ((s2.a.x - s1.a.x) * d2y - (s2.a.y - s1.a.y) * d2x) / den
    return { x: s1.a.x + u * d1x, y: s1.a.y + u * d1y }
  }
  const pts: Pt[] = []
  for (let i = 0; i < 4; i++) {
    const p = meet(top4[i], top4[(i + 1) % 4])
    if (!p || p.x < -w * 0.1 || p.y < -ht * 0.1 || p.x > w * 1.1 || p.y > ht * 1.1) return null
    pts.push({ x: Math.max(0, Math.min(w, p.x)), y: Math.max(0, Math.min(ht, p.y)) })
  }
  // The 4 sides must carry most of the outline, or it isn't a 4-sided thing.
  const perim = sides.reduce((s, x) => s + x.len, 0)
  if (top4.reduce((s, x) => s + x.len, 0) < perim * 0.6) return null
  return orderCorners(pts)
}

// Each outline point goes to the nearest side of the rough quad; a RANSAC line is fitted
// per side (the straight paper edge wins over a finger bump); neighbouring lines meet
// at the corners. Null when a side has too few straight points.
function sideLines(rim: Pt[], q: Pt[], w: number, h: number): Pt[] | null {
  const segDist = (p: Pt, a: Pt, b: Pt) => {
    const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1
    const u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L))
    return Math.hypot(p.x - (a.x + u * dx), p.y - (a.y + u * dy))
  }
  const groups: Pt[][] = [[], [], [], []]
  for (const p of rim) {
    let best = 0, bd = Infinity
    for (let i = 0; i < 4; i++) { const d = segDist(p, q[i], q[(i + 1) % 4]); if (d < bd) { bd = d; best = i } }
    if (bd < Math.min(w, h) * 0.08) groups[best].push(p)
  }
  let seed = 12345
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n }
  const lines: { a: Pt; b: Pt }[] = []
  for (let i = 0; i < 4; i++) {
    const g = groups[i]
    const sideLen = Math.hypot(q[(i + 1) % 4].x - q[i].x, q[(i + 1) % 4].y - q[i].y)
    if (g.length < 8) return null
    let bestA = g[0], bestB = g[g.length - 1], bestN = -1
    for (let it = 0; it < 150; it++) {
      const a = g[rnd(g.length)], b = g[rnd(g.length)]
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < sideLen * 0.25) continue
      let n = 0
      for (const p of g) if (Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / len < 1.5) n++
      if (n > bestN) { bestN = n; bestA = a; bestB = b }
    }
    if (bestN < Math.max(6, sideLen * 0.3)) return null
    lines.push({ a: bestA, b: bestB })
  }
  const pts: Pt[] = []
  for (let i = 0; i < 4; i++) {
    const s1 = lines[(i + 3) % 4], s2 = lines[i]
    const d1x = s1.b.x - s1.a.x, d1y = s1.b.y - s1.a.y, d2x = s2.b.x - s2.a.x, d2y = s2.b.y - s2.a.y
    const den = d1x * d2y - d1y * d2x
    if (Math.abs(den) < 1e-6) return null
    const u = ((s2.a.x - s1.a.x) * d2y - (s2.a.y - s1.a.y) * d2x) / den
    const p = { x: s1.a.x + u * d1x, y: s1.a.y + u * d1y }
    // A corner may sit a little outside the photo (bill cut off), not far away.
    if (p.x < -w * 0.05 || p.y < -h * 0.05 || p.x > w * 1.05 || p.y > h * 1.05) return null
    // and shouldn't move far from the rough corner
    if (Math.hypot(p.x - q[i].x, p.y - q[i].y) > Math.min(w, h) * 0.25) return null
    pts.push({ x: Math.max(0, Math.min(w, p.x)), y: Math.max(0, Math.min(h, p.y)) })
  }
  return orderCorners(pts)
}

// Move each side outward (keeping its angle) until nearly all the paper is inside: a
// curled or bulging bill gets a bit of extra border rather than its text cut off.
function enclose(q: Pt[], rim: Pt[], w: number, h: number): Pt[] {
  const c = { x: q.reduce((s, p) => s + p.x, 0) / 4, y: q.reduce((s, p) => s + p.y, 0) / 4 }
  const lines = q.map((a, i) => {
    const b = q[(i + 1) % 4]
    let nx = b.y - a.y, ny = -(b.x - a.x)
    const L = Math.hypot(nx, ny) || 1
    nx /= L; ny /= L
    if ((c.x - a.x) * nx + (c.y - a.y) * ny > 0) { nx = -nx; ny = -ny } // normal points outward
    const out = rim.map(p => (p.x - a.x) * nx + (p.y - a.y) * ny).filter(d => d > 0).sort((x, y) => x - y)
    const push = out.length > rim.length * 0.02 ? out[Math.floor(out.length - rim.length * 0.02)] ?? 0 : 0
    return { a: { x: a.x + nx * push, y: a.y + ny * push }, b: { x: b.x + nx * push, y: b.y + ny * push } }
  })
  const pts: Pt[] = []
  for (let i = 0; i < 4; i++) {
    const s1 = lines[(i + 3) % 4], s2 = lines[i]
    const d1x = s1.b.x - s1.a.x, d1y = s1.b.y - s1.a.y, d2x = s2.b.x - s2.a.x, d2y = s2.b.y - s2.a.y
    const den = d1x * d2y - d1y * d2x
    if (Math.abs(den) < 1e-6) return q
    const u = ((s2.a.x - s1.a.x) * d2y - (s2.a.y - s1.a.y) * d2x) / den
    pts.push({ x: Math.max(0, Math.min(w, s1.a.x + u * d1x)), y: Math.max(0, Math.min(h, s1.a.y + u * d1y)) })
  }
  return pts
}

function insideQuad(q: Pt[], x: number, y: number): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4]
    const c = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)
    if (c !== 0) { const sg = c > 0 ? 1 : -1; if (sign && sg !== sign) return false; sign = sg }
  }
  return true
}

function reduceQuad(h: Pt[]): Pt[] {
  let poly = [...h]
  const tri = (a: Pt, b: Pt, c: Pt) => Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2
  while (poly.length > 4) {
    let drop = 0, least = Infinity
    for (let i = 0; i < poly.length; i++) {
      const v = tri(poly[(i - 1 + poly.length) % poly.length], poly[i], poly[(i + 1) % poly.length])
      if (v < least) { least = v; drop = i }
    }
    poly.splice(drop, 1)
  }
  return poly.length === 4 ? orderCorners(poly) : corners(h)
}

// rgba: the photo's pixels (any size); returns corners in the same pixel space.
export function detectBill(rgba: Uint8ClampedArray | Uint8Array, W: number, H: number): Detected | null {
  const s = Math.min(1, WORK_SIDE / Math.max(W, H))
  const w = Math.max(8, Math.round(W * s)), h = Math.max(8, Math.round(H * s))
  // 1. paper score on a small copy (nearest sample is enough at this size)
  const score = new Uint8Array(w * h)
  const lum = new Uint8Array(w * h)
  const hist = new Array(256).fill(0)
  for (let y = 0; y < h; y++) {
    const sy = Math.min(H - 1, Math.floor((y + 0.5) / s))
    for (let x = 0; x < w; x++) {
      const sx = Math.min(W - 1, Math.floor((x + 0.5) / s))
      const i = (sy * W + sx) * 4
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b)
      const v = Math.max(0, Math.min(255, Math.round((r + g + b) / 3 - SAT_WEIGHT * (mx - mn))))
      score[y * w + x] = v
      lum[y * w + x] = (r * 299 + g * 587 + b * 114) / 1000
      hist[v]++
    }
  }
  // 2. paper / not paper; paper must be genuinely bright
  const t = Math.max(110, otsu(hist, w * h))
  // Strong edges are walls: the bill's outline separates it from a white plate, menu or
  // laptop it touches. Printed text is dark, so it's not paper anyway.
  const grad = new Uint8Array(w * h)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    const gx = lum[i - w + 1] + 2 * lum[i + 1] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - 1] - lum[i + w - 1]
    const gy = lum[i + w - 1] + 2 * lum[i + w] + lum[i + w + 1] - lum[i - w - 1] - 2 * lum[i - w] - lum[i - w + 1]
    grad[i] = Math.min(255, Math.hypot(gx, gy) / 4)
  }
  // Paper, with printed text filled in.
  let paper = new Uint8Array(w * h)
  for (let p = 0; p < paper.length; p++) paper[p] = score[p] > t ? 1 : 0
  paper = morph(morph(paper, w, h, true), w, h, false)
  // Walls only on the paper's rim (strong edge with non-paper close by), so the outline
  // cuts the bill off from a white plate or menu without splitting it at printed lines.
  const inner = morph(morph(paper, w, h, false), w, h, false)
  const cut = new Uint8Array(w * h)
  for (let p = 0; p < cut.length; p++) cut[p] = paper[p] && !(grad[p] > EDGE_WALL && !inner[p]) ? 1 : 0
  // Shrink so anything attached by a neck (a plate, a thumb) breaks off; blobs are found
  // on the shrunk mask, and the chosen one grows back inside the paper.
  const full = cut
  let mask: Uint8Array = cut
  const shrink = Math.max(2, Math.round(Math.min(w, h) * SHRINK))
  for (let k = 0; k < shrink; k++) mask = morph(mask, w, h, false)

  // 3. connected blobs
  const label = new Int32Array(w * h).fill(-1)
  const queue = new Int32Array(w * h)
  let best: { id: number; size: number; edges: number; rank: number } | null = null
  const cx = w / 2, cy = h / 2, diag = Math.hypot(cx, cy)
  let id = 0
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || label[start] >= 0) continue
    let head = 0, tail = 0
    queue[tail++] = start
    label[start] = id
    let size = 0, top = false, bottom = false, left = false, right = false, sx = 0, sy = 0
    while (head < tail) {
      const p = queue[head++]
      size++
      const x = p % w, y = (p - x) / w
      sx += x; sy += y
      if (y === 0) top = true
      if (y === h - 1) bottom = true
      if (x === 0) left = true
      if (x === w - 1) right = true
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const xx = x + dx, yy = y + dy
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
        const q = yy * w + xx
        if (mask[q] && label[q] < 0) { label[q] = id; queue[tail++] = q }
      }
    }
    const myId = id++
    const edges = +top + +bottom + +left + +right
    if (size < w * h * 0.015 || size > w * h * 0.92 || edges >= 4) continue
    // Bills are usually near the middle: a big blob in the centre beats a bigger one at the side.
    const off = Math.hypot(sx / size - cx, sy / size - cy) / diag
    const rank = size * (1 - 0.6 * off)
    if (!best || rank > best.rank) best = { id: myId, size, edges, rank }
  }
  if (!best) return null
  const total = w * h
  // Grow the bill into slightly greyer paper (its shaded or curled side), but never
  // across a strong edge and never more than doubling it.
  const weakT = Math.max(90, t - 45)
  const weak = new Uint8Array(w * h)
  for (let p = 0; p < weak.length; p++) weak[p] = score[p] > weakT ? 1 : 0
  const inBill = new Uint8Array(w * h)
  let head = 0, tail = 0
  for (let p = 0; p < label.length; p++) if (label[p] === best.id) { inBill[p] = 1; queue[tail++] = p }
  // grow back what the shrink took, staying on paper
  for (let k = 0; k < shrink; k++) {
    const grown = morph(inBill, w, h, true)
    for (let p = 0; p < grown.length; p++) if (grown[p] && !inBill[p] && full[p]) { inBill[p] = 1; queue[tail++] = p }
  }
  let size = tail
  const cap = size * 1.5
  while (head < tail && size < cap) {
    const p = queue[head++]
    const x = p % w, y = (p - x) / w
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const xx = x + dx, yy = y + dy
      if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
      const q = yy * w + xx
      if (inBill[q] || !weak[q] || grad[q] > EDGE_WALL) continue
      inBill[q] = 1; queue[tail++] = q; size++
    }
  }
  // A bill against a light-grey laptop or cream menu: two brightness levels in one blob.
  // Keep the brighter (the paper) when the split is clear, then its biggest piece.
  {
    const lh = new Array(256).fill(0)
    let n = 0
    for (let p = 0; p < inBill.length; p++) if (inBill[p]) { lh[lum[p]]++; n++ }
    const lt = otsu(lh, n)
    let lo = 0, loS = 0, hi = 0, hiS = 0
    for (let v = 0; v < 256; v++) { if (v <= lt) { lo += lh[v]; loS += v * lh[v] } else { hi += lh[v]; hiS += v * lh[v] } }
    if (lo > n * 0.2 && hi > n * 0.2 && hiS / hi - loS / lo > 28) {
      for (let p = 0; p < inBill.length; p++) if (inBill[p] && lum[p] <= lt) inBill[p] = 0
      // keep the biggest connected piece
      const seen = new Int32Array(w * h).fill(-1)
      let bestId = -1, bestN = 0, cid = 0
      for (let st = 0; st < inBill.length; st++) {
        if (!inBill[st] || seen[st] >= 0) continue
        let hd = 0, tl = 0
        queue[tl++] = st; seen[st] = cid
        while (hd < tl) {
          const p = queue[hd++], x = p % w, y = (p - x) / w
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const xx = x + dx, yy = y + dy
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
            const q = yy * w + xx
            if (inBill[q] && seen[q] < 0) { seen[q] = cid; queue[tl++] = q }
          }
        }
        if (tl > bestN) { bestN = tl; bestId = cid }
        cid++
      }
      for (let p = 0; p < inBill.length; p++) inBill[p] = seen[p] === bestId ? 1 : 0
    }
  }
  // Fill the printed text and the 1-pixel walls inside the bill.
  const solid = morph(morph(morph(morph(inBill, w, h, true), w, h, true), w, h, false), w, h, false)
  size = solid.reduce((a, v) => a + v, 0)
  if (size > total * 0.92) return null
  const rim: Pt[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x
    if (solid[p] && (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !solid[p - 1] || !solid[p + 1] || !solid[p - w] || !solid[p + w])) rim.push({ x, y })
  }
  const hp = hull(rim)
  if (hp.length < 4) return null
  // Three ways to put 4 corners on the outline; keep the one that matches the paper best.
  const blob: number[] = []
  for (let p = 0; p < solid.length; p++) if (solid[p]) blob.push(p)
  const step = Math.max(1, Math.floor(blob.length / 6000))
  const match = (q: Pt[]) => {
    const qa = area(q)
    if (!qa) return 0
    let inside = 0, n = 0
    for (let i = 0; i < blob.length; i += step) { n++; const p = blob[i]; if (insideQuad(q, p % w + 0.5, Math.floor(p / w) + 0.5)) inside++ }
    const cover = inside / n, fillq = Math.min(1, (inside * step) / qa)
    return cover + fillq ? (2 * cover * fillq) / (cover + fillq) : 0
  }
  const options = [edgeQuad(hp, w, h), reduceQuad(hp), corners(hp)].filter(Boolean) as Pt[][]
  const rough = options.map(q => ({ q, m: match(q) })).sort((a, b) => b.m - a.m)[0].q
  // Straighten: a line through each side's longest straight run of outline points, so a
  // thumb or fold on one side doesn't drag the corner in.
  const quad = enclose(sideLines(rim, rough, w, h) ?? rough, rim, w, h)
  const quadArea = area(quad)
  const fill = quadArea ? size / quadArea : 0
  if (fill < 0.55 || quadArea < total * 0.04) return null
  // 4. back to the photo's own pixels
  const out = quad.map(p => ({ x: Math.max(0, Math.min(W, (p.x + 0.5) / s)), y: Math.max(0, Math.min(H, (p.y + 0.5) / s)) }))
  const confidence = Math.min(1, fill) * (best.edges >= 3 ? 0.6 : 1)
  return { corners: out, confidence }
}
