import type { Energy } from '../lib/types'

export type EntryKind = Energy | 'expense'

/** Ce qu'on enregistre : plein, recharge (selon le véhicule) ou autre dépense */
export default function KindPicker({
  energies, value, onChange,
}: {
  energies: Energy[]
  value: EntryKind
  onChange: (kind: EntryKind) => void
}) {
  const kinds = [
    { key: 'fuel' as const, label: 'Carburant' },
    { key: 'electric' as const, label: 'Recharge' },
    { key: 'expense' as const, label: 'Dépense' },
  ].filter((k) => k.key === 'expense' || energies.includes(k.key))
  return (
    <div className="field">
      <span className="lbl">Type</span>
      {/* largeurs égales : les trois choix restent visibles sur un petit écran */}
      <div className="seg entry-kind">
        {kinds.map(({ key, label }) => (
          <button
            type="button"
            key={key}
            className={value === key ? 'active' : ''}
            aria-pressed={value === key}
            onClick={() => onChange(key)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
