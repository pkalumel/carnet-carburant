import type { Energy, Expense, Fillup, Vehicle } from './types'

export interface ConsoPoint {
  id: string // plein ou charge qui clôt la période
  date: string // ISO de cette saisie
  per100: number // L/100 km (ou kWh/100 km pour l'électrique)
  km: number // distance parcourue sur la période
  liters: number // litres, ou kWh pour l'électrique
}

/** Écart de lecture toléré (en %) avant de conclure qu'une recharge manque */
const PCT_TOLERANCE = 2

/**
 * kWh que la batterie contient en moins à la charge `b` qu'à la charge `a` :
 * ils ont servi à rouler, en plus des kWh rechargés entre les deux.
 * Une charge complète sans niveau relevé vaut 100 %.
 */
function batteryDrop(a: Fillup, b: Fillup, batteryKwh: number | null): number {
  const [from, to] = [a.battery_after_pct, b.battery_after_pct]
  if (batteryKwh == null || (a.is_full && b.is_full && (from == null || to == null))) return 0
  return (batteryKwh * ((from ?? 100) - (to ?? 100))) / 100
}

/**
 * Consommations d'UN véhicule pour une énergie, entre deux saisies dont le
 * niveau et le kilométrage sont connus : pleins ou charges complets, et aussi
 * charges partielles au « % après » noté quand la capacité de la batterie l'est.
 * Les appoints partiels intermédiaires sont comptés dans la période.
 * Une période où une saisie manque (oubliée, ou encore à compléter) n'est pas
 * calculée : ses kilomètres sans leur énergie donneraient une conso trop basse.
 */
export function consumptionSeries(
  fillups: Fillup[],
  energy: Energy = 'fuel',
  batteryKwh: number | null = null,
): ConsoPoint[] {
  const chrono = fillups
    .filter((f) => f.energy === energy)
    .sort((a, b) => new Date(a.filled_at).getTime() - new Date(b.filled_at).getTime())

  const points: ConsoPoint[] = []
  let start: Fillup | null = null
  let previous: Fillup | null = null
  let liters = 0
  let incomplete = false
  for (const f of chrono) {
    const levelRose =
      previous?.battery_after_pct != null &&
      f.battery_before_pct != null &&
      f.battery_before_pct > previous.battery_after_pct + PCT_TOLERANCE
    if (f.is_draft || f.liters == null || f.missed_before || levelRose) incomplete = true
    previous = f
    if (f.is_draft) continue
    liters += f.liters ?? 0
    const levelKnown = f.is_full || (batteryKwh != null && f.battery_after_pct != null)
    if (!levelKnown || f.odometer_km == null) continue
    if (!incomplete && start?.odometer_km != null && f.odometer_km > start.odometer_km) {
      const km = f.odometer_km - start.odometer_km
      const used = liters + batteryDrop(start, f, batteryKwh)
      // trajet trop court pour des % arrondis : la période continue
      if (used <= 0) continue
      points.push({ id: f.id, date: f.filled_at, per100: (used / km) * 100, km, liters: used })
    }
    start = f
    liters = 0
    incomplete = false
  }
  return points
}

export interface MonthCost {
  month: string // "2026-08"
  total: number
}

export function monthlyCosts(fillups: Fillup[]): MonthCost[] {
  const map = new Map<string, number>()
  for (const f of fillups) {
    if (f.is_draft || f.total_price == null) continue
    const month = f.filled_at.slice(0, 7)
    map.set(month, (map.get(month) ?? 0) + f.total_price)
  }
  return [...map.entries()]
    .map(([month, total]) => ({ month, total }))
    .sort((a, b) => a.month.localeCompare(b.month))
}

/** Dépense mensuelle ventilée par véhicule : { month, totals: { [vehicleId]: € } } */
export interface MonthCostByVehicle {
  month: string
  totals: Record<string, number>
  total: number
}

/** Montants payés, au mois du paiement : une assurance annuelle n'est pas étalée ici */
export function monthlyCostsByVehicle(fillups: Fillup[], expenses: Expense[] = []): MonthCostByVehicle[] {
  const map = new Map<string, Record<string, number>>()
  const add = (vehicleId: string, month: string, amount: number) => {
    const totals = map.get(month) ?? {}
    totals[vehicleId] = (totals[vehicleId] ?? 0) + amount
    map.set(month, totals)
  }
  for (const f of fillups)
    if (!f.is_draft && f.total_price != null) add(f.vehicle_id, f.filled_at.slice(0, 7), f.total_price)
  for (const e of expenses) add(e.vehicle_id, e.spent_on.slice(0, 7), e.amount)
  return [...map.entries()]
    .map(([month, totals]) => ({
      month,
      totals,
      total: Object.values(totals).reduce((s, v) => s + v, 0),
    }))
    .sort((a, b) => a.month.localeCompare(b.month))
}

export interface PricePoint {
  date: string
  price: number
}

export function priceSeries(fillups: Fillup[], energy: Energy = 'fuel'): PricePoint[] {
  // les tarifs estimés (recharge domicile) ne sont pas des prix de marché
  return fillups
    .filter((f) => !f.is_draft && !f.liters_estimated && f.price_per_liter != null && f.energy === energy)
    .map((f) => ({ date: f.filled_at, price: f.price_per_liter as number }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export interface Summary {
  count: number
  totalSpent: number
  totalLiters: number
  totalKwh: number
  avgPricePerLiter: number | null
  avgPricePerKwh: number | null
  avgConso: number | null // L/100 km pondérée par la distance
  avgConsoElec: number | null // kWh/100 km pondérée par la distance
  costPerKm: number | null // €/km sur les périodes mesurées, énergies cumulées
  trackedKm: number
}

/** Prix unitaire moyen ; une saisie sans prix ne compte ni son coût ni son volume */
function averageUnitPrice(fillups: Fillup[], energy: Energy): number | null {
  const priced = fillups.filter(
    (f) => !f.is_draft && f.energy === energy && f.total_price != null && f.liters != null,
  )
  const units = priced.reduce((s, f) => s + (f.liters ?? 0), 0)
  return units > 0 ? priced.reduce((s, f) => s + (f.total_price ?? 0), 0) / units : null
}

/**
 * Coût d'UN véhicule sur ses kilomètres mesurés, les unités consommées étant
 * valorisées à son prix moyen. Sur un hybride rechargeable, carburant et
 * électricité couvrent les mêmes kilomètres : leurs coûts au km s'additionnent.
 */
function vehicleCost(
  fillups: Fillup[],
  batteryKwh: number | null,
): { km: number; cost: number | null } {
  let km = 0
  let perKm: number | null = null
  for (const energy of ['fuel', 'electric'] as const) {
    const periods = consumptionSeries(fillups, energy, batteryKwh)
    const energyKm = periods.reduce((s, p) => s + p.km, 0)
    if (energyKm === 0) continue
    km = Math.max(km, energyKm)
    const price = averageUnitPrice(fillups, energy)
    if (price != null)
      perKm = (perKm ?? 0) + (periods.reduce((s, p) => s + p.liters, 0) * price) / energyKm
  }
  return { km, cost: perKm != null ? perKm * km : null }
}

/** `vehicles` donne la capacité des batteries, utile aux charges partielles */
export function summarize(
  fillups: Fillup[],
  vehicles: Pick<Vehicle, 'id' | 'battery_kwh'>[] = [],
): Summary {
  const real = fillups.filter((f) => !f.is_draft)
  const totalSpent = real.reduce((s, f) => s + (f.total_price ?? 0), 0)
  // Les consommations se calculent véhicule par véhicule : enchaîner les
  // odomètres de véhicules différents fabriquerait des distances fictives.
  const byVehicle = new Map<string, Fillup[]>()
  for (const f of fillups) {
    const group = byVehicle.get(f.vehicle_id)
    if (group) group.push(f)
    else byVehicle.set(f.vehicle_id, [f])
  }

  const batteryOf = (id: string) => vehicles.find((v) => v.id === id)?.battery_kwh ?? null
  const perVehicle = [...byVehicle].map(([id, group]) => vehicleCost(group, batteryOf(id)))

  const forEnergy = (energy: Energy) => {
    const units = real
      .filter((f) => f.energy === energy)
      .reduce((s, f) => s + (f.liters ?? 0), 0)
    const conso = [...byVehicle].flatMap(([id, g]) => consumptionSeries(g, energy, batteryOf(id)))
    const km = conso.reduce((s, p) => s + p.km, 0)
    const trackedUnits = conso.reduce((s, p) => s + p.liters, 0)
    return {
      units,
      unitPrice: averageUnitPrice(real, energy),
      per100: km > 0 ? (trackedUnits / km) * 100 : null,
    }
  }

  const fuel = forEnergy('fuel')
  const elec = forEnergy('electric')

  // Plusieurs véhicules : coûts et kilomètres réunis, jamais des €/km additionnés
  const priced = perVehicle.filter((v) => v.cost != null)
  const pricedKm = priced.reduce((s, v) => s + v.km, 0)
  const costPerKm =
    pricedKm > 0 ? priced.reduce((s, v) => s + (v.cost ?? 0), 0) / pricedKm : null

  return {
    count: real.length,
    totalSpent,
    totalLiters: fuel.units,
    totalKwh: elec.units,
    avgPricePerLiter: fuel.unitPrice,
    avgPricePerKwh: elec.unitPrice,
    avgConso: fuel.per100,
    avgConsoElec: elec.per100,
    costPerKm,
    trackedKm: perVehicle.reduce((s, v) => s + v.km, 0),
  }
}

/** Moyenne mobile (fenêtre glissante, fenêtres partielles en début de série) */
export function movingAverage(values: number[], window = 5): number[] {
  return values.map((_, i) => {
    const slice = values.slice(Math.max(0, i - window + 1), i + 1)
    return slice.reduce((s, v) => s + v, 0) / slice.length
  })
}
