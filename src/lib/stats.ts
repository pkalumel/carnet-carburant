import type { Energy, Expense, Fillup } from './types'

export interface ConsoPoint {
  date: string // ISO du plein complet qui clôt la période
  per100: number // L/100 km (ou kWh/100 km pour l'électrique)
  km: number // distance parcourue sur la période
  liters: number // litres, ou kWh pour l'électrique
}

/**
 * Consommations entre pleins complets successifs munis d'un kilométrage,
 * pour une énergie donnée (carburant ou recharges électriques).
 * Les litres/kWh des appoints partiels intermédiaires sont comptés dans la période.
 */
export function consumptionSeries(fillups: Fillup[], energy: Energy = 'fuel'): ConsoPoint[] {
  const chrono = fillups
    .filter((f) => !f.is_draft && f.energy === energy)
    .sort((a, b) => new Date(a.filled_at).getTime() - new Date(b.filled_at).getTime())

  const points: ConsoPoint[] = []
  let lastFullOdo: number | null = null
  let liters = 0
  for (const f of chrono) {
    liters += f.liters ?? 0
    if (f.is_full && f.odometer_km != null) {
      if (lastFullOdo != null && f.odometer_km > lastFullOdo && liters > 0) {
        const km = f.odometer_km - lastFullOdo
        points.push({
          date: f.filled_at,
          per100: (liters / km) * 100,
          km,
          liters,
        })
      }
      lastFullOdo = f.odometer_km
      liters = 0
    }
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
function vehicleCost(fillups: Fillup[]): { km: number; cost: number | null } {
  let km = 0
  let perKm: number | null = null
  for (const energy of ['fuel', 'electric'] as const) {
    const periods = consumptionSeries(fillups, energy)
    const energyKm = periods.reduce((s, p) => s + p.km, 0)
    if (energyKm === 0) continue
    km = Math.max(km, energyKm)
    const price = averageUnitPrice(fillups, energy)
    if (price != null)
      perKm = (perKm ?? 0) + (periods.reduce((s, p) => s + p.liters, 0) * price) / energyKm
  }
  return { km, cost: perKm != null ? perKm * km : null }
}

export function summarize(fillups: Fillup[]): Summary {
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

  const perVehicle = [...byVehicle.values()].map(vehicleCost)

  const forEnergy = (energy: Energy) => {
    const units = real
      .filter((f) => f.energy === energy)
      .reduce((s, f) => s + (f.liters ?? 0), 0)
    const conso = [...byVehicle.values()].flatMap((g) => consumptionSeries(g, energy))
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
