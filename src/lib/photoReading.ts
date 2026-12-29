import { fmtEur, fmtKwh, fmtLiters } from './format'
import { interpret, type PhotoFigures } from './ocr/interpret'
import type { Pixels } from './ocr/engine'
import type { ReadMessage, ReadRequest } from './ocr/worker'
import type { Energy } from './types'

/**
 * Lecture automatique d'une photo de pompe, de borne ou de ticket, sur le
 * téléphone : la photo n'est envoyée nulle part. Les chiffres lus ne font que
 * remplir les champs vides ; le conducteur les vérifie avant d'enregistrer.
 */
export type ReadOutcome = PhotoFigures | 'failed'

export interface ReadNote {
  kind: 'info' | 'warn'
  text: string
}

export interface PhotoFill {
  volume: string | null
  total: string | null
  note: ReadNote
}

const comma = (v: string | undefined) => v?.replace('.', ',') ?? null

/** Champs à remplir et message affiché, pour une lecture terminée */
export function fillFrom(outcome: ReadOutcome, energy: Energy): PhotoFill {
  const info = (text: string): ReadNote => ({ kind: 'info', text })
  if (outcome === 'failed')
    return { volume: null, total: null, note: info('Lecture de la photo impossible. Recopie les chiffres.') }
  const { volume, total, confirmed, foreign } = outcome
  const read = [
    volume != null && (energy === 'electric' ? fmtKwh(volume) : fmtLiters(volume)),
    total != null && fmtEur(total),
  ].filter(Boolean)
  if (read.length === 0)
    return { volume: null, total: null, note: info('Chiffres non reconnus sur la photo. Recopie-les.') }
  const seen = `Lu sur la photo : ${read.join(' et ')}.`
  const fill = { volume: comma(volume?.toString()), total: comma(total?.toFixed(2)) }
  if (foreign)
    return { ...fill, note: { kind: 'warn', text: `${seen} Le prix n’est pas en euros, indique-le toi-même.` } }
  if (total == null) return { ...fill, note: info(`${seen} Complète le prix.`) }
  return confirmed
    ? { ...fill, note: info(`${seen} Vérifie avant d’enregistrer.`) }
    : { ...fill, note: { kind: 'warn', text: `${seen} Compare bien avec la photo, un chiffre peut être mal lu.` } }
}

// ------------------------------------------------------------
// Réglage de l'appareil : le lecteur pèse 15 Mo, chacun peut le refuser
// ------------------------------------------------------------

const PREF_KEY = 'carnet:readPhotos'
export const photoReadingOn = () => localStorage.getItem(PREF_KEY) !== '0'
export function setPhotoReading(on: boolean) {
  if (on) localStorage.removeItem(PREF_KEY)
  else localStorage.setItem(PREF_KEY, '0')
}

// ------------------------------------------------------------
// Lecture : une seule fois par photo tant que l'app reste ouverte
// ------------------------------------------------------------

/** Grand côté des images lues, en pixels : la meilleure taille d'abord, les
 *  autres pour confirmer ou rattraper une lecture douteuse */
const SIZES = [640, 960, 480]
const TIMEOUT_MS = 180_000

async function pixelsOf(photo: Blob): Promise<Pixels> {
  const bitmap = await createImageBitmap(photo)
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas indisponible')
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { data, width, height }
}

/** Textes lus aux différentes tailles ; s'arrête dès que `enough` le dit */
async function readTexts(
  photo: Blob,
  enough: (readings: string[][]) => boolean,
  onDownload: () => void,
): Promise<string[][]> {
  const image = await pixelsOf(photo)
  const worker = new Worker(new URL('./ocr/worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise((resolve, reject) => {
      const readings: string[][] = []
      timer = setTimeout(() => reject(new Error('lecture trop longue')), TIMEOUT_MS)
      worker.onerror = () => reject(new Error('lecteur indisponible'))
      worker.onmessage = ({ data }: MessageEvent<ReadMessage>) => {
        if (data.type === 'download') onDownload()
        else if (data.type === 'error') reject(new Error('lecture impossible'))
        else {
          if (data.type === 'lines') readings.push(data.lines)
          if (data.type === 'done' || enough(readings)) resolve(readings)
        }
      }
      const request: ReadRequest = { image, sizes: SIZES }
      worker.postMessage(request, [image.data.buffer])
    })
  } finally {
    clearTimeout(timer)
    worker.terminate()
  }
}

const done = new Map<string, Promise<ReadOutcome>>()

export interface ReadContext {
  /** identifie la photo : une photo déjà lue ne l'est pas deux fois */
  key: string
  load: () => Promise<Blob | null>
  energy: Energy
  /** dernier prix unitaire payé avec ce véhicule, s'il est connu */
  usualUnit: number | null
  onDownload: () => void
}

export function readPhotoOnce({ key, load, energy, usualUnit, onDownload }: ReadContext): Promise<ReadOutcome> {
  const id = `${key}|${energy}`
  const known = done.get(id)
  if (known) return known
  const reading = (async (): Promise<ReadOutcome> => {
    try {
      const photo = await load()
      if (!photo) return 'failed'
      const figures = (readings: string[][]) => interpret(readings, energy, usualUnit)
      return figures(await readTexts(photo, (r) => figures(r).confirmed, onDownload))
    } catch {
      return 'failed'
    }
  })()
  done.set(id, reading)
  // Une panne n'est pas retenue : la prochaine ouverture réessaie
  void reading.then((o) => {
    if (o === 'failed') done.delete(id)
  })
  return reading
}
