import { useEffect, useRef, useState, type FormEvent } from 'react'
import { saveExpense, updateExpense } from '../lib/db'
import { EXPENSE_CATEGORIES, dayToDate, spreadLabel, toDay } from '../lib/expenses'
import { fmtEur, fmtKm, parseDecimal } from '../lib/format'
import { downscalePhoto } from '../lib/image'
import { odometerHints } from '../lib/odometer'
import type { SaveStatus } from '../lib/sync'
import { energiesFor, type Energy, type Expense, type ExpenseCategory, type Fillup, type Vehicle } from '../lib/types'
import { usePhoto } from '../lib/usePhoto'
import KindPicker from './KindPicker'
import { AttachIcon, SaveIcon, TrashIcon, XIcon } from './icons'

interface Props {
  vehicles: Vehicle[]
  fillups: Fillup[]
  defaultVehicleId: string
  userEmail: string | null
  /** dépense à modifier ; absente = nouvelle dépense */
  initial?: Expense
  onClose: () => void
  onSaved: (saved: { id: string; status: SaveStatus }) => void
  /** revenir à la saisie d'un plein ou d'une recharge (création seulement) */
  onFillup?: (energy: Energy, vehicleId: string) => void
  onDelete?: (e: Expense) => void
  showToast: (msg: string, kind?: 'ok' | 'err') => void
}

const SPREADS = [null, 3, 6, 12, 24]

export default function ExpenseForm({
  vehicles, fillups, defaultVehicleId, userEmail, initial, onClose, onSaved, onFillup, onDelete, showToast,
}: Props) {
  const [vehicleId, setVehicleId] = useState(initial?.vehicle_id ?? defaultVehicleId)
  const [category, setCategory] = useState<ExpenseCategory | null>(initial?.category ?? null)
  const [amountStr, setAmount] = useState(initial ? String(initial.amount).replace('.', ',') : '')
  const [day, setDay] = useState(initial?.spent_on ?? toDay(new Date()))
  // undefined = pas encore choisi : la catégorie propose
  const [spreadChoice, setSpread] = useState<number | null | undefined>(initial?.spread_months)
  const [odo, setOdo] = useState(initial?.odometer_km != null ? String(initial.odometer_km) : '')
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [photo, setPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<{ category?: string; amount?: string }>({})
  const amountInput = useRef<HTMLInputElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)

  const savedUrl = usePhoto({ photo_path: initial?.photo_path ?? null, localPhoto: initial?.localPhoto })
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!photo) return setPhotoUrl(null)
    const url = URL.createObjectURL(photo)
    setPhotoUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])

  const vehicle = vehicles.find((v) => v.id === vehicleId)
  const amount = parseDecimal(amountStr.replace(/\s/g, ''))
  const proposed = EXPENSE_CATEGORIES.find((c) => c.key === category)?.spread ?? null
  const spread = spreadChoice === undefined ? proposed : spreadChoice
  const spreads = SPREADS.includes(spread) ? SPREADS : [...SPREADS, spread]
  const { lastOdo } = odometerHints(fillups, {
    vehicleId, energy: 'fuel', at: day ? dayToDate(day).toISOString() : '',
  })

  async function submit(e: FormEvent) {
    e.preventDefault()
    const errs: typeof errors = {}
    if (!category) errs.category = 'Choisis une catégorie'
    if (amount == null || amount <= 0) errs.amount = 'Indique le montant'
    else if (amount >= 1_000_000) errs.amount = 'Ce montant est trop grand'
    setErrors(errs)
    if (errs.amount && !errs.category) amountInput.current?.focus()
    if (!category || amount == null || errs.amount || !day) return
    setBusy(true)
    try {
      const blob = photo ? await downscalePhoto(photo) : null
      const km = parseDecimal(odo.replace(/\s/g, ''))
      const input = {
        vehicle_id: vehicleId,
        spent_on: day,
        category,
        amount: Math.round(amount * 100) / 100,
        spread_months: spread,
        odometer_km: km != null && km > 0 ? Math.round(km) : null,
        notes: notes.trim() || null,
      }
      const saved = initial
        ? { id: initial.id, status: await updateExpense(initial.id, input, blob) }
        : await saveExpense({ ...input, created_by_email: userEmail }, blob)
      onSaved(saved)
    } catch (err) {
      showToast(initial && err instanceof Error ? err.message : 'Enregistrement impossible', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-modal-top">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">Dépense</div>
          <div className="title">{initial ? 'Modifier la dépense' : 'Nouvelle dépense'}</div>
        </div>
        <button type="button" className="page-modal-close" aria-label="Fermer" autoFocus onClick={onClose}>
          <XIcon size={18} />
        </button>
      </div>
      <div className="page-modal-body">
        <form className="card entry-form" onSubmit={submit} noValidate>
          <div className="sheet-body">
            {initial?.refused && (
              <div className="field-warn refused" role="alert">
                <div className="warn-msg">
                  Cette saisie est gardée sur le téléphone, mais le serveur l’a refusée. {initial.refused}{' '}
                  Corrige-la ou supprime-la.
                </div>
              </div>
            )}
            {(vehicles.length > 1 || !vehicle) && (
              <div className="field">
                <span className="lbl">Véhicule</span>
                <div className="chips wrap">
                  {vehicles.map((v) => (
                    <button
                      type="button"
                      key={v.id}
                      className={vehicleId === v.id ? 'chip active' : 'chip'}
                      onClick={() => setVehicleId(v.id)}
                    >
                      {v.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {onFillup && (
              <KindPicker
                energies={energiesFor(vehicle?.fuel ?? null)}
                value="expense"
                onChange={(k) => k !== 'expense' && onFillup(k, vehicleId)}
              />
            )}

            <div className="field">
              <span className="lbl">Catégorie</span>
              <div className="chips wrap">
                {EXPENSE_CATEGORIES.map((c) => (
                  <button
                    type="button"
                    key={c.key}
                    className={category === c.key ? 'chip active' : 'chip'}
                    aria-pressed={category === c.key}
                    onClick={() => {
                      setCategory(c.key)
                      setErrors((p) => ({ ...p, category: undefined }))
                    }}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              {errors.category && <span className="field-error">{errors.category}</span>}
            </div>

            <div className="field-grid">
              <label className="field">
                <span className="lbl">Montant</span>
                <div className="input-affix">
                  <input
                    ref={amountInput}
                    type="text"
                    inputMode="decimal"
                    enterKeyHint="done"
                    className={errors.amount ? 'error' : ''}
                    value={amountStr}
                    onChange={(e) => {
                      setAmount(e.target.value)
                      setErrors((p) => ({ ...p, amount: undefined }))
                    }}
                  />
                  <span className="affix">€</span>
                </div>
                {errors.amount && <span className="field-error">{errors.amount}</span>}
              </label>
              <label className="field">
                <span className="lbl">Payé le</span>
                <input type="date" value={day} onChange={(e) => setDay(e.target.value)} required />
              </label>
            </div>

            <div className="field">
              <span className="lbl">Répartir sur</span>
              <div className="chips wrap">
                {spreads.map((m) => (
                  <button
                    type="button"
                    key={m ?? 0}
                    className={spread === m ? 'chip active' : 'chip'}
                    aria-pressed={spread === m}
                    onClick={() => setSpread(m)}
                  >
                    {m == null ? 'En une fois' : spreadLabel(m)}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                {spread
                  ? amount != null && amount > 0
                    ? `Compte pour ${fmtEur(amount / spread)} par mois dans le coût de la voiture. L’historique garde le montant payé.`
                    : 'Le coût de la voiture est réparti sur ces mois. L’historique garde le montant payé.'
                  : 'Compte en entier à la date du paiement.'}
              </span>
            </div>

            <label className="field">
              <span className="lbl">Compteur (optionnel)</span>
              <div className="input-affix">
                <input
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="done"
                  value={odo}
                  onChange={(e) => setOdo(e.target.value)}
                />
                <span className="affix">km</span>
              </div>
              {lastOdo != null && <span className="field-hint">Dernier relevé : {fmtKm(lastOdo)}</span>}
            </label>

            <label className="field">
              <span className="lbl">Notes (optionnel)</span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Garage, pièces changées…"
              />
            </label>

            <button type="button" className="btn-ghost btn-attach" onClick={() => photoInput.current?.click()}>
              {photoUrl ?? savedUrl ? (
                <img className="photo-mini" src={photoUrl ?? savedUrl ?? ''} alt="Facture jointe" />
              ) : (
                <AttachIcon />
              )}
              {photoUrl ?? savedUrl ? 'Changer la photo de la facture' : 'Joindre la photo de la facture'}
            </button>
            {/* sans `capture` : une facture vient aussi de la galerie */}
            <input
              ref={photoInput}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
            {savedUrl && !photoUrl && (
              <a className="field-hint" href={savedUrl} target="_blank" rel="noreferrer">
                Voir la facture en grand
              </a>
            )}

            {initial && onDelete && (
              <button type="button" className="btn-delete" onClick={() => onDelete(initial)} disabled={busy}>
                <TrashIcon /> Supprimer cette dépense
              </button>
            )}
          </div>

          <div className="sheet-footer">
            <button className="btn btn-primary" disabled={busy}>
              <SaveIcon /> {busy ? 'Enregistrement…' : initial ? 'Enregistrer' : 'Enregistrer la dépense'}
            </button>
          </div>
        </form>
      </div>
    </>
  )
}
