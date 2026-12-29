import type { Fillup } from './types'

let n = 0

/** Plein complet de test : seules les valeurs utiles au cas sont à préciser */
export function fillup(o: Partial<Fillup> = {}): Fillup {
  const liters = o.liters ?? null
  const total = o.total_price ?? null
  return {
    id: `f${++n}`,
    vehicle_id: 'A',
    filled_at: '2026-01-01T10:00:00Z',
    energy: 'fuel',
    odometer_km: null,
    liters,
    total_price: total,
    price_per_liter: liters != null && total != null ? total / liters : null,
    is_full: true,
    is_draft: false,
    battery_before_pct: null,
    battery_after_pct: null,
    liters_estimated: false,
    missed_before: false,
    photo_path: null,
    notes: null,
    lat: null,
    lng: null,
    place: null,
    created_by: null,
    created_by_email: null,
    created_at: '2026-01-01T10:00:00Z',
    ...o,
  }
}
