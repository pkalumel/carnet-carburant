import { get, update } from 'idb-keyval'
import type { Expense, ExpenseInput, Fillup, FillupInput } from './types'

interface PendingState {
  localId: string
  photo: Blob | null
  /** suppression d'une ligne déjà sur le serveur : sa photo, à effacer aussi */
  photoPath?: string | null
  /** un envoi est déjà parti : la ligne existe peut-être côté serveur */
  attempted?: boolean
  /** nombre de corrections depuis la première version */
  rev?: number
  /** supprimée ici, à effacer du serveur si un envoi était passé */
  deleted?: boolean
  /** motif du refus du serveur ; absent quand seul le réseau manque */
  refused?: string
}

/** Sans `table` : un plein, comme dans les files d'avant les autres dépenses */
export type PendingFillup = PendingState & { table?: undefined; input: FillupInput }
export type PendingExpense = PendingState & { table: 'expenses'; input: ExpenseInput }

/** Saisie gardée sur le téléphone jusqu'à ce que le serveur la confirme */
export type PendingEntry = PendingFillup | PendingExpense

const KEY = 'outbox:fillups'

export async function listOutbox(): Promise<PendingEntry[]> {
  return (await get<PendingEntry[]>(KEY)) ?? []
}

// `update` lit et écrit dans une même transaction : une saisie ajoutée
// pendant qu'un envoi se termine ne peut pas être écrasée.
export async function addToOutbox(item: PendingEntry): Promise<void> {
  await update<PendingEntry[]>(KEY, (items = []) => [...items, item])
}

/**
 * Modifie une saisie en attente ; `change` renvoie null pour la retirer.
 * Si elle n'est plus en attente, `missing` est ajoutée à la file à sa place.
 * Renvoie la saisie telle qu'elle était, ou null si elle n'était pas en attente.
 */
export async function patchOutbox(
  localId: string,
  change: (item: PendingEntry) => PendingEntry | null,
  missing?: PendingEntry,
): Promise<PendingEntry | null> {
  let before: PendingEntry | null = null
  await update<PendingEntry[]>(KEY, (items = []) => {
    const next = items.flatMap((item) => {
      if (item.localId !== localId) return [item]
      before = item
      return change(item) ?? []
    })
    return before || !missing ? next : [...next, missing]
  })
  return before
}

/** La saisie en attente, telle que l'affichent l'accueil et l'historique */
export function pendingToFillup(p: PendingFillup): Fillup {
  const { input } = p
  const ppl =
    input.liters && input.total_price != null && input.liters > 0
      ? Math.round((input.total_price / input.liters) * 1000) / 1000
      : null
  return {
    id: p.localId,
    ...input,
    // entrées mises en file avant la migration : les nouveaux champs manquent
    battery_before_pct: input.battery_before_pct ?? null,
    battery_after_pct: input.battery_after_pct ?? null,
    liters_estimated: input.liters_estimated ?? false,
    missed_before: input.missed_before ?? false,
    price_per_liter: ppl,
    photo_path: null,
    localPhoto: p.photo,
    created_by: null, // renseigné par le serveur à la synchronisation
    created_at: input.filled_at,
    pending: true,
    refused: p.refused,
  }
}

/** La dépense en attente, telle que l'affichent l'accueil et l'historique */
export function pendingToExpense(p: PendingExpense): Expense {
  return {
    id: p.localId,
    ...p.input,
    photo_path: null,
    localPhoto: p.photo,
    created_by: null, // renseigné par le serveur à la synchronisation
    created_at: `${p.input.spent_on}T12:00:00Z`,
    pending: true,
    refused: p.refused,
  }
}
