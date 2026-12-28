import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { addVehicle, deleteVehicle, savePurchase, updateVehicle } from '../lib/db'
import { fmtEur, parseDecimal } from '../lib/format'
import { energiesFor, type Expense, type Fillup, type Purchase, type Vehicle } from '../lib/types'
import { PencilIcon, PlusIcon, SaveIcon, TrashIcon, XIcon } from './icons'

interface Props {
  vehicles: Vehicle[]
  fillups: Fillup[]
  expenses: Expense[]
  purchases: Purchase[]
  userId: string
  onChanged: () => void
  showToast: (msg: string, kind?: 'ok' | 'err') => void
}

const FUELS = ['Essence', 'Diesel', 'E85', 'GPL', 'Hybride', 'Hybride rechargeable', 'Électrique']

function FuelChips({ value, onChange }: { value: string | null; onChange: (f: string | null) => void }) {
  return (
    <div className="field">
      <span className="lbl">Carburant</span>
      <div className="chips wrap">
        {FUELS.map((f) => (
          <button
            type="button"
            key={f}
            className={value === f ? 'chip active' : 'chip'}
            onClick={() => onChange(value === f ? null : f)}
          >
            {f}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Perte de valeur moyenne par mois entre l'achat et la revente */
const monthlyLoss = (p: Purchase) =>
  (p.price - p.resale_value) /
  ((Date.parse(p.resale_on) - Date.parse(p.bought_on)) / 86_400_000 / (365.25 / 12))

/** Panneau d'édition d'un véhicule (renommage, plaque, carburant, achat, suppression) */
function Editor({
  vehicle,
  purchase,
  entryCount,
  busy,
  setBusy,
  onDone,
  showToast,
}: {
  vehicle: Vehicle
  purchase: Purchase | null
  /** pleins, recharges et autres dépenses, perdus avec le véhicule */
  entryCount: number
  busy: boolean
  setBusy: (b: boolean) => void
  onDone: (changed: boolean) => void
  showToast: Props['showToast']
}) {
  const [name, setName] = useState(vehicle.name)
  const [plate, setPlate] = useState(vehicle.plate ?? '')
  const [fuel, setFuel] = useState<string | null>(vehicle.fuel)
  const [homePrice, setHomePrice] = useState(
    vehicle.home_kwh_price != null ? String(vehicle.home_kwh_price).replace('.', ',') : '',
  )
  const [battery, setBattery] = useState(
    vehicle.battery_kwh != null ? String(vehicle.battery_kwh).replace('.', ',') : '',
  )
  const [price, setPrice] = useState(purchase ? String(purchase.price).replace('.', ',') : '')
  const [boughtOn, setBoughtOn] = useState(purchase?.bought_on ?? '')
  const [resale, setResale] = useState(purchase ? String(purchase.resale_value).replace('.', ',') : '')
  const [resaleOn, setResaleOn] = useState(purchase?.resale_on ?? '')
  const [purchaseError, setPurchaseError] = useState<string | null>(null)
  const loss = readPurchase()
  const [confirming, setConfirming] = useState(false)
  const [confirmText, setConfirmText] = useState('')
  const nameMatches = confirmText.trim().toLowerCase() === vehicle.name.trim().toLowerCase()

  /** null = pas de prix d'achat ; un texte = ce qui manque */
  function readPurchase(): Purchase | null | string {
    if (![price, boughtOn, resale, resaleOn].some((v) => v.trim())) return null
    const amount = (s: string) => parseDecimal(s.replace(/\s/g, ''))
    const [p, r] = [amount(price), amount(resale)]
    if (p == null || p <= 0) return 'Indique le prix d’achat, ou vide les quatre champs.'
    if (!boughtOn) return 'Indique la date d’achat.'
    if (r == null || r < 0) return 'Indique la valeur de revente estimée.'
    if (!resaleOn) return 'Indique la date de revente prévue.'
    if (resaleOn <= boughtOn) return 'La revente doit venir après l’achat.'
    if (Math.max(p, r) >= 10_000_000) return 'Ce montant est trop grand.'
    return { vehicle_id: vehicle.id, price: p, bought_on: boughtOn, resale_value: r, resale_on: resaleOn }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    if (typeof loss === 'string') return setPurchaseError(loss)
    setPurchaseError(null)
    setBusy(true)
    try {
      await updateVehicle(vehicle.id, {
        name: name.trim(),
        plate: plate.trim() || null,
        fuel,
        home_kwh_price: energiesFor(fuel).includes('electric') ? parseDecimal(homePrice) : null,
        battery_kwh: energiesFor(fuel).includes('electric') ? parseDecimal(battery) : null,
      })
      if (loss || purchase) await savePurchase(vehicle.id, loss)
      showToast('Véhicule modifié ✓')
      onDone(true)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur', 'err')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    setBusy(true)
    try {
      await deleteVehicle(vehicle.id)
      showToast('Véhicule supprimé', 'ok')
      onDone(true)
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="vehicle-editor" onSubmit={save}>
      <div className="field-grid">
        <label className="field">
          <span className="lbl">Nom du véhicule</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="field">
          <span className="lbl">Plaque</span>
          <input type="text" value={plate} onChange={(e) => setPlate(e.target.value.toUpperCase())} placeholder="1-ABC-123" autoCapitalize="characters" />
        </label>
      </div>
      <FuelChips value={fuel} onChange={setFuel} />
      {energiesFor(fuel).includes('electric') && (
        <>
          <label className="field">
            <span className="lbl">Tarif maison (€/kWh)</span>
            <input
              type="text"
              inputMode="decimal"
              value={homePrice}
              onChange={(e) => setHomePrice(e.target.value)}
              placeholder="0,2470"
            />
            <span className="field-hint">
              Appliqué automatiquement quand tu recharges à la maison.
            </span>
          </label>
          <label className="field">
            <span className="lbl">Capacité utile de la batterie (kWh)</span>
            <input
              type="text"
              inputMode="decimal"
              value={battery}
              onChange={(e) => setBattery(e.target.value)}
              placeholder="52"
            />
            <span className="field-hint">
              Sert au mode « À domicile » : kWh estimés depuis les % de batterie.
            </span>
          </label>
        </>
      )}
      <fieldset className="purchase">
        <legend>Achat et revente (optionnel)</legend>
        <div className="field-grid">
          <label className="field">
            <span className="lbl">Prix payé (€)</span>
            <input type="text" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </label>
          <label className="field">
            <span className="lbl">Acheté le</span>
            <input type="date" value={boughtOn} onChange={(e) => setBoughtOn(e.target.value)} />
          </label>
          <label className="field">
            <span className="lbl">Revente (€)</span>
            <input type="text" inputMode="decimal" value={resale} onChange={(e) => setResale(e.target.value)} />
          </label>
          <label className="field">
            <span className="lbl">Prévue le</span>
            <input type="date" value={resaleOn} onChange={(e) => setResaleOn(e.target.value)} />
          </label>
        </div>
        {purchaseError && <span className="field-error" role="alert">{purchaseError}</span>}
        <span className="field-hint">
          {loss && typeof loss !== 'string'
            ? `Perte de valeur : ${fmtEur(monthlyLoss(loss))} par mois. `
            : 'Une estimation suffit pour la revente. '}
          Toi seul vois ces chiffres, pas tes invités.
        </span>
      </fieldset>
      <button className="btn btn-primary" disabled={busy}>
        <SaveIcon /> Enregistrer
      </button>
      <button
        type="button"
        className="btn-ghost"
        style={{ width: '100%', marginTop: 8 }}
        onClick={() => onDone(false)}
        disabled={busy}
      >
        <XIcon /> Annuler
      </button>
      {!confirming && (
        <button type="button" className="btn-delete" onClick={() => setConfirming(true)} disabled={busy}>
          <TrashIcon /> Supprimer ce véhicule
        </button>
      )}
      {confirming && (
        <div className="danger-zone" style={{ marginTop: 16 }}>
          <p>
            {entryCount === 0
              ? <>Supprimer « {vehicle.name} » ? Cette action est définitive.</>
              : <>Supprimer « {vehicle.name} » et {entryCount === 1 ? 'sa saisie' : `ses ${entryCount} saisies`} ?
                Tout l’historique de ce véhicule sera perdu. Cette action est définitive.</>}
          </p>
          {entryCount > 0 && (
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={`Tape « ${vehicle.name} » pour confirmer`}
              autoComplete="off"
            />
          )}
          <div className="row-actions">
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirming(false)}>
              <XIcon /> Annuler
            </button>
            <button
              type="button"
              className="btn-ghost btn-danger"
              disabled={busy || (entryCount > 0 && !nameMatches)}
              onClick={() => void remove()}
            >
              <TrashIcon /> Supprimer définitivement
            </button>
          </div>
        </div>
      )}
    </form>
  )
}

/** Feuille d'ajout d'un véhicule — le formulaire ne encombre plus la carte */
function AddVehicleSheet({
  onClose, onChanged, showToast,
}: {
  onClose: () => void
  onChanged: () => void
  showToast: Props['showToast']
}) {
  const [name, setName] = useState('')
  const [plate, setPlate] = useState('')
  const [fuel, setFuel] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // La feuille ouverte fige le défilement de la page derrière
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!name.trim()) return
    setBusy(true)
    try {
      await addVehicle(name.trim(), plate.trim() || null, fuel)
      showToast('Véhicule ajouté', 'ok')
      onClose()
      onChanged()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur', 'err')
      setBusy(false)
    }
  }

  return createPortal(
    <>
      <div className="sheet-backdrop" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Ajouter un véhicule">
        <div className="sheet-handle" aria-hidden />
        <form className="card entry-form" onSubmit={submit}>
          <div className="sheet-body">
            <h2>Ajouter un véhicule</h2>
            <div className="field-grid">
              <label className="field">
                <span className="lbl">Nom du véhicule</span>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Clio grise"
                  autoFocus
                  required
                />
              </label>
              <label className="field">
                <span className="lbl">Plaque</span>
                <input
                  type="text"
                  value={plate}
                  onChange={(e) => setPlate(e.target.value.toUpperCase())}
                  placeholder="1-ABC-123" autoCapitalize="characters"
                />
              </label>
            </div>
            <FuelChips value={fuel} onChange={setFuel} />
          </div>
          <div className="sheet-footer">
            <button className="btn btn-primary" disabled={busy}>
              <PlusIcon /> Ajouter le véhicule
            </button>
          </div>
        </form>
      </div>
    </>,
    document.body,
  )
}

export default function VehicleManager({ vehicles, fillups, expenses, purchases, userId, onChanged, showToast }: Props) {
  const [busy, setBusy] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const countIn = (rows: { vehicle_id: string }[], id: string) => rows.filter((r) => r.vehicle_id === id).length

  return (
    <section className="card">
      <h2>Véhicules</h2>
      {vehicles.map((v) => {
        const n = countIn(fillups, v.id)
        const others = countIn(expenses, v.id)
        const mine = v.user_id === userId
        return editingId === v.id ? (
          <Editor
            key={v.id}
            vehicle={v}
            purchase={purchases.find((p) => p.vehicle_id === v.id) ?? null}
            entryCount={n + others}
            busy={busy}
            setBusy={setBusy}
            showToast={showToast}
            onDone={(changed) => {
              setEditingId(null)
              if (changed) onChanged()
            }}
          />
        ) : (
          <div key={v.id} className="fillup-item">
            <div className="body">
              <div className="nums">
                {v.name}
                {!mine && <span className="badge badge-partial">Partagé avec moi</span>}
              </div>
              <div className="sub">
                {v.plate ? `${v.plate} · ` : ''}
                {v.fuel ? `${v.fuel} · ` : ''}
                {n === 0 ? 'aucun plein' : n === 1 ? '1 plein' : `${n} pleins`}
                {others > 0 && ` · ${others} dépense${others > 1 ? 's' : ''}`}
              </div>
            </div>
            {/* Seul le propriétaire modifie son véhicule (le serveur le garantit aussi) */}
            {mine && (
              <button className="btn-icon" aria-label={`Modifier ${v.name}`} onClick={() => setEditingId(v.id)}>
                <PencilIcon />
              </button>
            )}
          </div>
        )
      })}
      <button
        className="btn-ghost"
        style={{ width: '100%', marginTop: 12 }}
        onClick={() => setAdding(true)}
      >
        <PlusIcon /> Ajouter un véhicule
      </button>

      {adding && (
        <AddVehicleSheet
          onClose={() => setAdding(false)}
          onChanged={onChanged}
          showToast={showToast}
        />
      )}
    </section>
  )
}
