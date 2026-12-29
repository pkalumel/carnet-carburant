import { textBoxes, type TextBox } from './boxes'

/**
 * Lecture du texte d'une image, sans navigateur ni réseau : reçoit les pixels
 * et les deux modèles (détecter les lignes, puis les lire). Le même code
 * tourne dans l'app et dans les essais sur de vraies photos.
 */

export interface Pixels {
  /** RVBA, comme ImageData */
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface Tensor {
  data: Float32Array
  dims: readonly number[]
}

export interface Models {
  detect: (input: Tensor) => Promise<Tensor>
  recognize: (input: Tensor) => Promise<Tensor>
}

export interface TextLine {
  text: string
  /** confiance moyenne du lecteur, de 0 à 1 */
  score: number
  box: TextBox
}

/** Caractères du lecteur, dans l'ordre de ses sorties (0 = « rien »).
 *  Le modèle d'origine en connaît 18 710 : il a été réduit à ceux-ci. */
const CHARS = '\0#$%&()*+,-./:0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz£ÈÉàçèéô€ '
const LINE_HEIGHT = 48
const MIN_LINE_WIDTH = 320
const MAX_LINE_WIDTH = 1200
const MIN_SCORE = 0.5

/** Trois plans BVR, de -1 à 1, comme à l'entraînement des modèles */
interface Planes {
  data: Float32Array
  width: number
  height: number
}

/** Redimensionne en moyennant les pixels couverts (ou en interpolant pour agrandir) */
function resize({ data, width: w, height: h }: Pixels, width: number, height: number): Planes {
  const out = new Float32Array(3 * width * height)
  const size = width * height
  const sx = w / width
  const sy = h / height
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, Math.min(h - 1, sy > 1 ? y * sy : (y + 0.5) * sy - 0.5))
    const y1 = sy > 1 ? Math.min(h, (y + 1) * sy) : Math.min(h, y0 + 1)
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, Math.min(w - 1, sx > 1 ? x * sx : (x + 0.5) * sx - 0.5))
      const x1 = sx > 1 ? Math.min(w, (x + 1) * sx) : Math.min(w, x0 + 1)
      let r = 0
      let g = 0
      let b = 0
      let weight = 0
      for (let yy = Math.floor(y0); yy < y1; yy++) {
        const wy = Math.min(yy + 1, y1) - Math.max(yy, y0)
        for (let xx = Math.floor(x0); xx < x1; xx++) {
          const k = wy * (Math.min(xx + 1, x1) - Math.max(xx, x0))
          const i = (yy * w + xx) * 4
          r += data[i] * k
          g += data[i + 1] * k
          b += data[i + 2] * k
          weight += k
        }
      }
      const o = y * width + x
      out[o] = b / weight / 127.5 - 1
      out[size + o] = g / weight / 127.5 - 1
      out[2 * size + o] = r / weight / 127.5 - 1
    }
  }
  return { data: out, width, height }
}

/** Redresse une case en une bande de 48 pixels de haut */
function cropLine(img: Planes, box: TextBox): Tensor {
  const width = Math.max(1, Math.min(MAX_LINE_WIDTH, Math.ceil((LINE_HEIGHT * box.width) / box.height)))
  const padded = Math.max(MIN_LINE_WIDTH, width)
  const out = new Float32Array(3 * LINE_HEIGHT * padded)
  const cos = Math.cos(box.angle)
  const sin = Math.sin(box.angle)
  const size = img.width * img.height
  for (let y = 0; y < LINE_HEIGHT; y++) {
    const v = ((y + 0.5) / LINE_HEIGHT - 0.5) * box.height
    for (let x = 0; x < width; x++) {
      const u = ((x + 0.5) / width - 0.5) * box.width
      const px = Math.max(0, Math.min(img.width - 1, box.cx + u * cos - v * sin))
      const py = Math.max(0, Math.min(img.height - 1, box.cy + u * sin + v * cos))
      const x0 = Math.floor(px)
      const y0 = Math.floor(py)
      const x1 = Math.min(img.width - 1, x0 + 1)
      const y1 = Math.min(img.height - 1, y0 + 1)
      const fx = px - x0
      const fy = py - y0
      for (let c = 0; c < 3; c++) {
        const p = c * size
        const top = img.data[p + y0 * img.width + x0] * (1 - fx) + img.data[p + y0 * img.width + x1] * fx
        const bottom = img.data[p + y1 * img.width + x0] * (1 - fx) + img.data[p + y1 * img.width + x1] * fx
        out[(c * LINE_HEIGHT + y) * padded + x] = top * (1 - fy) + bottom * fy
      }
    }
  }
  return { data: out, dims: [1, 3, LINE_HEIGHT, padded] }
}

/** Décodage CTC : le caractère le plus probable à chaque pas, sans répétition */
function decode({ data, dims }: Tensor): { text: string; score: number } {
  const [, steps, classes] = dims
  let text = ''
  let sum = 0
  let previous = 0
  for (let t = 0; t < steps; t++) {
    let best = 0
    for (let c = 1; c < classes; c++) if (data[t * classes + c] > data[t * classes + best]) best = c
    if (best !== 0 && best !== previous) {
      text += CHARS[best]
      sum += data[t * classes + best]
    }
    previous = best
  }
  return { text: text.trim(), score: text ? sum / text.length : 0 }
}

/** Lit toutes les lignes de texte, l'image ramenée à `maxSide` pixels de grand côté */
export async function readLines(image: Pixels, maxSide: number, models: Models): Promise<TextLine[]> {
  const scale = maxSide / Math.max(image.width, image.height)
  const multiple = (v: number) => Math.max(32, Math.round((v * scale) / 32) * 32)
  const img = resize(image, multiple(image.width), multiple(image.height))
  const map = await models.detect({ data: img.data, dims: [1, 3, img.height, img.width] })
  const lines: TextLine[] = []
  for (const box of textBoxes(map.data, img.width, img.height)) {
    const { text, score } = decode(await models.recognize(cropLine(img, box)))
    if (text && score >= MIN_SCORE) lines.push({ text, score, box })
  }
  return lines
}
