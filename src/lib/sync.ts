import { update } from 'idb-keyval'
import { storedSession, supabase } from './supabase'
import { listOutbox, patchOutbox, pendingToExpense, pendingToFillup, type PendingEntry } from './outbox'

/**
 * Envoi des saisies gardées sur le téléphone.
 *
 * Une saisie quitte la file seulement quand le serveur l'a confirmée. Une
 * panne (pas de réponse, serveur en erreur) la laisse en attente ; un refus
 * (valeur ou droits) la marque avec son motif, pour qu'elle soit corrigée ou
 * supprimée. Ni l'une ni l'autre ne retient les saisies suivantes.
 */

/** Copie locale des données du serveur, propre à chaque compte */
export type CacheName = 'vehicles' | 'fillups' | 'expenses' | 'purchases'
export const cacheKey = (name: CacheName) =>
  `cache:${name}:${storedSession()?.user.id}`
export const BUCKET = 'pump-photos'

const ROW_TIMEOUT = 30_000
const PHOTO_TIMEOUT = 120_000 // une photo de 500 ko passe à 5 ko/s
/** Attente à l'écran ; au-delà, l'envoi continue sans retenir l'utilisateur */
const WAIT_MS = 4_000

/** Échec d'une requête ; status 0 = aucune réponse du serveur */
export class ServerError extends Error {
  readonly status: number
  readonly code: string
  readonly photo: boolean
  constructor(message: string, status: number, code = '', photo = false) {
    super(message)
    this.status = status
    this.code = code
    this.photo = photo
  }
}

// ------------------------------------------------------------
// Requêtes
// ------------------------------------------------------------

/** Colonnes ajoutées par migrations : retirées une à une si la base n'est pas à jour */
const OPTIONAL_COLS = ['energy', 'battery_before_pct', 'battery_after_pct', 'liters_estimated', 'missed_before']
/** Colonne inconnue de l'API ou de la base — à ne pas confondre avec une valeur refusée */
const MISSING_COLUMN = ['PGRST204', '42703']

type Row = Record<string, unknown>
type Reply = { error: { message: string; code: string } | null; status: number }

async function writeRow(row: Row, write: (row: Row) => PromiseLike<Reply>): Promise<void> {
  const attempt = { ...row }
  // la base stocke les niveaux de batterie en entiers
  for (const c of ['battery_before_pct', 'battery_after_pct'])
    if (typeof attempt[c] === 'number') attempt[c] = Math.round(attempt[c])
  for (;;) {
    const { error, status } = await write(attempt)
    if (!error) return
    const missing =
      MISSING_COLUMN.includes(error.code) &&
      OPTIONAL_COLS.find((c) => c in attempt && error.message.includes(c))
    if (!missing) throw new ServerError(error.message, status, error.code)
    delete attempt[missing]
  }
}

/** Où s'écrit une saisie : pleins et recharges, ou autres dépenses */
export type EntryTable = 'fillups' | 'expenses'

const insertRow = (table: EntryTable, row: Row) =>
  writeRow(row, (r) =>
    supabase.from(table).insert(r).abortSignal(AbortSignal.timeout(ROW_TIMEOUT)),
  )

export const updateRow = (table: EntryTable, id: string, patch: Row) =>
  writeRow(patch, (r) =>
    supabase.from(table).update(r).eq('id', id).abortSignal(AbortSignal.timeout(ROW_TIMEOUT)),
  )

export async function deleteRow(
  table: EntryTable,
  id: string,
  photoPath: string | null,
): Promise<void> {
  const { error, status } = await supabase
    .from(table)
    .delete()
    .eq('id', id)
    .abortSignal(AbortSignal.timeout(ROW_TIMEOUT))
  if (error) throw new ServerError(error.message, status, error.code)
  if (photoPath) await supabase.storage.from(BUCKET).remove([photoPath])
}

export const photoPathOf = (table: EntryTable, id: string, photo: Blob) =>
  `${table === 'expenses' ? 'expense' : 'pump'}/${id}.${photo.type === 'image/webp' ? 'webp' : 'jpg'}`

export async function uploadPhoto(table: EntryTable, id: string, photo: Blob): Promise<string> {
  const path = photoPathOf(table, id, photo)
  const contentType = photo.type === 'image/webp' ? 'image/webp' : 'image/jpeg'
  let timer = 0
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new ServerError('Délai dépassé', 0, '', true)),
      PHOTO_TIMEOUT,
    ) as unknown as number
  })
  try {
    const { error } = await Promise.race([
      supabase.storage.from(BUCKET).upload(path, photo, { contentType, upsert: true }),
      timeout,
    ])
    if (error) {
      // le service de fichiers répond 400 et met le vrai statut dans statusCode
      const e = error as { message: string; status?: number; statusCode?: string }
      throw new ServerError(e.message, Number(e.statusCode) || e.status || 0, '', true)
    }
    return path
  } finally {
    clearTimeout(timer)
  }
}

// ------------------------------------------------------------
// Refus ou panne ?
// ------------------------------------------------------------

const REFUSED_STATUS = [400, 403, 409, 413, 415, 422]

/** Motif lisible d'un refus définitif ; null = panne, à réessayer tel quel */
export function refusalReason(err: unknown): string | null {
  if (!(err instanceof ServerError) || !REFUSED_STATUS.includes(err.status)) return null
  const { message, code, status } = err
  if (err.photo) {
    // session à renouveler : rien à corriger dans la saisie
    if (/jwt|"exp"|expired/i.test(message)) return null
    return 'La photo n’est pas acceptée. Remplace-la.'
  }
  if (code === '42501' || status === 403) return 'Tu n’as plus accès à ce véhicule.'
  if (code === '23503') return 'Ce véhicule n’existe plus.'
  if (code === '22003') return 'Un chiffre est trop grand. Vérifie le volume, le prix et le compteur.'
  if (message.includes('battery')) return 'Le niveau de batterie va de 0 à 100 %.'
  if (message.includes('odometer')) return 'Le compteur doit être supérieur à 0.'
  if (message.includes('liters')) return 'Le volume doit être supérieur à 0.'
  if (message.includes('total_price')) return 'Le prix ne peut pas être négatif.'
  if (message.includes('amount')) return 'Le montant doit être supérieur à 0.'
  return `Réponse du serveur : ${message}`
}

// ------------------------------------------------------------
// File d'attente
// ------------------------------------------------------------

/** Version d'une saisie : change dès qu'elle est corrigée ou supprimée */
const version = (i: PendingEntry) => `${i.localId}:${i.rev ?? 0}:${i.deleted ? 'x' : ''}`

/** Envoie une saisie ; renvoie le chemin de sa photo */
export async function sendEntry(item: PendingEntry): Promise<string | null> {
  const table = item.table ?? 'fillups'
  if (item.deleted) {
    const { localId, photo, photoPath } = item
    await deleteRow(table, localId, photoPath ?? (photo && photoPathOf(table, localId, photo)))
    return null
  }
  const photo_path = item.photo ? await uploadPhoto(table, item.localId, item.photo) : null
  try {
    await insertRow(table, { id: item.localId, ...item.input, photo_path })
  } catch (err) {
    // 23505 : déjà arrivée lors d'un essai dont la réponse s'est perdue
    if ((err as ServerError).code !== '23505') throw err
    if (item.rev)
      await updateRow(table, item.localId, { ...item.input, ...(photo_path && { photo_path }) })
  }
  return photo_path
}

/** L'écran reste juste même si le rechargement qui suit l'envoi échoue */
function rememberSent(item: PendingEntry, photo_path: string | null): Promise<void> {
  const shown = item.table ? pendingToExpense(item) : pendingToFillup(item)
  const { pending: _p, refused: _r, localPhoto: _l, ...row } = shown
  return update<{ id: string }[]>(cacheKey(item.table ?? 'fillups'), (rows = []) => [
    ...(item.deleted ? [] : [{ ...row, photo_path }]),
    ...rows.filter((r) => r.id !== row.id),
  ]).catch(() => {}) // un simple confort d'affichage : le serveur est à jour
}

const settled = new Map<string, () => void>()
let onChange = () => {}
export const notifyChange = () => onChange()

/** Prévient quand un envoi a abouti ou a été refusé, même en arrière-plan */
export function onSyncChange(listener: () => void): () => void {
  onChange = listener
  return () => {
    onChange = () => {}
  }
}

async function drain(): Promise<number> {
  let synced = 0
  let changed = false
  const tried = new Set<string>()
  try {
    // Sans session, le serveur refuserait tout à tort
    if (!navigator.onLine || (await listOutbox()).length === 0) return 0
    if (!(await supabase.auth.getSession()).data.session) return 0
    for (;;) {
      const todo = (await listOutbox()).filter((i) => !tried.has(version(i)))
      // les chiffres d'abord : une photo lourde ne retient pas les autres saisies
      const next = todo.find((i) => !i.photo) ?? todo[0]
      if (!next) return synced
      if (changed && next.photo) {
        // une photo peut prendre du temps : montrer déjà ce qui est arrivé
        changed = false
        onChange()
      }
      tried.add(version(next))
      // marquée avant l'envoi : la réponse peut se perdre après l'écriture
      const item = await patchOutbox(next.localId, (i) => ({ ...i, attempted: true }))
      if (!item) continue
      tried.add(version(item))
      try {
        const photoPath = await sendEntry(item)
        await rememberSent(item, photoPath)
        if (!item.deleted) synced++
        // corrigée ou supprimée pendant l'envoi : elle reste, et repart au tour suivant
        await patchOutbox(item.localId, (i) => (version(i) === version(item) ? null : i))
        changed = true
      } catch (err) {
        const refused = refusalReason(err)
        if (refused) {
          await patchOutbox(item.localId, (i) =>
            version(i) !== version(item) ? i : i.deleted ? null : { ...i, refused },
          )
          changed ||= item.refused !== refused
        } else if (!item.photo && !(err instanceof ServerError && err.status > 0)) {
          return synced // plus de réseau : on réessaiera plus tard
        }
      } finally {
        settled.get(item.localId)?.()
      }
    }
  } finally {
    if (changed) onChange()
  }
}

let current: Promise<number> | null = null
let following: Promise<number> | null = null

/**
 * Envoie tout ce qui attend ; renvoie le nombre de saisies arrivées. Un seul
 * envoi à la fois : un appel pendant un envoi en déclenche un autre à la suite.
 */
export function flushOutbox(): Promise<number> {
  if (!current) {
    current = drain()
      .catch(() => 0)
      .finally(() => {
        current = null
      })
    return current
  }
  following ??= current.then(() => {
    following = null
    return flushOutbox()
  })
  return following
}

/** synced : confirmée ; queued : sur le téléphone ; refused : à corriger */
export type SaveStatus = 'synced' | 'queued' | 'refused'

/** Envoie sans attendre plus de 4 s, et dit où en est la saisie */
export async function sendNow(id: string): Promise<SaveStatus> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, WAIT_MS)
    const done = () => {
      clearTimeout(timer)
      resolve()
    }
    settled.set(id, done)
    void flushOutbox().then(done)
  })
  settled.delete(id)
  const item = (await listOutbox()).find((i) => i.localId === id)
  if (!item) return 'synced'
  return item.refused ? 'refused' : 'queued'
}
