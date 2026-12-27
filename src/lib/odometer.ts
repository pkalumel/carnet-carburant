import type { Energy, Fillup } from './types'

/**
 * Repères du compteur pendant la saisie. Aucun n'est enregistré tout seul :
 * le champ reste vide tant que l'utilisateur n'a rien saisi ni touché, pour
 * qu'une estimation ne passe jamais pour un relevé.
 */
export interface OdometerHints {
  /** plus haut relevé connu avant la saisie : référence des garde-fous */
  lastOdo: number | null
  /** compteur du même arrêt (l'autre énergie vient d'être saisie) : exact */
  sameStopOdo: number | null
  /** dernier relevé + trajet habituel : une estimation, à corriger */
  usualOdo: number | null
}

/** Au-delà, la voiture a pu rouler entre la recharge et le plein */
const SAME_STOP_MS = 2 * 60 * 60 * 1000

export function odometerHints(
  fillups: Fillup[],
  entry: { vehicleId: string; energy: Energy; at: string; excludeId?: string | null },
): OdometerHints {
  const at = new Date(entry.at).getTime()
  const readings = fillups
    .filter(
      (f) =>
        f.vehicle_id === entry.vehicleId &&
        !f.is_draft &&
        f.odometer_km != null &&
        f.id !== entry.excludeId,
    )
    .map((f) => ({ t: new Date(f.filled_at).getTime(), km: f.odometer_km as number, energy: f.energy }))
    // « <= » : la date saisie est à la minute, une recharge et un plein
    // enregistrés dans la même minute sont bien au même arrêt
    .filter((r) => !Number.isFinite(at) || r.t <= at)
    .sort((a, b) => a.t - b.t)

  const latest = readings.at(-1)
  if (!latest) return { lastOdo: null, sameStopOdo: null, usualOdo: null }
  const lastOdo = Math.max(...readings.map((r) => r.km))

  if (latest.energy !== entry.energy && at - latest.t <= SAME_STOP_MS)
    return { lastOdo, sameStopOdo: latest.km, usualOdo: null }

  // Trajet habituel : médiane des 6 dernières distances entre deux relevés
  const distances = readings
    .slice(1)
    .map((r, i) => r.km - readings[i].km)
    .filter((d) => d > 0)
    .slice(-6)
    .sort((a, b) => a - b)
  const usual = distances[Math.floor(distances.length / 2)]
  return { lastOdo, sameStopOdo: null, usualOdo: usual != null ? lastOdo + usual : null }
}
