import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExpenseInput, FillupInput } from './types'

// Téléphone (IndexedDB) et serveur (Supabase) simulés en mémoire
const phone = vi.hoisted(() => ({ store: new Map<string, unknown>(), full: false }))
vi.mock('idb-keyval', () => ({
  get: async (k: string) => structuredClone(phone.store.get(k)),
  set: async (k: string, v: unknown) => void phone.store.set(k, structuredClone(v)),
  del: async (k: string) => void phone.store.delete(k),
  update: async (k: string, change: (old: unknown) => unknown) => {
    if (phone.full) throw new Error('QuotaExceededError')
    phone.store.set(k, structuredClone(change(structuredClone(phone.store.get(k)))))
  },
}))

type Row = Record<string, unknown> & { id: string }
type Reply = { error: { message: string; code: string } | null; status: number }
const NO_NETWORK: Reply = { error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 }
const refuse = (code: string, status: number, message = 'refus'): Reply => ({ error: { code, message }, status })

const server = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  inserts: [] as string[],
  /** table visée par chaque insertion */
  tables: [] as string[],
  /** réponse imposée à une insertion ; undefined = comportement normal */
  onInsert: (_row: Record<string, unknown>): unknown => undefined,
  /** réponse imposée à une suppression */
  onDelete: (): unknown => undefined,
  removedPhotos: [] as string[],
  onUpload: async (_path: string): Promise<unknown> => ({ error: null }),
  session: true,
  account: 'A',
}))
vi.mock('./supabase', () => {
  const query = (run: () => unknown) => {
    const q = {
      eq: (_c: string, id: string) => ((q.id = id), q),
      abortSignal: () => q,
      id: '',
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) =>
        Promise.resolve().then(run).then(ok, ko),
    }
    return q
  }
  return {
    // reste sur le téléphone même quand la session ne peut pas être renouvelée
    storedSession: () => (server.account ? { user: { id: server.account } } : null),
    supabase: {
      auth: { getSession: async () => ({ data: { session: server.session ? {} : null } }) },
      storage: {
        from: () => ({
          upload: (path: string) => server.onUpload(path),
          remove: async (paths: string[]) => (server.removedPhotos.push(...paths), { error: null }),
        }),
      },
      from: (table: string) => ({
        insert: (row: Row) =>
          query(async () => {
            server.inserts.push(row.id)
            server.tables.push(table)
            const imposed = await server.onInsert(row)
            if (imposed) return imposed
            if (server.rows.has(row.id)) return { error: { code: '23505', message: 'duplicate' }, status: 409 }
            server.rows.set(row.id, { ...row })
            return { error: null, status: 201 }
          }),
        select: () => ({
          order: async () => {
            if (!navigator.onLine) return { data: null, ...NO_NETWORK }
            // sans compte, les règles d'accès ne laissent rien voir
            return { data: server.session ? [...server.rows.values()] : [], error: null }
          },
        }),
        update: (patch: object) => {
          const q = query(() => {
            server.rows.set(q.id, { ...server.rows.get(q.id), ...patch })
            return { error: null, status: 204 }
          })
          return q
        },
        delete: () => {
          const q = query(
            () => server.onDelete() ?? (server.rows.delete(q.id), { error: null, status: 204 }),
          )
          return q
        },
      }),
    },
  }
})

import {
  deleteExpense, deleteFillup, loadFillups, loadLocalExpenses, loadLocalFillups, loadLocalVehicles,
  loadVehicles, saveExpense, saveFillup, updateExpense, updateFillup,
} from './db'
import { listOutbox, pendingToFillup, type PendingFillup } from './outbox'
import { flushOutbox } from './sync'

const plein = (o: Partial<FillupInput> = {}): FillupInput => ({
  vehicle_id: 'V', filled_at: '2026-12-01T10:00:00Z', energy: 'fuel', odometer_km: 1000, liters: 40,
  total_price: 68, is_full: true, is_draft: false, battery_before_pct: null, battery_after_pct: null,
  liters_estimated: false, missed_before: false, notes: null, lat: null, lng: null, place: null, created_by_email: null, ...o,
})
const photo = () => new Blob(['x'], { type: 'image/webp' })
const waitingIds = async () => (await listOutbox()).map((i) => i.localId)

beforeEach(() => {
  phone.store.clear()
  phone.full = false
  server.rows.clear()
  server.inserts = []
  server.tables = []
  server.onInsert = () => undefined
  server.onDelete = () => undefined
  server.removedPhotos = []
  server.onUpload = async () => ({ error: null })
  server.session = true
  server.account = 'A'
  vi.stubGlobal('navigator', { onLine: true })
  vi.useRealTimers()
})

describe('une saisie n’est jamais perdue', () => {
  it('est écrite sur le téléphone avant de partir vers le serveur', async () => {
    let onPhone = 0
    server.onInsert = async () => void (onPhone = (await listOutbox()).length)
    const { status } = await saveFillup(plein(), null)
    expect(onPhone).toBe(1)
    expect(status).toBe('synced')
    expect(await listOutbox()).toEqual([])
  })

  it('rend la main après 4 s si le serveur ne répond pas, et garde la saisie', async () => {
    vi.useFakeTimers()
    let answer = () => {}
    server.onInsert = () => new Promise<void>((ok) => (answer = ok))
    const saving = saveFillup(plein(), null)
    await vi.advanceTimersByTimeAsync(4_000)
    const { id, status } = await saving
    expect(status).toBe('queued')
    expect(await waitingIds()).toEqual([id])
    // la réponse arrive enfin : la saisie est confirmée une seule fois
    answer()
    await vi.advanceTimersByTimeAsync(10)
    expect(await waitingIds()).toEqual([])
    expect(server.rows.size).toBe(1)
  })

  it('reste en attente hors ligne, sans session ou serveur en panne, puis part', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect((await saveFillup(plein(), null)).status).toBe('queued')
    vi.stubGlobal('navigator', { onLine: true })
    server.session = false
    expect((await saveFillup(plein(), null)).status).toBe('queued')
    server.session = true
    server.onInsert = () => refuse('', 503)
    expect((await saveFillup(plein(), null)).status).toBe('queued')
    expect((await listOutbox()).some((i) => i.refused)).toBe(false)
    server.onInsert = () => undefined
    expect(await flushOutbox()).toBe(3)
    expect(await listOutbox()).toEqual([])
  })

  it('n’est pas doublée quand la réponse du serveur s’est perdue', async () => {
    server.onInsert = (row) => {
      server.rows.set(row.id as string, row)
      return NO_NETWORK
    }
    await saveFillup(plein(), null)
    server.onInsert = () => undefined
    await flushOutbox()
    expect(server.rows.size).toBe(1)
    expect(await listOutbox()).toEqual([])
  })

  it('part directement si le stockage du téléphone est plein, sinon signale l’échec', async () => {
    phone.full = true
    expect((await saveFillup(plein(), null)).status).toBe('synced')
    server.onInsert = () => NO_NETWORK
    await expect(saveFillup(plein(), null)).rejects.toThrow()
  })

  it('garde les saisies faites pendant un envoi', async () => {
    const ids = await Promise.all([1, 2, 3, 4].map(() => saveFillup(plein(), null)))
    expect(ids.every((r) => r.status === 'synced')).toBe(true)
    expect(server.rows.size).toBe(4)
    expect(server.inserts.length).toBe(4)
  })
})

describe('une saisie refusée ne bloque pas les autres', () => {
  beforeEach(() => {
    server.onInsert = (row) =>
      (row.liters as number) > 99_999 ? refuse('22003', 400, 'numeric field overflow') : undefined
  })

  it('garde le motif, et laisse partir les suivantes', async () => {
    const bad = await saveFillup(plein({ liters: 400_000 }), null)
    expect(bad.status).toBe('refused')
    expect((await saveFillup(plein(), null)).status).toBe('synced')
    const [item] = await listOutbox()
    expect(item.localId).toBe(bad.id)
    expect(pendingToFillup(item as PendingFillup).refused).toMatch('trop grand')
  })

  it('repart une fois corrigée', async () => {
    const { id } = await saveFillup(plein({ liters: 400_000 }), null)
    expect(await updateFillup(id, { liters: 40 }, null)).toBe('synced')
    expect(server.rows.get(id)?.liters).toBe(40)
    expect(await listOutbox()).toEqual([])
  })

  it('peut être supprimée', async () => {
    const { id } = await saveFillup(plein({ liters: 400_000 }), null)
    await deleteFillup(pendingToFillup((await listOutbox())[0] as PendingFillup))
    await flushOutbox()
    expect(await listOutbox()).toEqual([])
    expect(server.rows.has(id)).toBe(false)
  })

  it('n’accuse pas la saisie quand l’accès a expiré', async () => {
    server.onInsert = () => refuse('PGRST301', 401, 'JWT expired')
    expect((await saveFillup(plein(), null)).status).toBe('queued')
    server.onUpload = async () => ({ error: { message: '"exp" claim timestamp check failed', status: 400, statusCode: '403' } })
    expect((await saveFillup(plein(), photo())).status).toBe('queued')
  })

  it('une photo qui ne passe pas ne retient ni les chiffres ni les autres photos', async () => {
    let blocked = ''
    server.onUpload = async (path) => {
      blocked ||= path
      return { error: path === blocked ? { message: 'Failed to fetch' } : null }
    }
    const { id, status } = await saveFillup(plein(), photo())
    expect(status).toBe('queued')
    expect((await saveFillup(plein(), null)).status).toBe('synced')
    expect((await saveFillup(plein(), photo())).status).toBe('synced')
    expect(await waitingIds()).toEqual([id])
  })
})

describe('corriger ou supprimer pendant l’envoi', () => {
  async function during(action: (id: string) => Promise<unknown>) {
    let first = true
    let acting: Promise<unknown> = Promise.resolve()
    server.onInsert = async (row) => {
      if (!first) return
      first = false
      // l'action touche le téléphone avant que le serveur ne réponde
      acting = action(row.id as string)
      await new Promise((ok) => setTimeout(ok, 5))
    }
    const { id } = await saveFillup(plein(), null)
    await acting
    await flushOutbox()
    return id
  }

  it('la correction arrive au serveur', async () => {
    const id = await during((id) => updateFillup(id, { liters: 41 }, null))
    expect(server.rows.get(id)?.liters).toBe(41)
    expect(await listOutbox()).toEqual([])
  })

  it('la suppression efface aussi la ligne déjà arrivée', async () => {
    const id = await during(async () => deleteFillup(pendingToFillup((await listOutbox())[0] as PendingFillup)))
    expect(server.rows.has(id)).toBe(false)
    expect(await listOutbox()).toEqual([])
  })
})

describe('supprimer une saisie déjà sur le serveur', () => {
  const offline = (off: boolean) => {
    vi.stubGlobal('navigator', { onLine: !off })
    server.onDelete = () => (off ? NO_NETWORK : undefined)
  }
  /** Saisie avec photo, envoyée puis relue du serveur */
  const synced = async () => {
    await saveFillup(plein(), photo())
    return (await loadFillups())[0]
  }

  it('hors ligne, elle disparaît tout de suite, puis du serveur au retour du réseau', async () => {
    const f = await synced()
    offline(true)
    await deleteFillup(f)
    await flushOutbox()
    expect(await loadLocalFillups()).toEqual([])
    expect(await loadFillups()).toEqual([])
    expect(server.rows.size).toBe(1)
    offline(false)
    await flushOutbox()
    expect(server.rows.size).toBe(0)
    expect(server.removedPhotos).toEqual([f.photo_path])
    expect(await listOutbox()).toEqual([])
    // coupure juste après : la copie du téléphone ne la fait pas réapparaître
    offline(true)
    expect(await loadFillups()).toEqual([])
  })

  it('même si l’écran la croit encore en attente', async () => {
    offline(true)
    await saveFillup(plein(), photo())
    const shown = (await loadLocalFillups())[0]
    offline(false)
    await flushOutbox()
    offline(true)
    await deleteFillup(shown)
    offline(false)
    await flushOutbox()
    expect(server.rows.size).toBe(0)
    expect(server.removedPhotos).toEqual([`pump/${shown.id}.webp`])
  })

  it('réapparaît si le serveur refuse de la supprimer', async () => {
    const f = await synced()
    server.onDelete = () => refuse('42501', 403)
    await deleteFillup(f)
    await flushOutbox()
    expect(await listOutbox()).toEqual([])
    expect((await loadFillups()).map((x) => x.id)).toEqual([f.id])
  })

  it('part directement si le stockage du téléphone est plein, sinon signale l’échec', async () => {
    const f = await synced()
    phone.full = true
    server.onDelete = () => NO_NETWORK
    await expect(deleteFillup(f)).rejects.toThrow('Suppression impossible sans réseau')
    server.onDelete = () => undefined
    await deleteFillup(f)
    expect(server.rows.size).toBe(0)
  })
})

describe('la copie du téléphone', () => {
  it('n’est pas effacée quand la session n’a pas pu être renouvelée', async () => {
    await saveFillup(plein(), null)
    await loadFillups()
    server.session = false
    expect(await loadFillups()).toHaveLength(1)
    expect(await loadLocalFillups()).toHaveLength(1)
  })

  it('n’est jamais montrée à un autre compte', async () => {
    await saveFillup(plein(), null)
    await loadFillups()
    server.account = 'B'
    expect(await loadLocalFillups()).toEqual([])
    server.account = 'A'
    expect(await loadLocalFillups()).toHaveLength(1)
  })

  it('d’avant la séparation par compte va au compte connecté, sinon elle est effacée', async () => {
    const local = async (account: string) => {
      server.account = account
      phone.store.set('cache:vehicles', [{ id: 'V' }])
      vi.resetModules()
      const { loadLocalVehicles } = await import('./db')
      return [(await loadLocalVehicles()).length, phone.store.has('cache:vehicles')]
    }
    expect(await local('A')).toEqual([1, false])
    expect(await local('')).toEqual([0, false])
  })

  it('distingue « aucun véhicule » de « impossible à savoir »', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    expect(await loadVehicles()).toBeNull()
    vi.stubGlobal('navigator', { onLine: true })
    expect(await loadVehicles()).toEqual([])
    vi.stubGlobal('navigator', { onLine: false })
    expect(await loadVehicles()).toEqual([])
    expect(await loadLocalVehicles()).toEqual([])
  })
})

describe('valeurs envoyées', () => {
  it('arrondit la batterie, que la base stocke en entiers', async () => {
    const { id } = await saveFillup(plein({ battery_after_pct: 82.5 }), null)
    expect(server.rows.get(id)?.battery_after_pct).toBe(83)
  })

  it('n’efface plus en silence un niveau de batterie refusé', async () => {
    server.onInsert = (row) =>
      'battery_after_pct' in row
        ? refuse('23514', 400, 'violates check constraint "fillups_battery_after_pct_check"')
        : undefined
    const { status } = await saveFillup(plein({ battery_after_pct: 110 }), null)
    expect(status).toBe('refused')
    expect((await listOutbox())[0].refused).toMatch('0 à 100')
  })

  it('se passe d’une colonne que la base ne connaît pas encore', async () => {
    server.onInsert = (row) =>
      'liters_estimated' in row
        ? refuse('PGRST204', 400, "Could not find the 'liters_estimated' column")
        : undefined
    expect((await saveFillup(plein(), null)).status).toBe('synced')
  })
})

describe('une dépense suit les mêmes règles qu’un plein', () => {
  const pneus = (o: Partial<ExpenseInput> = {}): ExpenseInput => ({
    vehicle_id: 'V', spent_on: '2026-12-01', category: 'tires', amount: 480, spread_months: null,
    odometer_km: null, notes: null, created_by_email: null, ...o,
  })

  it('part vers sa propre table, avec sa facture, sans se mêler aux pleins', async () => {
    const { id, status } = await saveExpense(pneus(), photo())
    expect(status).toBe('synced')
    expect(server.tables).toEqual(['expenses'])
    expect(server.rows.get(id)).toMatchObject({ amount: 480, photo_path: `expense/${id}.webp` })
    expect((await loadLocalExpenses()).map((e) => e.id)).toEqual([id])
    expect(await loadLocalFillups()).toEqual([])
  })

  it('attend sur le téléphone sans réseau, se corrige, puis part avec les pleins', async () => {
    vi.stubGlobal('navigator', { onLine: false })
    const { id, status } = await saveExpense(pneus(), null)
    const plein1 = await saveFillup(plein(), null)
    expect(status).toBe('queued')
    expect(await updateExpense(id, { amount: 500 }, null)).toBe('queued')
    expect(await loadLocalExpenses()).toMatchObject([{ id, amount: 500, pending: true }])
    expect(await loadLocalFillups()).toMatchObject([{ id: plein1.id }])
    vi.stubGlobal('navigator', { onLine: true })
    expect(await flushOutbox()).toBe(2)
    expect(server.tables).toEqual(['expenses', 'fillups'])
    expect(server.rows.get(id)?.amount).toBe(500)
  })

  it('refusée, elle reste avec un motif lisible', async () => {
    server.onInsert = () => refuse('23514', 400, 'violates check constraint "expenses_amount_check"')
    expect((await saveExpense(pneus({ amount: 0 }), null)).status).toBe('refused')
    expect((await loadLocalExpenses())[0].refused).toBe('Le montant doit être supérieur à 0.')
  })

  it('se supprime sans réseau, ligne et facture comprises', async () => {
    const { id } = await saveExpense(pneus(), photo())
    vi.stubGlobal('navigator', { onLine: false })
    await deleteExpense((await loadLocalExpenses())[0])
    expect(await loadLocalExpenses()).toEqual([])
    vi.stubGlobal('navigator', { onLine: true })
    await flushOutbox()
    expect(server.rows.has(id)).toBe(false)
    expect(server.removedPhotos).toEqual([`expense/${id}.webp`])
  })
})
