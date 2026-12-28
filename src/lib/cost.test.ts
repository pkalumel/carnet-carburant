import { describe, expect, it } from 'vitest'
import { carCost, sumCosts } from './cost'
import { fillup } from './testFillup'
import type { Expense, Purchase } from './types'

let n = 0
const expense = (o: Partial<Expense> = {}): Expense => ({
  id: `e${++n}`, vehicle_id: 'A', spent_on: '2026-01-01', category: 'maintenance', amount: 100,
  spread_months: null, odometer_km: null, notes: null, photo_path: null, created_by: null,
  created_by_email: null, created_at: '2026-01-01T10:00:00Z', ...o,
})
const purchase = (o: Partial<Purchase> = {}): Purchase => ({
  vehicle_id: 'A', price: 20000, bought_on: '2026-01-01', resale_value: 12700, resale_on: '2028-01-01', ...o,
})
const at = (day: string) => new Date(`${day}T15:00:00`)
const share = (c: ReturnType<typeof carCost>, key: string) =>
  c?.shares.find((s) => s.key === key)?.amount ?? 0

describe('coût d’une voiture', () => {
  it('ne dit rien sans saisie', () => {
    expect(carCost({ fillups: [], expenses: [], purchase: purchase() }, null)).toBeNull()
    expect(carCost({ fillups: [fillup({ is_draft: true })], expenses: [] }, null)).toBeNull()
  })

  it('étale une dépense annuelle : 600 € pèsent 150 € sur trois mois', () => {
    const data = { fillups: [], expenses: [expense({ category: 'insurance', amount: 600, spread_months: 12 })] }
    // du 1er janvier au 31 décembre : tout ; sur un quart d'année : un quart
    expect(carCost(data, null, at('2026-12-31'))?.total).toBeCloseTo(600)
    expect(carCost(data, at('2026-07-01'), at('2026-09-30'))?.total).toBeCloseTo((600 * 92) / 365)
  })

  it('compte une assurance payée avant la période, plus une fois ses mois écoulés', () => {
    const data = { fillups: [], expenses: [expense({ amount: 1200, spread_months: 12 })] }
    expect(carCost(data, at('2026-11-01'), at('2027-01-31'))?.total).toBeCloseTo((1200 * 61) / 365)
    expect(carCost(data, at('2027-02-01'), at('2027-04-30'))?.total).toBe(0)
  })

  it('compte une dépense ponctuelle en entier, le jour du paiement', () => {
    const data = { fillups: [], expenses: [expense({ spent_on: '2026-03-10', category: 'tires', amount: 480 })] }
    expect(share(carCost(data, null, at('2026-03-10')), 'tires')).toBe(480)
    // la première saisie est postérieure au début demandé
    expect(carCost(data, at('2026-04-01'), at('2026-06-30'))?.total).toBe(0)
  })

  it('répartit la perte de valeur entre l’achat et la revente, puis s’arrête', () => {
    // 7 300 € de perte sur 730 jours = 10 € par jour
    const data = { fillups: [], expenses: [expense({ amount: 1 })], purchase: purchase() }
    expect(share(carCost(data, null, at('2026-04-10')), 'purchase')).toBeCloseTo(1000)
    const later = carCost(data, null, at('2030-01-01'))
    expect(share(later, 'purchase')).toBeCloseTo(7300)
    expect(later?.resalePassed).toBe(true)
  })

  it('divise par la durée réellement saisie, pas par la période demandée', () => {
    const data = {
      fillups: [fillup({ filled_at: '2026-09-01T10:00:00Z', total_price: 60 }),
        fillup({ filled_at: '2026-10-15T10:00:00Z', total_price: 60 })],
      expenses: [],
    }
    const c = carCost(data, at('2026-01-01'), at('2026-10-31'))
    expect(c?.perMonth).toBeCloseTo((120 / 61) * (365.25 / 12))
  })

  it('n’annonce pas de coût par mois avant trente jours', () => {
    const data = { fillups: [fillup({ filled_at: '2026-01-01T10:00:00Z', total_price: 60 })], expenses: [] }
    expect(carCost(data, null, at('2026-01-15'))?.perMonth).toBeNull()
    expect(carCost(data, null, at('2026-01-30'))?.perMonth).not.toBeNull()
  })

  it('calcule le coût au km tout compris, compteur des dépenses inclus', () => {
    const data = {
      fillups: [fillup({ filled_at: '2026-01-01T10:00:00Z', odometer_km: 10000, total_price: 100 })],
      expenses: [expense({ spent_on: '2026-04-10', amount: 300, odometer_km: 11980 })],
    }
    // 1 980 km en 99 jours = 20 km par jour, sur 100 jours
    const c = carCost(data, null, at('2026-04-10'))
    expect(c?.km).toBeCloseTo(2000)
    expect(c?.perKm).toBeCloseTo(0.2)
  })

  it('ne donne pas de coût au km si le compteur recule ou manque', () => {
    const data = (km: number | null) => ({
      fillups: [fillup({ filled_at: '2026-01-01T10:00:00Z', odometer_km: 10000, total_price: 100 }),
        fillup({ filled_at: '2026-04-01T10:00:00Z', odometer_km: km, total_price: 100 })],
      expenses: [],
    })
    expect(carCost(data(9000), null, at('2026-04-10'))?.perKm).toBeNull()
    expect(carCost(data(null), null, at('2026-04-10'))?.perKm).toBeNull()
  })

  it('signale que l’énergie manque avant le premier plein', () => {
    const data = {
      fillups: [fillup({ filled_at: '2026-08-12T10:00:00Z', total_price: 60 })],
      expenses: [expense({ spent_on: '2026-01-10' })],
    }
    expect(carCost(data, null, at('2026-12-01'))?.energySince?.getMonth()).toBe(7)
    expect(carCost(data, at('2026-08-20'), at('2026-12-01'))?.energySince).toBeNull()
  })

  it('additionne les coûts mensuels de véhicules suivis sur des durées différentes', () => {
    const a = carCost({ fillups: [], expenses: [expense({ amount: 365, spread_months: 12 })] }, null, at('2026-12-31'))!
    const b = carCost({ fillups: [], expenses: [expense({ spent_on: '2026-11-01', amount: 122 })] }, null, at('2026-12-31'))!
    const both = sumCosts([a, b])!
    expect(both.total).toBeCloseTo(487)
    expect(both.perMonth).toBeCloseTo((1 + 2) * (365.25 / 12))
    expect(sumCosts([])).toBeNull()
  })
})
