import { describe, expect, it } from 'vitest'
import { consumptionSeries, summarize } from './stats'
import { fillup } from './testFillup'

const J1 = '2026-01-01T10:00:00Z'
const J5 = '2026-01-05T10:00:00Z'
const J10 = '2026-01-10T10:00:00Z'

/** Essence : 60 L à 1,75 € sur 1 000 km, soit 10,5 c€/km */
const essence = [
  fillup({ vehicle_id: 'A', filled_at: J1, odometer_km: 1000, liters: 40, total_price: 70 }),
  fillup({ vehicle_id: 'A', filled_at: J10, odometer_km: 2000, liters: 60, total_price: 105 }),
]
/** Électrique : 180 kWh à 0,30 € sur `km` kilomètres */
const electrique = (vehicle_id: string, km: number) => [
  fillup({ vehicle_id, energy: 'electric', filled_at: J1, odometer_km: 1000, liters: 50, total_price: 15 }),
  fillup({ vehicle_id, energy: 'electric', filled_at: J10, odometer_km: 1000 + km, liters: 180, total_price: 54 }),
]

describe('coût au km', () => {
  it('se calcule sur les kilomètres du véhicule', () => {
    expect(summarize(essence).costPerKm).toBeCloseTo(0.105)
    expect(summarize(electrique('B', 1000)).costPerKm).toBeCloseTo(0.054)
  })

  it('réunit les coûts et les kilomètres de véhicules différents, sans additionner les €/km', () => {
    const s = summarize([...essence, ...electrique('B', 1000)])
    expect(s.costPerKm).toBeCloseTo((105 + 54) / 2000)
    expect(s.trackedKm).toBe(2000)
  })

  it('pèse chaque véhicule selon la distance parcourue', () => {
    const s = summarize([...essence, ...electrique('B', 3000)])
    expect(s.costPerKm).toBeCloseTo((105 + 54) / 4000)
  })

  it('additionne les deux énergies d’un hybride : ce sont les mêmes kilomètres', () => {
    const s = summarize([...essence, ...electrique('A', 1000)])
    expect(s.costPerKm).toBeCloseTo(0.159)
    expect(s.trackedKm).toBe(1000)
  })

  it('ignore un véhicule sans prix au lieu de compter ses kilomètres comme gratuits', () => {
    const sansPrix = electrique('B', 1000).map((f) => ({ ...f, total_price: null }))
    expect(summarize([...essence, ...sansPrix]).costPerKm).toBeCloseTo(0.105)
  })

  it('reste inconnu sans deux relevés', () => {
    expect(summarize([essence[0]]).costPerKm).toBeNull()
  })
})

describe('prix moyen', () => {
  const recharge = { energy: 'electric', liters: 20 } as const

  it('écarte les recharges dont le prix est inconnu', () => {
    const s = summarize([
      fillup({ ...recharge, total_price: 10 }),
      fillup({ ...recharge, liters_estimated: true }),
    ])
    expect(s.avgPricePerKwh).toBeCloseTo(0.5)
    expect(s.totalKwh).toBe(40)
  })

  it('compte une recharge gratuite', () => {
    const s = summarize([
      fillup({ ...recharge, total_price: 10 }),
      fillup({ ...recharge, total_price: 0 }),
    ])
    expect(s.avgPricePerKwh).toBeCloseTo(0.25)
  })
})

describe('consommation', () => {
  it('compte les pleins partiels dans la période', () => {
    const points = consumptionSeries([
      fillup({ filled_at: J1, odometer_km: 1000, liters: 40 }),
      fillup({ filled_at: J5, liters: 20, is_full: false }),
      fillup({ filled_at: J10, odometer_km: 2000, liters: 40 }),
    ])
    expect(points).toHaveLength(1)
    expect(points[0]).toMatchObject({ km: 1000, liters: 60, per100: 6 })
  })

  it('attend le relevé suivant quand un plein n’a pas de compteur', () => {
    const points = consumptionSeries([
      fillup({ filled_at: J1, odometer_km: 1000, liters: 40 }),
      fillup({ filled_at: J5, liters: 30 }),
      fillup({ filled_at: J10, odometer_km: 2000, liters: 30 }),
    ])
    expect(points).toHaveLength(1)
    expect(points[0].per100).toBeCloseTo(6)
  })
})
