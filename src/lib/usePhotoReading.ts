import { useEffect, useRef, useState } from 'react'
import type { EntryState } from '../components/EntryFields'
import { fillFrom, photoReadingOn, readPhotoOnce, type ReadNote, type ReadOutcome } from './photoReading'
import type { Energy, Fillup } from './types'

export interface PhotoSource {
  key: string
  load: () => Promise<Blob | null>
}

interface Entry {
  entry: EntryState
  energy: Energy
  vehicleId: string
  fillups: Fillup[]
}

/** Dernier prix unitaire payé avec ce véhicule pour cette énergie */
function usualUnitPrice({ fillups, vehicleId, energy }: Entry): number | null {
  const priced = fillups.filter(
    (f) =>
      f.vehicle_id === vehicleId && f.energy === energy && !f.is_draft && !f.liters_estimated && f.price_per_liter,
  )
  priced.sort((a, b) => b.filled_at.localeCompare(a.filled_at))
  return priced[0]?.price_per_liter ?? null
}

/**
 * Lit la photo de la saisie ouverte et remplit ses champs vides. Ne lit rien
 * si les chiffres sont déjà là, ou pour une recharge en % à domicile.
 */
export function usePhotoReading(source: PhotoSource | null, context: Entry): ReadNote | null {
  const { entry, energy, vehicleId } = context
  const [state, setState] = useState<{ id: string; outcome: ReadOutcome | 'reading' | 'download' } | null>(null)
  const key = source?.key ?? null
  const id = `${key}|${energy}`
  const metered = entry.mode !== 'home'

  // Valeurs du rendu courant, lues par les effets sans les relancer
  const latest = useRef({ source, context })
  useEffect(() => {
    latest.current = { source, context }
  })

  useEffect(() => {
    const { source: photo, context: now } = latest.current
    const filled = now.entry.triangle.volume !== '' && now.entry.triangle.total !== ''
    if (!key || !photo || !metered || filled || !photoReadingOn()) return
    let alive = true
    setState({ id, outcome: 'reading' })
    void readPhotoOnce({
      ...photo,
      energy,
      usualUnit: usualUnitPrice(now),
      onDownload: () => alive && setState({ id, outcome: 'download' }),
    }).then((outcome) => {
      if (alive) setState({ id, outcome })
    })
    return () => {
      alive = false
    }
  }, [id, key, energy, metered])

  const outcome = state && state.id === id && metered ? state.outcome : null
  const figures = outcome === 'reading' || outcome === 'download' ? null : outcome

  // Une fois par lecture, puis à chaque changement de véhicule (qui vide les
  // champs) ; un champ vidé à la main reste vide.
  useEffect(() => {
    if (!figures) return
    const { volume, total } = fillFrom(figures, energy)
    if (volume != null || total != null) latest.current.context.entry.fillFromPhoto(volume, total)
  }, [figures, energy, vehicleId])

  if (!outcome) return null
  if (outcome === 'reading') return { kind: 'info', text: 'Lecture de la photo…' }
  if (outcome === 'download')
    return { kind: 'info', text: 'Première lecture : téléchargement du lecteur (15 Mo, une seule fois)…' }
  return fillFrom(outcome, energy).note
}
