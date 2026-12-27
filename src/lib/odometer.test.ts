import { describe, expect, it } from 'vitest'
import { odometerHints } from './odometer'
import { fillup } from './testFillup'

const pleins = [
  fillup({ filled_at: '2026-01-01T10:00:00Z', odometer_km: 10_000 }),
  fillup({ filled_at: '2026-02-01T10:00:00Z', odometer_km: 10_600 }),
  fillup({ filled_at: '2026-03-01T10:00:00Z', odometer_km: 11_200 }),
]
const recharge = fillup({
  energy: 'electric',
  filled_at: '2026-03-20T10:00:00Z',
  odometer_km: 11_500,
})
const entry = (at: string, energy: 'fuel' | 'electric' = 'fuel') => ({ vehicleId: 'A', energy, at })

describe('repères du compteur', () => {
  it('propose le dernier relevé et le trajet habituel comme estimation', () => {
    expect(odometerHints(pleins, entry('2026-04-01T10:00:00Z'))).toEqual({
      lastOdo: 11_200,
      sameStopOdo: null,
      usualOdo: 11_800,
    })
  })

  it('reprend le relevé tel quel pour un plein juste après une recharge', () => {
    expect(odometerHints([...pleins, recharge], entry('2026-03-20T10:20:00Z'))).toEqual({
      lastOdo: 11_500,
      sameStopOdo: 11_500,
      usualOdo: null,
    })
  })

  it('reconnaît le même arrêt dans la même minute', () => {
    const hints = odometerHints([...pleins, recharge], entry('2026-03-20T10:00:00Z'))
    expect(hints.sameStopOdo).toBe(11_500)
  })

  it('ne parle plus du même arrêt après deux heures', () => {
    const hints = odometerHints([...pleins, recharge], entry('2026-03-20T12:01:00Z'))
    expect(hints.sameStopOdo).toBeNull()
    expect(hints.usualOdo).toBe(12_100)
  })

  it('ne parle pas du même arrêt pour deux saisies de la même énergie', () => {
    const hints = odometerHints([...pleins, recharge], entry('2026-03-20T10:20:00Z', 'electric'))
    expect(hints.sameStopOdo).toBeNull()
  })

  it('ignore les autres véhicules, les brouillons, le futur et la saisie éditée', () => {
    const bruit = [
      fillup({ vehicle_id: 'B', filled_at: '2026-03-02T10:00:00Z', odometer_km: 90_000 }),
      fillup({ is_draft: true, filled_at: '2026-03-03T10:00:00Z', odometer_km: 80_000 }),
      fillup({ filled_at: '2026-06-01T10:00:00Z', odometer_km: 70_000 }),
      fillup({ id: 'édité', filled_at: '2026-03-04T10:00:00Z', odometer_km: 60_000 }),
    ]
    const hints = odometerHints([...pleins, ...bruit], {
      ...entry('2026-04-01T10:00:00Z'),
      excludeId: 'édité',
    })
    expect(hints.lastOdo).toBe(11_200)
  })

  it('ne propose rien sans relevé, ni d’estimation avec un seul', () => {
    const vide = { lastOdo: null, sameStopOdo: null, usualOdo: null }
    expect(odometerHints([], entry('2026-04-01T10:00:00Z'))).toEqual(vide)
    expect(odometerHints([pleins[0]], entry('2026-04-01T10:00:00Z')).usualOdo).toBeNull()
  })
})
