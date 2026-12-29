import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval'
import { storedSession, supabase } from './supabase'
import {
  addToOutbox, listOutbox, patchOutbox, pendingToExpense, pendingToFillup, type PendingEntry,
} from './outbox'
import {
  BUCKET, cacheKey, deleteRow, flushOutbox, notifyChange, photoPathOf, sendEntry, sendNow,
  ServerError, updateRow, uploadPhoto, type CacheName, type EntryTable, type SaveStatus,
} from './sync'
import type { Expense, ExpenseInput, Fillup, FillupInput, Purchase, Vehicle } from './types'

/** Copies d'avant la séparation par compte : reprises par le compte connecté, puis effacées */
async function adoptOldCopies() {
  const copies = (['vehicles', 'fillups'] as const).map((n) => [`cache:${n}`, cacheKey(n)])
  const signedIn = storedSession() !== null
  for (const [old, key] of copies) {
    const rows = await idbGet(old)
    if (rows && signedIn) await idbSet(key, rows)
    await idbDel(old)
  }
}
const adopted = adoptOldCopies().catch(() => {})

const cached = async <T>(key: string) => {
  await adopted
  return idbGet<T[]>(key)
}

/** Lit le serveur, sinon la copie du téléphone ; null si aucun des deux ne sait */
async function load<T>(
  name: CacheName,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[] | null> {
  const key = cacheKey(name) // avant la requête : le compte peut changer pendant
  try {
    // Session pas encore renouvelée : la requête partirait sans compte, et le
    // serveur répondrait une liste vide qui effacerait la copie du téléphone
    if (!(await supabase.auth.getSession()).data.session) throw new Error('Session à renouveler')
    const { data, error } = await read()
    if (error) throw error
    await idbSet(key, data).catch(() => {})
    return data as T[]
  } catch {
    return (await cached<T>(key)) ?? null
  }
}

// ------------------------------------------------------------
// Véhicules
// ------------------------------------------------------------

/** Ce que le téléphone sait déjà, sans attendre le réseau */
export const loadLocalVehicles = async () => (await cached<Vehicle>(cacheKey('vehicles'))) ?? []

/** Tous les véhicules ; null si ni le serveur ni le téléphone n'ont pu les donner */
export const loadVehicles = () =>
  load<Vehicle>('vehicles', () => supabase.from('vehicles').select('*').order('created_at'))

export async function addVehicle(
  name: string,
  plate: string | null,
  fuel: string | null,
): Promise<Vehicle> {
  let { data, error } = await supabase
    .from('vehicles')
    .insert({ name, plate, fuel })
    .select()
    .single()
  if (error && error.message.includes('fuel')) {
    // Base pas encore migrée (colonne fuel absente) : on insère sans le carburant
    ;({ data, error } = await supabase.from('vehicles').insert({ name, plate }).select().single())
  }
  if (error) throw new Error(`Ajout du véhicule impossible : ${error.message}`)
  return data as Vehicle
}

export async function updateVehicle(
  id: string,
  patch: {
    name: string
    plate: string | null
    fuel: string | null
    home_kwh_price: number | null
    battery_kwh: number | null
  },
): Promise<void> {
  const { error } = await supabase.from('vehicles').update(patch).eq('id', id)
  if (error) throw new Error(`Modification impossible : ${error.message}`)
}

export async function deleteVehicle(id: string): Promise<void> {
  const { error } = await supabase.from('vehicles').delete().eq('id', id)
  if (error) throw new Error(`Suppression impossible : ${error.message}`)
}

/** Achats connus de ce compte : le serveur ne les montre qu'au propriétaire */
export const loadPurchases = async () =>
  (await load<Purchase>('purchases', () =>
    supabase.from('vehicle_purchases').select('*').order('bought_on'),
  )) ?? []

export const loadLocalPurchases = async () => (await cached<Purchase>(cacheKey('purchases'))) ?? []

/** Enregistre l'achat d'un véhicule ; null l'efface */
export async function savePurchase(vehicleId: string, purchase: Purchase | null): Promise<void> {
  const table = supabase.from('vehicle_purchases')
  const { error } = purchase
    ? await table.upsert(purchase)
    : await table.delete().eq('vehicle_id', vehicleId)
  if (error) throw new Error(`Prix d’achat non enregistré : ${error.message}`)
}

// ------------------------------------------------------------
// Pleins et autres dépenses
// ------------------------------------------------------------

/** Saisies en attente et lignes connues, du plus récent au plus ancien */
function mergePending(outbox: PendingEntry[], rows: Fillup[]): Fillup[] {
  const local = new Set(outbox.map((i) => i.localId))
  const pending = outbox.flatMap((i) => (i.deleted || i.table ? [] : [pendingToFillup(i)]))
  return [...pending, ...rows.filter((r) => !local.has(r.id))]
    .map((f) => ({
      // lignes du cache ou du serveur d'avant les migrations
      ...f,
      energy: f.energy ?? ('fuel' as const),
      battery_before_pct: f.battery_before_pct ?? null,
      battery_after_pct: f.battery_after_pct ?? null,
      liters_estimated: f.liters_estimated ?? false,
      missed_before: f.missed_before ?? false,
    }))
    .sort((a, b) => new Date(b.filled_at).getTime() - new Date(a.filled_at).getTime())
}

/** Ce que le téléphone sait déjà, sans attendre le réseau */
export async function loadLocalFillups(): Promise<Fillup[]> {
  return mergePending(await listOutbox(), (await cached<Fillup>(cacheKey('fillups'))) ?? [])
}

/** Tous les pleins (serveur, sinon cache local), saisies en attente comprises */
export async function loadFillups(): Promise<Fillup[]> {
  // File lue AVANT le serveur : une saisie qui arrive entre les deux lectures
  // apparaît encore en attente, plutôt que de disparaître un instant
  const outbox = await listOutbox()
  const rows = await load<Fillup>('fillups', () =>
    supabase.from('fillups').select('*').order('filled_at', { ascending: false }),
  )
  return mergePending(outbox, rows ?? [])
}

function mergeExpenses(outbox: PendingEntry[], rows: Expense[]): Expense[] {
  const local = new Set(outbox.map((i) => i.localId))
  const pending = outbox.flatMap((i) => (i.deleted || !i.table ? [] : [pendingToExpense(i)]))
  return [...pending, ...rows.filter((r) => !local.has(r.id))].sort(
    (a, b) => b.spent_on.localeCompare(a.spent_on) || b.created_at.localeCompare(a.created_at),
  )
}

export async function loadLocalExpenses(): Promise<Expense[]> {
  return mergeExpenses(await listOutbox(), (await cached<Expense>(cacheKey('expenses'))) ?? [])
}

/** Toutes les dépenses hors pleins, mêmes règles que loadFillups */
export async function loadExpenses(): Promise<Expense[]> {
  const outbox = await listOutbox()
  const rows = await load<Expense>('expenses', () =>
    supabase.from('expenses').select('*').order('spent_on', { ascending: false }),
  )
  return mergeExpenses(outbox, rows ?? [])
}

/**
 * Enregistre une saisie : sur le téléphone d'abord, vers le serveur ensuite.
 * Fermer l'application pendant l'envoi ne perd donc rien. Rejette seulement si
 * ni le téléphone ni le serveur n'ont pu la garder.
 */
async function saveEntry(item: PendingEntry): Promise<{ id: string; status: SaveStatus }> {
  try {
    await addToOutbox(item)
  } catch {
    // stockage du téléphone plein ou bloqué : il ne reste que l'envoi direct
    await sendEntry(item)
    notifyChange()
    return { id: item.localId, status: 'synced' }
  }
  return { id: item.localId, status: await sendNow(item.localId) }
}

export const saveFillup = (input: FillupInput, photo: Blob | null) =>
  saveEntry({ localId: crypto.randomUUID(), input, photo })

export const saveExpense = (input: ExpenseInput, photo: Blob | null) =>
  saveEntry({ localId: crypto.randomUUID(), table: 'expenses', input, photo })

const failure = (what: string, err: unknown) =>
  new Error(
    err instanceof ServerError && err.status === 0
      ? `${what} sans réseau`
      : `${what} : ${(err as Error).message}`,
  )

async function updateEntry(
  table: EntryTable,
  id: string,
  patch: Partial<FillupInput> | Partial<ExpenseInput>,
  newPhoto: Blob | null,
): Promise<SaveStatus> {
  const pending = await patchOutbox(
    id,
    (i) =>
      ({
        ...i,
        input: { ...i.input, ...patch },
        photo: newPhoto ?? i.photo,
        rev: (i.rev ?? 0) + 1,
        refused: undefined,
      }) as PendingEntry,
  )
  if (pending) return sendNow(id)
  try {
    const photo_path = newPhoto && (await uploadPhoto(table, id, newPhoto))
    await updateRow(table, id, { ...patch, ...(photo_path && { photo_path }) })
  } catch (err) {
    throw failure('Modification impossible', err)
  }
  return 'synced'
}

export const updateFillup = (id: string, patch: Partial<FillupInput>, newPhoto: Blob | null) =>
  updateEntry('fillups', id, patch, newPhoto)

export const updateExpense = (id: string, patch: Partial<ExpenseInput>, newPhoto: Blob | null) =>
  updateEntry('expenses', id, patch, newPhoto)

/**
 * Supprime une saisie, en attente ou déjà sur le serveur. La demande est gardée
 * sur le téléphone avant l'envoi : elle fonctionne donc aussi sans réseau.
 */
async function deleteEntry(table: EntryTable, f: Fillup | Expense): Promise<void> {
  const { localPhoto, ...input } = f
  const photoPath = f.photo_path ?? (localPhoto ? photoPathOf(table, f.id, localPhoto) : null)
  try {
    // Un envoi a pu partir : on garde la trace de la suppression pour l'effacer
    // aussi du serveur. Jamais envoyée, la saisie sort simplement de la file.
    await patchOutbox(f.id, (i) => (i.attempted ? { ...i, deleted: true } : null), {
      localId: f.id, ...(table === 'expenses' && { table }), input, photo: null, photoPath,
      attempted: true, deleted: true,
    } as PendingEntry)
  } catch {
    // stockage du téléphone plein ou bloqué : il ne reste que l'envoi direct
    try {
      await deleteRow(table, f.id, photoPath)
    } catch (err) {
      throw failure('Suppression impossible', err)
    }
    return
  }
  void flushOutbox()
}

export const deleteFillup = (f: Fillup) => deleteEntry('fillups', f)
export const deleteExpense = (e: Expense) => deleteEntry('expenses', e)

// ------------------------------------------------------------
// Photos (URLs signées, mises en cache en mémoire)
// ------------------------------------------------------------

const urlCache = new Map<string, string>()

export async function getPhotoUrl(path: string): Promise<string | null> {
  const cached = urlCache.get(path)
  if (cached) return cached
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600)
  if (error || !data) return null
  urlCache.set(path, data.signedUrl)
  return data.signedUrl
}

/** Contenu de la photo stockée ; null si elle est inaccessible */
export async function downloadPhoto(path: string): Promise<Blob | null> {
  const { data } = await supabase.storage.from(BUCKET).download(path)
  return data
}
