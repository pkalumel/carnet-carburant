import { dayToDate } from './expenses'
import type { Expense, ExpenseCategory, Fillup, Purchase } from './types'

/**
 * Ce que coûte une voiture sur une période, jour par jour :
 * - pleins, recharges et dépenses ponctuelles comptent le jour du paiement ;
 * - une dépense étalée compte pour la part de ses mois qui tombe dans la période ;
 * - l'achat compte pour la perte de valeur (prix − revente), répartie par jour
 *   entre l'achat et la revente.
 */

export type CostKey = 'energy' | 'purchase' | ExpenseCategory

export interface CarCost {
  /** premier et dernier jour comptés */
  from: Date
  to: Date
  total: number
  /** null tant que la période couvre moins d'un mois : la moyenne serait trompeuse */
  perMonth: number | null
  /** tout compris ; null sans deux relevés de compteur assez espacés */
  perKm: number | null
  /** kilomètres de la période, au rythme mesuré entre les relevés */
  km: number | null
  shares: { key: CostKey; amount: number }[]
  /** premier plein nettement postérieur au début de la période : l'énergie d'avant manque */
  energySince: Date | null
  hasPurchase: boolean
  /** la date de revente prévue est passée : la perte de valeur ne compte plus */
  resalePassed: boolean
}

const DAYS_PER_MONTH = 365.25 / 12
const MIN_DAYS = 30
const DAY_MS = 86_400_000

/** Numéro de jour local, insensible aux changements d'heure */
const dayOf = (d: Date) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS)
const dateOf = (day: number) => {
  const d = new Date(day * DAY_MS)
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

/** Même quantième `months` mois plus tard, ramené à la fin du mois s'il n'existe pas */
function addMonths(d: Date, months: number): Date {
  const lastDay = new Date(d.getFullYear(), d.getMonth() + months + 1, 0).getDate()
  return new Date(d.getFullYear(), d.getMonth() + months, Math.min(d.getDate(), lastDay))
}

/** Part de [start, end[ qui tombe dans la période [from, to] */
function overlap(start: number, end: number, from: number, to: number): number {
  const days = Math.min(end, to + 1) - Math.max(start, from)
  return days > 0 ? days / (end - start) : 0
}

/** Coût d'UN véhicule depuis `since` (null = depuis la première saisie) ; null sans saisie */
export function carCost(
  { fillups, expenses, purchase }: { fillups: Fillup[]; expenses: Expense[]; purchase?: Purchase | null },
  since: Date | null,
  now = new Date(),
): CarCost | null {
  const to = dayOf(now)
  const energy = fillups
    .filter((f) => !f.is_draft)
    .map((f) => ({ day: dayOf(new Date(f.filled_at)), km: f.odometer_km, amount: f.total_price ?? 0 }))
  const others = expenses.map((e) => ({ ...e, day: dayOf(dayToDate(e.spent_on)) }))

  // Une année demandée sur quatre mois de saisies se divise par quatre, pas par douze
  const days = [...energy, ...others].map((x) => x.day).filter((d) => d <= to)
  if (days.length === 0) return null
  const first = Math.min(...days)
  const from = since ? Math.max(dayOf(since), first) : first
  const span = to - from + 1

  const shares = new Map<CostKey, number>()
  const add = (key: CostKey, amount: number) => {
    if (amount !== 0) shares.set(key, (shares.get(key) ?? 0) + amount)
  }
  const within = (day: number) => day >= from && day <= to

  for (const f of energy) if (within(f.day)) add('energy', f.amount)
  for (const e of others) {
    if (e.spread_months) {
      const end = dayOf(addMonths(dayToDate(e.spent_on), e.spread_months))
      add(e.category, e.amount * overlap(e.day, end, from, to))
    } else if (within(e.day)) add(e.category, e.amount)
  }
  const resale = purchase ? dayOf(dayToDate(purchase.resale_on)) : 0
  if (purchase) {
    const bought = dayOf(dayToDate(purchase.bought_on))
    if (resale > bought)
      add('purchase', (purchase.price - purchase.resale_value) * overlap(bought, resale, from, to))
  }

  const total = [...shares.values()].reduce((s, v) => s + v, 0)

  // Compteur : premier et dernier relevé de la période donnent le rythme
  const readings = [
    ...energy,
    ...others.map((e) => ({ day: e.day, km: e.odometer_km })),
  ]
    .filter((r): r is typeof r & { km: number } => r.km != null && within(r.day))
    .sort((a, b) => a.day - b.day || a.km - b.km)
  const start = readings[0]
  const end = readings.at(-1)
  const km =
    start && end && end.day - start.day >= MIN_DAYS && end.km > start.km
      ? ((end.km - start.km) / (end.day - start.day)) * span
      : null

  const firstFill = energy.length > 0 ? Math.min(...energy.map((f) => f.day)) : null

  return {
    from: dateOf(from),
    to: dateOf(to),
    total,
    perMonth: span >= MIN_DAYS ? (total / span) * DAYS_PER_MONTH : null,
    perKm: km ? total / km : null,
    km,
    shares: [...shares].map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount),
    energySince: firstFill != null && firstFill - from >= MIN_DAYS ? dateOf(firstFill) : null,
    hasPurchase: purchase != null,
    resalePassed: purchase != null && resale <= to,
  }
}

/**
 * Plusieurs véhicules : les coûts par mois s'additionnent, chacun sur sa propre
 * période. Le coût au km réunit les véhicules dont les kilomètres sont connus.
 */
export function sumCosts(costs: CarCost[]): CarCost | null {
  if (costs.length <= 1) return costs[0] ?? null
  const shares = new Map<CostKey, number>()
  for (const c of costs)
    for (const s of c.shares) shares.set(s.key, (shares.get(s.key) ?? 0) + s.amount)
  const monthly = costs.filter((c) => c.perMonth != null)
  const measured = costs.filter((c) => c.km != null)
  const km = measured.reduce((s, c) => s + (c.km ?? 0), 0)
  return {
    from: new Date(Math.min(...costs.map((c) => c.from.getTime()))),
    to: costs[0].to,
    total: costs.reduce((s, c) => s + c.total, 0),
    perMonth: monthly.length > 0 ? monthly.reduce((s, c) => s + (c.perMonth ?? 0), 0) : null,
    perKm: km > 0 ? measured.reduce((s, c) => s + c.total, 0) / km : null,
    km: km > 0 ? km : null,
    shares: [...shares].map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount),
    energySince: null,
    hasPurchase: costs.every((c) => c.hasPurchase),
    resalePassed: costs.some((c) => c.resalePassed),
  }
}
