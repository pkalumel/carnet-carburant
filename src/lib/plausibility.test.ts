import { describe, expect, it } from 'vitest'
import { checkFillup, type PlausibilityInput } from './plausibility'
import { fillup } from './testFillup'

const recharge = fillup({ energy: 'electric', filled_at: '2026-03-20T10:00:00Z', odometer_km: 11_500 })

/** Avertissements d'un plein de 30 L saisi 5 minutes après la recharge */
const warnings = (o: Partial<PlausibilityInput> = {}) =>
  checkFillup({
    vehicleId: 'A',
    energy: 'fuel',
    odometerKm: 11_500,
    volume: 30,
    unitPrice: 1.7,
    batteryKwh: null,
    biEnergy: true,
    filledAt: '2026-03-20T10:05:00Z',
    fillups: [recharge],
    lastOdo: 11_500,
    ...o,
  }).map((w) => w.id)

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
})
