import * as ort from 'onnxruntime-web/wasm'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import { readLines, type Models, type Pixels, type Tensor } from './engine'
import detectUrl from './pump-det.onnx?url'
import recognizeUrl from './pump-rec.onnx?url'

/**
 * Le lecteur tourne dans un worker : l'écran reste fluide, et la mémoire est
 * rendue dès que la photo est lue. Téléchargé une fois, il sert hors ligne.
 */
export interface ReadRequest {
  image: Pixels
  sizes: number[]
}
export type ReadMessage =
  /** premier usage : le lecteur se télécharge */
  | { type: 'download' }
  /** une lecture terminée, à une taille d'image donnée */
  | { type: 'lines'; lines: string[] }
  | { type: 'done' }
  | { type: 'error' }

const CACHE = 'carbuvolt-lecteur'
const FILES = [wasmUrl, detectUrl, recognizeUrl]
const send = (message: ReadMessage) => self.postMessage(message)

/** Fichiers du lecteur : gardés sur le téléphone, ceux d'une ancienne version retirés */
async function loadFiles(): Promise<ArrayBuffer[]> {
  // Cache refusé (navigation privée) : on télécharge sans garder
  const cache = await caches.open(CACHE).catch(() => null)
  const kept = await Promise.all(FILES.map((url) => cache?.match(url)))
  if (kept.some((response) => !response)) send({ type: 'download' })
  const buffers = await Promise.all(
    FILES.map(async (url, i) => {
      const hit = kept[i]
      if (hit) return hit.arrayBuffer()
      const response = await fetch(url)
      if (!response.ok) throw new Error(`lecteur introuvable (${response.status})`)
      await cache?.put(url, response.clone()).catch(() => {}) // stockage plein
      return response.arrayBuffer()
    }),
  )
  const current = new Set(FILES.map((url) => new URL(url, self.location.href).href))
  for (const request of (await cache?.keys()) ?? [])
    if (!current.has(request.url)) await cache?.delete(request)
  return buffers
}

async function loadModel(file: ArrayBuffer): Promise<(input: Tensor) => Promise<Tensor>> {
  const session = await ort.InferenceSession.create(new Uint8Array(file), { executionProviders: ['wasm'] })
  return async ({ data, dims }) => {
    const input = new ort.Tensor('float32', data, dims)
    const output = (await session.run({ [session.inputNames[0]]: input }))[session.outputNames[0]]
    return { data: output.data as Float32Array, dims: output.dims }
  }
}

self.onmessage = async ({ data: { image, sizes } }: MessageEvent<ReadRequest>) => {
  try {
    const [wasm, detect, recognize] = await loadFiles()
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmBinary = wasm
    const models: Models = { detect: await loadModel(detect), recognize: await loadModel(recognize) }
    for (const size of sizes)
      send({ type: 'lines', lines: (await readLines(image, size, models)).map((l) => l.text) })
    send({ type: 'done' })
  } catch {
    send({ type: 'error' })
  }
}
