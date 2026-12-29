/**
 * Des cases de texte à partir de la carte de probabilité du détecteur
 * (méthode « DB » de PaddleOCR, réécrite sans OpenCV). Logique pure.
 */

/** Rectangle incliné : centre, demi-axe le long du texte, dimensions */
export interface TextBox {
  cx: number
  cy: number
  width: number
  height: number
  /** inclinaison du texte en radians, entre -45° et 45° */
  angle: number
}

type Point = [number, number]

const PIXEL_MIN = 0.3
const BOX_MIN = 0.5
/** le détecteur entoure le cœur du texte : on élargit la case d'autant */
const UNCLIP = 1.6
const MAX_BOXES = 60

/** Enveloppe convexe (chaîne monotone d'Andrew) */
function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (sorted.length < 3) return sorted
  const turn = (o: Point, a: Point, b: Point) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const half = (list: Point[]) => {
    const out: Point[] = []
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

/** Plus petit rectangle qui contient les points, orienté comme un texte horizontal */
function minAreaRect(points: Point[]): TextBox {
  const hull = convexHull(points)
  let best: TextBox | null = null
  for (let i = 0; i < hull.length; i++) {
    const [x1, y1] = hull[i]
    const [x2, y2] = hull[(i + 1) % hull.length]
    // ramène l'angle entre -45° et 45° : une ligne de chiffres reste horizontale
    let angle = Math.atan2(y2 - y1, x2 - x1)
    angle -= Math.round(angle / (Math.PI / 2)) * (Math.PI / 2)
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    let minU = Infinity
    let maxU = -Infinity
    let minV = Infinity
    let maxV = -Infinity
    for (const [x, y] of hull) {
      const u = x * cos + y * sin
      const v = -x * sin + y * cos
      minU = Math.min(minU, u)
      maxU = Math.max(maxU, u)
      minV = Math.min(minV, v)
      maxV = Math.max(maxV, v)
    }
    const width = maxU - minU
    const height = maxV - minV
    if (!best || width * height < best.width * best.height) {
      const u = (minU + maxU) / 2
      const v = (minV + maxV) / 2
      best = { cx: u * cos - v * sin, cy: u * sin + v * cos, width, height, angle }
    }
  }
  return best ?? { cx: points[0][0], cy: points[0][1], width: 0, height: 0, angle: 0 }
}

/** Probabilité moyenne à l'intérieur du rectangle */
function meanInside(map: Float32Array, w: number, h: number, box: TextBox): number {
  const cos = Math.cos(box.angle)
  const sin = Math.sin(box.angle)
  const reach = (box.width + box.height) / 2
  let sum = 0
  let count = 0
  for (let y = Math.max(0, Math.floor(box.cy - reach)); y <= Math.min(h - 1, box.cy + reach); y++) {
    for (let x = Math.max(0, Math.floor(box.cx - reach)); x <= Math.min(w - 1, box.cx + reach); x++) {
      const dx = x - box.cx
      const dy = y - box.cy
      if (Math.abs(dx * cos + dy * sin) > box.width / 2 || Math.abs(-dx * sin + dy * cos) > box.height / 2) continue
      sum += map[y * w + x]
      count++
    }
  }
  return count > 0 ? sum / count : 0
}

/** Cases de texte, de haut en bas, dans les coordonnées de la carte */
export function textBoxes(map: Float32Array, w: number, h: number): TextBox[] {
  const seen = new Uint8Array(w * h)
  const boxes: TextBox[] = []
  const stack: number[] = []
  for (let start = 0; start < map.length; start++) {
    if (seen[start] || map[start] <= PIXEL_MIN) continue
    // une tache connexe de la carte = une ligne de texte ; ses bords suffisent
    const edge: Point[] = []
    seen[start] = 1
    stack.push(start)
    while (stack.length > 0) {
      const i = stack.pop()!
      const x = i % w
      const y = (i - x) / w
      let inner = x > 0 && x < w - 1 && y > 0 && y < h - 1
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const n = ny * w + nx
          if (map[n] <= PIXEL_MIN) inner = false
          else if (!seen[n]) {
            seen[n] = 1
            stack.push(n)
          }
        }
      }
      if (!inner) edge.push([x, y])
    }
    const core = minAreaRect(edge)
    if (Math.min(core.width, core.height) < 3 || meanInside(map, w, h, core) < BOX_MIN) continue
    const grow = (core.width * core.height * UNCLIP) / (2 * (core.width + core.height))
    boxes.push({ ...core, width: core.width + 2 * grow, height: core.height + 2 * grow })
    if (boxes.length >= MAX_BOXES) break
  }
  return boxes.sort((a, b) => a.cy - b.cy)
}
