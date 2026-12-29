import { describe, expect, it } from 'vitest'
import { checkFillup, type PlausibilityInput } from './plausibility'
import { fillup } from './testFillup'

const recharge = fillup({ energy: 'electric', filled_at: '2026-03-20T10:00:00Z', odometer_km: 11_500 })

/** Avertissements d'un plein de 30 L saisi 5 minutes après la recharge */
const check = (o: Partial<PlausibilityInput> = {}) =>
  checkFillup({
    vehicleId: 'A',
    energy: 'fuel',
    odometerKm: 11_500,
    volume: 30,
    unitPrice: 1.7,
    batteryKwh: null,
    beforePct: null,
    afterPct: null,
    missedBefore: false,
    biEnergy: true,
    filledAt: '2026-03-20T10:05:00Z',
    fillups: [recharge],
    lastOdo: 11_500,
    ...o,
  })
const warnings = (o: Partial<PlausibilityInput> = {}) => check(o).map((w) => w.id)

describe('garde-fous', () => {
  it('ne signale rien pour un plein juste après une recharge, au même compteur', () => {
    expect(warnings()).toEqual([])
  })

  it('signale le même compteur saisi deux fois pour la même énergie', () => {
    expect(warnings({ energy: 'electric', volume: 10, unitPrice: 0.3 })).toEqual(['odo-baisse', 'doublon'])
  })

  it('signale un compteur en baisse et un prix inhabituel', () => {
    expect(warnings({ odometerKm: 11_400, unitPrice: 17 })).toEqual(['odo-baisse', 'prix-inhabituel'])
  })

  it('tolère les pertes de recharge mais pas une faute de frappe', () => {
    const borne = { energy: 'electric', odometerKm: 11_900, unitPrice: 0.69, batteryKwh: 19.7, filledAt: '2026-03-25T10:00:00Z' } as const
    expect(warnings({ ...borne, volume: 21.44 })).toEqual([])
    expect(warnings({ ...borne, volume: 214.4 })).toEqual(['kwh-capacite'])
  })

  describe('consommation inhabituelle', () => {
    // 6,5 L/100 tous les 600 km
    const pleins = [10_000, 10_600, 11_200].map((km, i) =>
      fillup({ filled_at: `2026-0${i + 1}-01T10:00:00Z`, odometer_km: km, liters: 39 }),
    )
    const plein = { biEnergy: false, fillups: pleins, lastOdo: 11_200, filledAt: '2026-04-01T10:00:00Z' }
    const conso = (o: Partial<PlausibilityInput>) => check({ ...plein, ...o }).find((w) => w.id === 'conso-inhabituelle')

    it('propose le plein oublié quand la consommation est trop basse, puis se tait', () => {
      expect(conso({ odometerKm: 11_800, volume: 39 })).toBeUndefined()
      expect(conso({ odometerKm: 12_400, volume: 39 })).toMatchObject({ maybeMissed: true })
      expect(conso({ odometerKm: 12_400, volume: 39, missedBefore: true })).toBeUndefined()
    })

    it('ne parle pas d’oubli quand elle est trop haute', () => {
      expect(conso({ odometerKm: 11_400, volume: 39 })).toMatchObject({ maybeMissed: false })
    })

    it('compte le plein partiel saisi juste avant', () => {
      const partiel = fillup({ filled_at: '2026-03-15T10:00:00Z', odometer_km: 11_600, liters: 26, is_full: false })
      expect(conso({ fillups: [...pleins, partiel], lastOdo: 11_600, odometerKm: 11_800, volume: 13 })).toBeUndefined()
    })

    it('tient compte des % de batterie d’une charge partielle', () => {
      const charge = (m: number, km: number, before: number, after: number) =>
        fillup({
          energy: 'electric', filled_at: `2026-0${m}-01T10:00:00Z`, odometer_km: km, is_full: false,
          liters: (80 * (after - before)) / 100, battery_before_pct: before, battery_after_pct: after,
        })
      const o = {
        energy: 'electric', unitPrice: null, batteryKwh: 80, lastOdo: 1160,
        fillups: [charge(1, 1000, 40, 80), charge(2, 1160, 40, 80)],
      } satisfies Partial<PlausibilityInput>
      // 160 km à 20 kWh/100, mais chargé jusqu'à 100 %
      expect(conso({ ...o, odometerKm: 1320, volume: 48, beforePct: 40, afterPct: 100 })).toBeUndefined()
    })
  })
})
