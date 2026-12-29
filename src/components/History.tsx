import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { fillupStatus } from '../lib/completeness'
import { deleteExpense, deleteFillup, downloadPhoto, updateFillup } from '../lib/db'
import { categoryLabel, dayToDate, spreadLabel, totalExpenses } from '../lib/expenses'
import { downscalePhoto } from '../lib/image'
import {
  fmtConso, fmtConsoElec, fmtDate, fmtDateTime, fmtEur, fmtKm, fmtKwh, fmtLiters, fmtPricePerKwh,
  fmtPricePerL, toLocalInputValue,
} from '../lib/format'
import { mapsUrl } from '../lib/geo'
import { consumptionSeries, summarize, type ConsoPoint } from '../lib/stats'
import { Meter } from './chartKit'
import { EntryFields, MissedBefore, PartialHint, PctFieldsOptional, PhotoReadNote, useEntryState } from './EntryFields'
import ExpenseForm from './ExpenseForm'
import { energiesFor, type Energy, type Expense, type Fillup, type Vehicle } from '../lib/types'
import { usePhoto } from '../lib/usePhoto'
import { usePhotoReading, type PhotoSource } from '../lib/usePhotoReading'
import { AttachIcon, BoltIcon, ClockIcon, PinIcon, PumpIcon, SaveIcon, TrashIcon, WrenchIcon, XIcon } from './icons'

interface Props {
  fillups: Fillup[]
  /** Liste complète, non filtrée : sert aux validations inter-véhicules */
  allFillups: Fillup[]
  /** autres dépenses, filtrées comme les pleins */
  expenses: Expense[]
  vehicles: Vehicle[]
  userId: string
  userEmail: string | null
  /** ouverture directe d'un plein (depuis « À compléter » de l'accueil) */
  initialEditId?: string | null
  onInitialEditConsumed?: () => void
  onChanged: () => void
  /** revenir à « Tous » quand le filtre véhicule ne donne rien */
  onResetFilter?: () => void
  showToast: (
    msg: string,
    kind?: 'ok' | 'err',
    action?: { label: string; onAction: () => void },
    durationMs?: number,
  ) => void
}

/** Une ligne de l'historique : plein, recharge ou autre dépense */
type Row = { id: string; at: Date } & ({ f: Fillup; e: null } | { f: null; e: Expense })

function Thumb({ entry, alt }: { entry: Fillup | Expense; alt: string }) {
  const url = usePhoto(entry)
  if (!url) return <div className="thumb" aria-hidden />
  return <img className="thumb" src={url} alt={alt} />
}

/** Saisie encore sur le téléphone : en attente du réseau, ou refusée */
function PendingBadge({ entry }: { entry: Fillup | Expense }) {
  if (!entry.pending) return null
  if (entry.refused) return <span className="badge badge-refused">Refusée</span>
  return (
    <span className="pending-dot" title="En attente de synchronisation">
      <ClockIcon size={13} />
    </span>
  )
}

/** Une saisie manque avant celle-ci : sa période n'a pas de consommation */
function MissedBadge({ fillup: f }: { fillup: Fillup }) {
  if (!f.missed_before) return null
  return (
    <span className="badge badge-partial">
      {f.energy === 'electric' ? 'Recharge oubliée avant' : 'Plein oublié avant'}
    </span>
  )
}

/** Contenu d'une ligne « autre dépense » dans la liste mobile */
function ExpenseItem({ expense: e, vehicleName }: { expense: Expense; vehicleName: string }) {
  return (
    <>
      {e.photo_path || e.localPhoto ? (
        <Thumb entry={e} alt="Photo de la facture" />
      ) : (
        <div className="thumb ph other">
          <WrenchIcon size={22} />
        </div>
      )}
      <div className="body">
        <div className="date">
          {fmtDate(dayToDate(e.spent_on).toISOString())} · {vehicleName}
          <PendingBadge entry={e} />
        </div>
        <div className="nums">{fmtEur(e.amount)}</div>
        <div className="sub">
          {categoryLabel(e.category)}
          {e.spread_months ? ` · réparti sur ${spreadLabel(e.spread_months)}` : ''}
          {e.notes ? ` · ${e.notes}` : ''}
        </div>
        <div className="sub2">
          {[e.odometer_km != null && fmtKm(e.odometer_km), e.created_by_email?.split('@')[0]]
            .filter(Boolean)
            .join(' · ')}
        </div>
      </div>
    </>
  )
}

// ------------------------------------------------------------
// Feuille d'édition d'un plein ou d'une recharge (brouillons compris)
// La tâche du brouillon = recopier les chiffres de la photo :
// photo en haut, litres/kWh et prix juste dessous, focus immédiat.
// ------------------------------------------------------------

function Editor({
  fillup,
  vehicles,
  allFillups,
  onDone,
  onDeleteRequest,
  showToast,
}: {
  fillup: Fillup
  vehicles: Vehicle[]
  allFillups: Fillup[]
  onDone: () => void
  onDeleteRequest: (f: Fillup) => void
  showToast: Props['showToast']
}) {
  const [vehicleId, setVehicleId] = useState(fillup.vehicle_id)
  const [energyChoice, setEnergyChoice] = useState<Energy>(fillup.energy)
  const [dateStr, setDateStr] = useState(toLocalInputValue(new Date(fillup.filled_at)))
  const [isFull, setIsFull] = useState(fillup.is_full)
  const [notes, setNotes] = useState(fillup.notes ?? '')
  const [newPhoto, setNewPhoto] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const photoInput = useRef<HTMLInputElement>(null)
  const photoUrl = usePhoto(fillup)

  // Le choix d'énergie ne survit que s'il reste valable pour le véhicule choisi
  const vehicle = vehicles.find((v) => v.id === vehicleId)
  const energies = energiesFor(vehicle?.fuel ?? null)
  const energy: Energy = energies.includes(energyChoice) ? energyChoice : energies[0]
  const electric = energy === 'electric'

  // Même zone « chiffres » que la création : 3 champs par mode, prix
  // unitaire calculé, garde-fous partagés (compteur en baisse compris —
  // avertissement, plus jamais bloquant)
  const entry = useEntryState({ vehicle, energy, fillups: allFillups, initial: fillup, dateStr })

  // La photo du brouillon (ou celle qu'on vient de joindre) remplit les champs
  // encore vides. Une saisie déjà complète n'est jamais relue.
  const { localPhoto, photo_path: photoPath } = fillup
  let photoSource: PhotoSource | null = null
  if (newPhoto)
    photoSource = {
      key: `${newPhoto.name}:${newPhoto.size}:${newPhoto.lastModified}`,
      load: () => downscalePhoto(newPhoto),
    }
  else if (localPhoto || photoPath)
    photoSource = {
      key: fillup.id,
      load: async () => localPhoto ?? (photoPath ? downloadPhoto(photoPath) : null),
    }
  const readNote = usePhotoReading(photoSource, { entry, energy, vehicleId, fillups: allFillups })

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!entry.validate()) {
      showToast(
        electric
          ? 'Complète les champs requis de la recharge'
          : 'Litres et prix total sont requis pour compléter le plein',
        'err',
      )
      return
    }
    setBusy(true)
    try {
      const blob = newPhoto ? await downscalePhoto(newPhoto) : null
      const status = await updateFillup(
        fillup.id,
        {
          vehicle_id: vehicleId,
          filled_at: new Date(dateStr).toISOString(),
          energy,
          ...entry.buildInput(),
          is_full: isFull,
          is_draft: false,
          notes: notes.trim() || null,
        },
        blob,
      )
      if (status === 'refused') {
        // l'éditeur reste ouvert : le nouveau motif s'affiche en haut
        showToast('Le serveur refuse encore cette saisie', 'err')
        return
      }
      showToast(
        status === 'queued'
          ? 'Gardé sur le téléphone — synchronisation dès que possible'
          : fillup.is_draft ? 'Plein complété ✓' : 'Plein modifié ✓',
      )
      onDone()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Modification impossible', 'err')
    } finally {
      setBusy(false)
    }
  }

  function remove() {
    // Suppression optimiste avec Annuler (gérée par l'Historique) :
    // pas de dialog de confirmation pour une action réversible.
    onDeleteRequest(fillup)
  }

  return (
    <>
      {/* En-tête fixe : on sait toujours où l'on est, le ✕ referme */}
      <div className="page-modal-top">
        <div style={{ minWidth: 0 }}>
          <div className="eyebrow">{electric ? 'Recharge' : 'Carburant'}</div>
          <div className="title">
            {fillup.is_draft
              ? electric ? 'Compléter la recharge' : 'Compléter le plein'
              : electric ? 'Modifier la recharge' : 'Modifier le plein'}
          </div>
        </div>
        <button type="button" className="page-modal-close" aria-label="Fermer" autoFocus onClick={onDone}>
          <XIcon size={18} />
        </button>
      </div>
      <div className="page-modal-body">
    <form className="card entry-form" onSubmit={submit}>
      <div className="sheet-body">
      {fillup.refused && (
        <div className="field-warn refused" role="alert">
          <div className="warn-msg">
            Cette saisie est gardée sur le téléphone, mais le serveur l’a refusée. {fillup.refused}{' '}
            Corrige-la ou supprime-la.
          </div>
        </div>
      )}
      {photoUrl && <img className="photo-full" src={photoUrl} alt={electric ? 'Écran de la borne' : 'Écran de la pompe'} />}
      {fillup.lat != null && fillup.lng != null && (
        <div className="geo-line">
          <span className="geo-ico" aria-hidden>
            <PinIcon size={15} />
          </span>
          <span className="geo-label">{fillup.place ?? `${fillup.lat.toFixed(4)}, ${fillup.lng.toFixed(4)}`}</span>
          <a
            className="geo-map"
            href={mapsUrl({ lat: fillup.lat, lng: fillup.lng })}
            target="_blank"
            rel="noreferrer"
          >
            Carte
          </a>
        </div>
      )}
      {energies.length > 1 && (
        <div className="field">
          <span className="lbl">Énergie</span>
          <div className="chips">
            <button
              type="button"
              className={energy === 'fuel' ? 'chip active' : 'chip'}
              onClick={() => setEnergyChoice('fuel')}
            >
              <PumpIcon size={16} /> Carburant
            </button>
            <button
              type="button"
              className={energy === 'electric' ? 'chip active' : 'chip'}
              onClick={() => setEnergyChoice('electric')}
            >
              <BoltIcon size={16} /> Recharge
            </button>
          </div>
        </div>
      )}
      <PhotoReadNote note={readNote} />
      <EntryFields state={entry} />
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
      <label className="field">
        <span className="lbl">Date et heure</span>
        <input type="datetime-local" value={dateStr} onChange={(e) => setDateStr(e.target.value)} required />
      </label>
      <div className="field">
        <span className="lbl">{electric ? 'Charge' : 'Plein'}</span>
        <div className="seg">
          <button type="button" className={isFull ? 'active' : ''} onClick={() => setIsFull(true)}>
            {electric ? 'Charge complète' : 'Plein complet'}
          </button>
          <button type="button" className={!isFull ? 'active' : ''} onClick={() => setIsFull(false)}>
            {electric ? 'Partielle' : 'Partiel'}
          </button>
        </div>
        {!isFull && <PartialHint state={entry} />}
      </div>
      <PctFieldsOptional state={entry} />
      <MissedBefore state={entry} />
      <label className="field">
        <span className="lbl">Notes</span>
        <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button
        type="button"
        className="btn-ghost"
        style={{ width: '100%', marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}
        onClick={() => photoInput.current?.click()}
      >
        <AttachIcon />
        {newPhoto ? `Nouvelle photo : ${newPhoto.name}` : photoUrl ? 'Remplacer la photo' : 'Joindre une photo'}
      </button>
      <input ref={photoInput} type="file" accept="image/*" capture="environment" hidden onChange={(e) => setNewPhoto(e.target.files?.[0] ?? null)} />
      <button type="button" className="btn-ghost" style={{ width: '100%' }} onClick={onDone} disabled={busy}>
        <XIcon /> Annuler
      </button>
      <button type="button" className="btn-delete" onClick={remove} disabled={busy}>
        <TrashIcon /> {electric ? 'Supprimer cette recharge' : 'Supprimer ce plein'}
      </button>
      </div>
      <div className="sheet-footer">
        <button className="btn btn-primary" disabled={busy}>
          <SaveIcon /> {busy ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </form>
      </div>
    </>
  )
}

// ------------------------------------------------------------
// Glissement vers la gauche → bouton Supprimer (complément du tap ;
// le chemin éditeur → Supprimer reste toujours disponible)
// ------------------------------------------------------------

function SwipeRow({
  enabled, open, onOpenChange, onDelete, deleteLabel, children,
}: {
  enabled: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onDelete: () => void
  deleteLabel: string
  children: React.ReactNode
}) {
  const [drag, setDrag] = useState<number | null>(null)
  const start = useRef<{ x: number; y: number; edge: boolean; axis: 'h' | 'v' | null }>(
    { x: 0, y: 0, edge: false, axis: null },
  )

  const base = open ? -88 : 0
  const offset = drag != null ? Math.max(-88, Math.min(0, base + drag)) : base

  function onTouchStart(e: React.TouchEvent) {
    if (!enabled) return
    const t = e.touches[0]
    // ±24 px du bord gauche : réservé au geste « retour » du système
    start.current = { x: t.clientX, y: t.clientY, edge: t.clientX <= 24, axis: null }
  }
  function onTouchMove(e: React.TouchEvent) {
    if (!enabled || start.current.edge) return
    const t = e.touches[0]
    const dx = t.clientX - start.current.x
    const dy = t.clientY - start.current.y
    if (start.current.axis == null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return
      start.current.axis = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v'
      if (start.current.axis === 'v') {
        // défilement vertical : la rangée ouverte se referme
        if (open) onOpenChange(false)
        return
      }
    }
    if (start.current.axis === 'h') setDrag(dx)
  }
  function onTouchEnd() {
    if (drag == null) return
    const shouldOpen = offset < -40
    setDrag(null)
    onOpenChange(shouldOpen)
  }

  return (
    <div
      className="swipe-row"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      {enabled && (
        <button
          type="button"
          className="swipe-delete"
          aria-label={deleteLabel}
          tabIndex={open ? 0 : -1}
          onClick={onDelete}
        >
          Supprimer
        </button>
      )}
      <div
        className="swipe-content"
        style={{
          transform: `translateX(${offset}px)`,
          transition: drag != null ? 'none' : 'transform 0.18s ease',
        }}
      >
        {children}
      </div>
    </div>
  )
}

// ------------------------------------------------------------
// Liste de l'historique
// ------------------------------------------------------------

const monthOf = (d: Date) => d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })

/** « 3 pleins », ou « 4 saisies » dès qu'une autre dépense s'y mêle */
const countLabel = ({ n, others }: { n: number; others: number }) => {
  const noun = others > 0 ? 'saisie' : 'plein'
  return `${n} ${noun}${n > 1 ? 's' : ''}`
}

export default function History({
  fillups, allFillups, expenses, vehicles, userId, userEmail, initialEditId, onInitialEditConsumed, onChanged, onResetFilter, showToast,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null)
  // Filtres rapides de type, appliqués à la liste ET au tableau desktop
  const [kindFilter, setKindFilter] = useState<'all' | Energy | 'expense'>('all')
  // Une seule rangée « swipée » ouverte à la fois
  const [swipeOpenId, setSwipeOpenId] = useState<string | null>(null)

  // Suppression optimiste : la ligne disparaît tout de suite, la vraie
  // suppression part après 6 s sauf Annuler ; départ de l'écran = commit.
  const [hiddenId, setHiddenId] = useState<string | null>(null)
  const pendingDeleteRef = useRef<{ row: Row; timer: number } | null>(null)
  // Refs stables : commitDelete ne doit JAMAIS changer d'identité, sinon le
  // cleanup d'effet committerait la suppression au premier re-rendu.
  const onChangedRef = useRef(onChanged)
  onChangedRef.current = onChanged
  const showToastRef = useRef(showToast)
  showToastRef.current = showToast
  const commitDelete = useRef(() => {
    const p = pendingDeleteRef.current
    if (!p) return
    pendingDeleteRef.current = null
    window.clearTimeout(p.timer)
    void (p.row.f ? deleteFillup(p.row.f) : deleteExpense(p.row.e))
      .then(() => {
        setHiddenId(null)
        onChangedRef.current()
      })
      .catch(() => {
        setHiddenId(null)
        showToastRef.current('Suppression impossible', 'err')
      })
  }).current
  const requestDelete = (row: Row) => {
    if (pendingDeleteRef.current) commitDelete()
    const timer = window.setTimeout(() => commitDelete(), 6000)
    pendingDeleteRef.current = { row, timer }
    setHiddenId(row.id)
    setEditingId(null)
    showToast(
      !row.f ? 'Dépense supprimée' : row.f.energy === 'electric' ? 'Recharge supprimée' : 'Plein supprimé',
      'ok',
      {
        label: 'Annuler',
        onAction: () => {
          const p = pendingDeleteRef.current
          if (p) {
            window.clearTimeout(p.timer)
            pendingDeleteRef.current = null
          }
          setHiddenId(null)
        },
      },
      6000,
    )
  }
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') commitDelete()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', commitDelete)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', commitDelete)
      commitDelete() // départ de l'écran = la suppression en attente part
    }
    // commitDelete est une ref stable : montage/démontage uniquement
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Ouverture directe demandée par l'accueil (carte « À compléter »)
  useEffect(() => {
    if (initialEditId) {
      setEditingId(initialEditId)
      onInitialEditConsumed?.()
    }
  }, [initialEditId, onInitialEditConsumed])
  const vehicleName = (id: string) => vehicles.find((v) => v.id === id)?.name ?? '?'

  // Éditable = plein d'un de MES véhicules, ou saisie dont je suis
  // l'auteur sur un véhicule partagé (le serveur applique la même règle)
  const myVehicles = useMemo(
    () => new Set(vehicles.filter((v) => v.user_id === userId).map((v) => v.id)),
    [vehicles, userId],
  )
  const canEdit = (f: Fillup | Expense) =>
    f.pending || myVehicles.has(f.vehicle_id) || f.created_by === userId

  const openRow = (r: Row) => {
    if (canEdit(r.f ?? r.e)) setEditingId(r.id)
    else showToast('Seul l’auteur ou le propriétaire peut modifier cette saisie', 'err')
  }

  const drafts = fillups.filter((f) => f.is_draft && canEdit(f))
  const rows = useMemo<Row[]>(
    () =>
      [
        ...fillups.map((f) => ({ id: f.id, at: new Date(f.filled_at), f, e: null })),
        ...expenses.map((e) => ({ id: e.id, at: dayToDate(e.spent_on), f: null, e })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime()),
    [fillups, expenses],
  )
  const editing = rows.find((r) => r.id === editingId) ?? null

  const kinds = useMemo(
    () =>
      (
        [
          ['fuel', 'Carburant', fillups.some((f) => f.energy !== 'electric')],
          ['electric', 'Recharges', fillups.some((f) => f.energy === 'electric')],
          ['expense', 'Dépenses', expenses.length > 0],
        ] as const
      ).filter(([, , present]) => present),
    [fillups, expenses],
  )
  const list = useMemo(
    () =>
      kindFilter === 'all' ? rows : rows.filter((r) => (r.f ? r.f.energy : 'expense') === kindFilter),
    [rows, kindFilter],
  )

  // Un défilement de page referme la rangée swipée
  useEffect(() => {
    if (!swipeOpenId) return
    const close = () => setSwipeOpenId(null)
    window.addEventListener('scroll', close, { passive: true })
    return () => window.removeEventListener('scroll', close)
  }, [swipeOpenId])

  // Pagination douce : l'année en cours d'abord, le passé à la demande
  const [yearsBack, setYearsBack] = useState(0)
  const cutoffYear = new Date().getFullYear() - yearsBack
  const visibleRows = useMemo(
    () => list.filter((r) => r.id !== hiddenId && r.at.getFullYear() >= cutoffYear),
    [list, cutoffYear, hiddenId],
  )
  const hasOlder = useMemo(
    () => list.some((r) => r.at.getFullYear() < cutoffYear),
    [list, cutoffYear],
  )

  // Groupes par mois (pour la liste mobile en carnet réglé)
  const monthGroups = useMemo(() => {
    const out: { label: string; items: Row[] }[] = []
    for (const r of visibleRows) {
      const label = monthOf(r.at)
      if (out.length === 0 || out[out.length - 1].label !== label) out.push({ label, items: [] })
      out[out.length - 1].items.push(r)
    }
    return out
  }, [visibleRows])

  // Distance et conso de chaque plein (période close par ce plein), par véhicule et par énergie
  const consoByFillup = useMemo(() => {
    const map = new Map<string, ConsoPoint>()
    const byVehicle = new Map<string, typeof fillups>()
    for (const f of fillups) {
      const g = byVehicle.get(f.vehicle_id)
      if (g) g.push(f)
      else byVehicle.set(f.vehicle_id, [f])
    }
    for (const [vid, group] of byVehicle) {
      const battery = vehicles.find((v) => v.id === vid)?.battery_kwh ?? null
      for (const energy of ['fuel', 'electric'] as const) {
        for (const p of consumptionSeries(group, energy, battery)) map.set(p.id, p)
      }
    }
    return map
  }, [fillups, vehicles])

  // Agrégats par mois affiché (liste éventuellement filtrée par véhicule)
  const monthAgg = useMemo(() => {
    const map = new Map<string, { total: number; n: number; others: number }>()
    for (const r of list) {
      const label = monthOf(r.at)
      const agg = map.get(label) ?? { total: 0, n: 0, others: 0 }
      agg.total += (r.f ? r.f.total_price : r.e.amount) ?? 0
      if (!r.f?.is_draft) agg.n += 1
      if (r.e) agg.others += 1
      map.set(label, agg)
    }
    return map
  }, [list])

  // Résumé de la liste affichée, pour le bandeau de tête
  const summary = useMemo(() => summarize(list.flatMap((r) => r.f ?? [])), [list])
  const listExpenses = useMemo(() => list.flatMap((r) => r.e ?? []), [list])
  const listCount = { n: summary.count + listExpenses.length, others: listExpenses.length }

  // La feuille ouverte fige le défilement de la page derrière
  useEffect(() => {
    if (!editing) return
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [editing])

  if (rows.length === 0) {
    const filteredOut = allFillups.some((f) => !f.is_draft)
    return (
      <div className="card empty">
        <div className="empty-ico">
          <PumpIcon size={30} />
        </div>
        <div className="empty-title">
          {filteredOut ? 'Aucun plein pour ce véhicule' : 'Aucun plein pour l’instant'}
        </div>
        {filteredOut
          ? 'Ce véhicule n’a pas encore de plein enregistré.'
          : 'Le premier s’enregistre avec le bouton « + » en bas de l’écran.'}
        {filteredOut && onResetFilter && (
          <div className="row-actions" style={{ justifyContent: 'center' }}>
            <button className="btn-ghost" onClick={onResetFilter}>
              Voir tous les véhicules
            </button>
          </div>
        )}
      </div>
    )
  }

  return (
    <>
      {drafts.length > 0 && (
        <button
          className="netbanner pending banner-action"
          onClick={() => setEditingId(drafts[0].id)}
        >
          {drafts.length === 1 ? '1 plein à compléter' : `${drafts.length} pleins à compléter`} — ouvrir
        </button>
      )}

      {/* Bandeau agrégé de la liste affichée */}
      {listCount.n > 0 && (
        <section className="card history-band">
          <div className="meter-row">
            <Meter
              value={String(listCount.n)}
              label={(listCount.others > 0 ? 'Saisie' : 'Plein') + (listCount.n > 1 ? 's' : '')}
            />
            <Meter value={fmtEur(summary.totalSpent + totalExpenses(listExpenses))} label="Total dépensé" />
            {summary.count > 0 && (
              <Meter
                value={
                  summary.avgPricePerLiter != null
                    ? fmtPricePerL(summary.avgPricePerLiter)
                    : fmtPricePerKwh(summary.avgPricePerKwh)
                }
                label="Prix moyen"
              />
            )}
          </div>
        </section>
      )}
      {(kinds.length > 1 || kindFilter !== 'all') && (
        <div className="chips history-filter">
          {([['all', 'Tous'], ...kinds] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={kindFilter === key ? 'chip active' : 'chip'}
              onClick={() => setKindFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {list.length === 0 && (
        <div className="card empty">
          {kindFilter === 'expense'
            ? 'Aucune autre dépense dans cette liste.'
            : kindFilter === 'electric'
              ? 'Aucune recharge dans cette liste.'
              : 'Aucun plein carburant dans cette liste.'}
        </div>
      )}

      {/* Desktop : tableau d'abord (la liste ci-dessous reprend la main en mobile) */}
      <div className="history-table-wrap card" style={{ padding: '4px 12px 8px' }}>
        <table className="admin-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Véhicule</th>
              <th style={{ textAlign: 'right' }}>Litres / kWh</th>
              <th style={{ textAlign: 'right' }}>Prix</th>
              <th style={{ textAlign: 'right' }}>€/L · €/kWh</th>
              <th style={{ textAlign: 'right' }}>Compteur</th>
              <th style={{ textAlign: 'right' }}>Conso</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r, i) => {
              const label = monthOf(r.at)
              const showLabel = i === 0 || monthOf(visibleRows[i - 1].at) !== label
              const { f, e } = r
              const conso = f && consoByFillup.get(f.id)
              const electric = f?.energy === 'electric'
              return (
                <Fragment key={r.id}>
                  {showLabel && (
                    <tr className="month-row">
                      <td colSpan={8}>
                        {label}
                        <span className="month-sub">
                          {countLabel(monthAgg.get(label) ?? { n: 0, others: 0 })}
                        </span>
                        <span className="month-total">{fmtEur(monthAgg.get(label)?.total ?? null)}</span>
                      </td>
                    </tr>
                  )}
                  {e ? (
                    <tr className="rowlink" onClick={() => openRow(r)}>
                      <td className="admin-num">{fmtDate(r.at.toISOString())}</td>
                      <td>{vehicleName(e.vehicle_id)}</td>
                      <td className="admin-num" style={{ textAlign: 'right' }}>—</td>
                      <td className="admin-num" style={{ textAlign: 'right' }}>{fmtEur(e.amount)}</td>
                      <td className="admin-num" style={{ textAlign: 'right' }}>—</td>
                      <td className="admin-num" style={{ textAlign: 'right' }}>{fmtKm(e.odometer_km)}</td>
                      <td className="admin-num" style={{ textAlign: 'right' }}>—</td>
                      <td>
                        <span className="badge badge-partial">{categoryLabel(e.category)}</span>
                        <PendingBadge entry={e} />
                      </td>
                    </tr>
                  ) : (
                  <tr className="rowlink" onClick={() => openRow(r)}>
                    <td className="admin-num">{fmtDateTime(f.filled_at)}</td>
                    <td>{vehicleName(f.vehicle_id)}</td>
                    <td className="admin-num" style={{ textAlign: 'right' }}>
                      {f.is_draft ? '—' : electric ? fmtKwh(f.liters) : fmtLiters(f.liters)}
                    </td>
                    <td className="admin-num" style={{ textAlign: 'right' }}>
                      {f.is_draft ? '—' : fmtEur(f.total_price)}
                    </td>
                    <td className="admin-num" style={{ textAlign: 'right' }}>
                      {f.is_draft
                        ? '—'
                        : electric
                          ? fmtPricePerKwh(f.price_per_liter)
                          : fmtPricePerL(f.price_per_liter)}
                    </td>
                    <td className="admin-num" style={{ textAlign: 'right' }}>{fmtKm(f.odometer_km)}</td>
                    <td className="admin-num" style={{ textAlign: 'right' }}>
                      {conso
                        ? electric
                          ? fmtConsoElec(conso.per100)
                          : fmtConso(conso.per100)
                        : '—'}
                    </td>
                    <td>
                      {electric && <span className="badge badge-elec">⚡ Recharge</span>}
                      {f.is_draft && <span className="badge badge-draft">À compléter</span>}
                      {fillupStatus(f) === 'estimated' && (
                        <span className="badge badge-estim" title="kWh et coût estimés depuis les % de batterie">
                          Estimé
                        </span>
                      )}
                      <PendingBadge entry={f} />
                      {!f.is_full && !f.is_draft && (
                        <span className="badge badge-partial">{electric ? 'Partielle' : 'Partiel'}</span>
                      )}
                      <MissedBadge fillup={f} />
                    </td>
                  </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="history-list">
      {monthGroups.map((g) => (
        <Fragment key={g.label}>
          <div className="month-label">
            {g.label}
            <span className="month-sub">
              {countLabel(monthAgg.get(g.label) ?? { n: 0, others: 0 })}
            </span>
            <span className="month-total">{fmtEur(monthAgg.get(g.label)?.total ?? null)}</span>
          </div>
          <div className="card month-card">
          {g.items.map((r) => {
        const { f, e } = r
        const conso = f && consoByFillup.get(f.id)
        const electric = f?.energy === 'electric'
        return (
          <SwipeRow
            key={r.id}
            enabled={canEdit(f ?? e)}
            open={swipeOpenId === r.id}
            onOpenChange={(o) => setSwipeOpenId(o ? r.id : null)}
            onDelete={() => {
              setSwipeOpenId(null)
              requestDelete(r)
            }}
            deleteLabel={
              e ? 'Supprimer cette dépense' : electric ? 'Supprimer cette recharge' : 'Supprimer ce plein'
            }
          >
            <button
              className={f?.is_draft ? 'fillup-item draft' : 'fillup-item'}
              onClick={() => {
                if (swipeOpenId) {
                  // tap ailleurs : referme la rangée ouverte, sans naviguer
                  setSwipeOpenId(null)
                  return
                }
                openRow(r)
              }}
            >
              {e ? (
                <ExpenseItem expense={e} vehicleName={vehicleName(e.vehicle_id)} />
              ) : (
              <>
              {f.photo_path || f.localPhoto ? (
                <Thumb entry={f} alt="Photo de la pompe" />
              ) : (
                <div className={electric ? 'thumb ph elec' : 'thumb ph fuel'}>
                  {electric ? <BoltIcon size={22} /> : <PumpIcon size={22} />}
                </div>
              )}
              <div className="body">
                <div className="date">
                  {fmtDateTime(f.filled_at)} · {vehicleName(f.vehicle_id)}
                  {electric && <span className="badge badge-elec">⚡ Recharge</span>}
                  {f.is_draft && <span className="badge badge-draft">À compléter</span>}
                  {fillupStatus(f) === 'estimated' && (
                    <span className="badge badge-estim" title="kWh et coût estimés depuis les % de batterie">
                      Estimé
                    </span>
                  )}
                  <PendingBadge entry={f} />
                  {!f.is_full && !f.is_draft && (
                    <span className="badge badge-partial">{electric ? 'Partielle' : 'Partiel'}</span>
                  )}
                  <MissedBadge fillup={f} />
                </div>
                {f.is_draft ? (
                  <div className="sub" style={{ marginTop: 4 }}>
                    Photo enregistrée — touche ici pour encoder les chiffres
                  </div>
                ) : (
                  <>
                    <div className="nums">
                      {electric ? fmtKwh(f.liters) : fmtLiters(f.liters)} · {fmtEur(f.total_price)}
                    </div>
                    <div className="sub">
                      {conso
                        ? `${conso.km.toLocaleString('fr-FR')} km · ${
                            electric ? fmtConsoElec(conso.per100) : fmtConso(conso.per100)
                          } · ${electric ? fmtPricePerKwh(f.price_per_liter) : fmtPricePerL(f.price_per_liter)}`
                        : electric
                          ? fmtPricePerKwh(f.price_per_liter)
                          : fmtPricePerL(f.price_per_liter)}
                    </div>
                    <div className="sub2">
                      {fmtKm(f.odometer_km)}
                      {f.place ? ` · ${f.place}` : ''}
                      {f.created_by_email ? ` · ${f.created_by_email.split('@')[0]}` : ''}
                    </div>
                  </>
                )}
              </div>
              </>
              )}
            </button>
          </SwipeRow>
        )
      })}
          </div>
        </Fragment>
      ))}
      </div>

      {hasOlder && (
        <button className="btn-ghost btn-year" onClick={() => setYearsBack((y) => y + 1)}>
          Charger {cutoffYear - 1}
        </button>
      )}

      {editing?.e && (
        <div className="page-modal" role="dialog" aria-modal="true" aria-label="Édition de la dépense">
          <ExpenseForm
            key={editing.id}
            initial={editing.e}
            vehicles={vehicles}
            fillups={allFillups}
            defaultVehicleId={editing.e.vehicle_id}
            userEmail={userEmail}
            onDelete={() => requestDelete(editing)}
            showToast={showToast}
            onClose={() => setEditingId(null)}
            onSaved={({ status }) => {
              onChanged()
              // refusée : l'éditeur reste ouvert, le nouveau motif s'affiche en haut
              if (status === 'refused') return showToast('Le serveur refuse encore cette saisie', 'err')
              setEditingId(null)
              showToast(
                status === 'queued'
                  ? 'Gardé sur le téléphone — synchronisation dès que possible'
                  : 'Dépense modifiée ✓',
              )
            }}
          />
        </div>
      )}

      {editing?.f && (
        <div className="page-modal" role="dialog" aria-modal="true" aria-label="Édition du plein">
          <Editor
            key={editing.id}
            fillup={editing.f}
            vehicles={vehicles}
            allFillups={allFillups}
            onDeleteRequest={() => requestDelete(editing)}
            showToast={showToast}
            onDone={() => {
              setEditingId(null)
              onChanged()
            }}
          />
        </div>
      )}
    </>
  )
}
