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

  describe('saisie manquante', () => {
    const J15 = '2026-01-15T10:00:00Z'
    // 6,5 L/100 tous les 600 km ; le plein à 11 200 km manque
    const a = fillup({ filled_at: J1, odometer_km: 10_000, liters: 40 })
    const b = fillup({ filled_at: J5, odometer_km: 10_600, liters: 39 })
    const d = fillup({ filled_at: J15, odometer_km: 11_800, liters: 39 })

    it('ne calcule pas la période d’un plein oublié, puis repart de la saisie qui le signale', () => {
      const e = fillup({ filled_at: '2026-01-20T10:00:00Z', odometer_km: 12_400, liters: 39 })
      const points = consumptionSeries([a, b, { ...d, missed_before: true }, e])
      expect(points.map((p) => [p.km, p.per100])).toEqual([[600, 6.5], [600, 6.5]])
      expect(summarize([a, b, { ...d, missed_before: true }, e]).avgConso).toBeCloseTo(6.5)
    })

    it('attend les chiffres d’un plein pris en photo, puis calcule', () => {
      const photo = fillup({ filled_at: J10, is_draft: true })
      expect(consumptionSeries([a, b, photo, d])).toHaveLength(1)
      const complete = fillup({ filled_at: J10, odometer_km: 11_200, liters: 39 })
      expect(consumptionSeries([a, b, complete, d]).map((p) => p.per100)).toEqual([6.5, 6.5, 6.5])
    })

    it('garde l’oubli en mémoire jusqu’au prochain plein complet', () => {
      const appoint = fillup({ filled_at: J10, odometer_km: 11_300, liters: 10, is_full: false, missed_before: true })
      expect(consumptionSeries([a, b, appoint, d])).toHaveLength(1)
    })

    it('ne laisse pas un oubli de carburant effacer la conso électrique', () => {
      const s = summarize([...electrique('A', 1000), a, { ...d, missed_before: true }])
      expect(s.avgConso).toBeNull()
      expect(s.avgConsoElec).toBeCloseTo(18)
    })
  })

  describe('charges partielles', () => {
    /** Batterie de 80 kWh, voiture à 20 kWh/100 : 1 % vaut 4 km */
    const charge = (day: number, km: number, before: number | null, after: number | null, full = false) =>
      fillup({
        energy: 'electric', filled_at: `2026-02-${String(day).padStart(2, '0')}T10:00:00Z`, odometer_km: km,
        liters: before != null && after != null ? (80 * (after - before)) / 100 : 32, is_full: full,
        battery_before_pct: before, battery_after_pct: after,
      })
    const per100 = (list: ReturnType<typeof charge>[], kwh: number | null = 80) =>
      consumptionSeries(list, 'electric', kwh).map((p) => Math.round(p.per100 * 100) / 100)

    it('se calculent avec le % après, sans jamais charger à 100 %', () => {
      expect(per100([charge(1, 1000, 40, 80), charge(2, 1160, 40, 80), charge(3, 1320, 40, 80)])).toEqual([20, 20])
    })

    it('restent justes quand la limite de charge change', () => {
      const list = [charge(1, 1000, 40, 80), charge(2, 1160, 40, 100), charge(3, 1400, 40, 60), charge(4, 1480, 40, 80)]
      expect(per100(list)).toEqual([20, 20, 20])
      // même notées « complètes », les % l'emportent
      expect(per100(list.map((f) => ({ ...f, is_full: true })))).toEqual([20, 20, 20])
    })

    it('se mêlent aux charges complètes sans niveau noté, comptées à 100 %', () => {
      const pleine = fillup({ energy: 'electric', filled_at: '2026-02-02T10:00:00Z', odometer_km: 1160, liters: 48 })
      expect(per100([charge(1, 1000, 40, 80), pleine, charge(3, 1320, 60, 80)])).toEqual([20, 20])
    })

    it('attendent une charge complète sans capacité de batterie', () => {
      const list = [charge(1, 1000, 40, 80), charge(2, 1160, 40, 80)]
      expect(per100(list, null)).toEqual([])
      expect(per100(list.map((f) => ({ ...f, is_full: true })), null)).toEqual([20])
    })

    it('révèlent une recharge oubliée quand la batterie est remontée toute seule', () => {
      expect(per100([charge(1, 1000, 40, 80), charge(2, 1400, 90, 100), charge(3, 1480, 80, 100)])).toEqual([20])
      // un ou deux points d'écart restent un arrondi du tableau de bord
      expect(per100([charge(1, 1000, 40, 80), charge(2, 1008, 81, 100), charge(3, 1240, 41, 80)])).toHaveLength(1)
    })

    it('prolongent la période quand les arrondis donneraient une conso nulle', () => {
      const list = [charge(1, 1000, 40, 80), charge(2, 1002, 80, 81), charge(3, 1160, 41, 80)]
      expect(consumptionSeries(list, 'electric', 80)).toMatchObject([{ km: 160 }])
    })

    it('comptent dans les résumés avec la capacité du véhicule', () => {
      const list = [charge(1, 1000, 40, 80), charge(2, 1160, 40, 80)].map((f) => ({ ...f, total_price: 8 }))
      expect(summarize(list, [{ id: 'A', battery_kwh: 80 }])).toMatchObject({ avgConsoElec: 20, costPerKm: 0.05 })
      expect(summarize(list).avgConsoElec).toBeNull()
    })
  })
})
