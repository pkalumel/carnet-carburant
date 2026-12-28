import { useMemo } from 'react'
import { categoryLabel, dayToDate, totalExpenses } from '../lib/expenses'
import { summarize } from '../lib/stats'
import {
  fmtDate, fmtDateTime, fmtEur, fmtKwh, fmtLiters, fmtPricePerKwh, fmtPricePerL,
} from '../lib/format'
import { energiesFor } from '../lib/types'
import type { SaveStatus } from '../lib/sync'
import type { Expense, Fillup, Vehicle } from '../lib/types'
import { usePhoto } from '../lib/usePhoto'
import AnimatedNumber from './AnimatedNumber'
import QuickCapture from './QuickCapture'
import { Meter } from './chartKit'
import { CameraIcon, HistoryIcon, PumpIcon } from './icons'

interface Props {
  vehicles: Vehicle[]
  /** Pleins filtrés par le chip véhicule : ce que l'accueil résume */
  fillups: Fillup[]
  /** Autres dépenses, filtrées de même */
  expenses: Expense[]
  vehicleFilter: string
  userEmail: string | null
  showToast: (msg: string, kind?: 'ok' | 'err') => void
  onSaved: (saved: { id: string; status: SaveStatus }) => void
  onLocated: () => void
  onOpenHistory: () => void
  /** ouvre directement l'éditeur d'un brouillon dans l'Historique */
  onOpenDraft: (id: string) => void
}

const num = (v: number | null, digits: number) =>
  v == null
    ? '—'
    : v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })

function DraftThumb({ fillup }: { fillup: Fillup }) {
  const url = usePhoto(fillup)
  if (url) return <img className="thumb" src={url} alt="" />
  return (
    <div className={fillup.energy === 'electric' ? 'thumb ph elec' : 'thumb ph fuel'}>
      <CameraIcon size={22} />
    </div>
  )
}

export default function Home({
  vehicles, fillups, expenses, vehicleFilter, userEmail, showToast, onSaved, onLocated, onOpenHistory, onOpenDraft,
}: Props) {
  const real = useMemo(() => fillups.filter((f) => !f.is_draft), [fillups])
  const drafts = useMemo(() => fillups.filter((f) => f.is_draft), [fillups])

  // Dépense du mois en cours + delta vs mois précédent (dates locales)
  const { monthCost, monthFuel, monthElec, monthOther, monthName, prevCost, prevName } = useMemo(() => {
    const now = new Date()
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    let cost = 0
    let fuel = 0
    let elec = 0
    let pCost = 0
    for (const f of real) {
      const d = new Date(f.filled_at)
      if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) {
        cost += f.total_price ?? 0
        if (f.energy === 'electric') elec += 1
        else fuel += 1
      } else if (d.getFullYear() === prev.getFullYear() && d.getMonth() === prev.getMonth()) {
        pCost += f.total_price ?? 0
      }
    }
    // Montants payés ce mois-ci : l'étalement ne concerne que le coût de la voiture
    const paidIn = (m: Date) =>
      totalExpenses(
        expenses.filter((e) => {
          const d = dayToDate(e.spent_on)
          return d.getFullYear() === m.getFullYear() && d.getMonth() === m.getMonth()
        }),
      )
    const other = paidIn(now)
    cost += other
    pCost += paidIn(prev)
    return {
      monthCost: cost,
      monthOther: other,
      monthFuel: fuel,
      monthElec: elec,
      monthName: now.toLocaleDateString('fr-FR', { month: 'long' }),
      prevCost: pCost,
      prevName: prev.toLocaleDateString('fr-FR', { month: 'long' }),
    }
  }, [real, expenses])

  const deltaPct = prevCost > 0 ? ((monthCost - prevCost) / prevCost) * 100 : null

  // Un compteur par énergie que les véhicules affichés peuvent recevoir :
  // pas de « 0 recharge » pour une essence, ni de « 0 plein » pour une électrique.
  const energies = vehicles
    .filter((v) => vehicleFilter === 'all' || v.id === vehicleFilter)
    .flatMap((v) => energiesFor(v.fuel))
  const showFuel = monthFuel > 0 || energies.includes('fuel')
  const showElec = monthElec > 0 || energies.includes('electric')

  const summary = useMemo(() => summarize(fillups), [fillups])

  // Dernier plein + comparaison à MA moyenne 6 mois (même véhicule, même énergie)
  const last = real.find((f) => f.liters != null) ?? null
  const avg6 = useMemo(() => {
    if (!last) return null
    const cutoff = new Date()
    cutoff.setMonth(cutoff.getMonth() - 6)
    const iso = cutoff.toISOString()
    const prices = real
      .filter(
        (f) =>
          f.vehicle_id === last.vehicle_id &&
          f.energy === last.energy &&
          f.price_per_liter != null &&
          f.filled_at >= iso &&
          f.id !== last.id,
      )
      .map((f) => f.price_per_liter as number)
    if (prices.length === 0) return null
    return prices.reduce((s, p) => s + p, 0) / prices.length
  }, [real, last])
  const trendCts =
    last?.price_per_liter != null && avg6 != null ? (last.price_per_liter - avg6) * 100 : null

  const vehicleName = (id: string) => vehicles.find((v) => v.id === id)?.name ?? '—'
  // Dernières saisies, tous types confondus
  const recent = [
    ...real.slice(0, 3).map((f) => ({ id: f.id, at: new Date(f.filled_at).getTime(), f, e: null })),
    ...expenses.slice(0, 3).map((e) => ({ id: e.id, at: dayToDate(e.spent_on).getTime(), f: null, e })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 3)

  return (
    <>
      <section className="card">
        <h2>Ce mois-ci</h2>
        <div className="meter-lead-row">
          <div className="meter-big lead">
            <AnimatedNumber value={monthCost} />
            <span className="meter-unit">€</span>
          </div>
          <div className="meter-label">
            Dépensé en {monthName}
            {deltaPct != null && Math.abs(deltaPct) >= 1 && (
              <span className={deltaPct > 0 ? 'trend up' : 'trend down'}>
                {deltaPct > 0 ? '▲' : '▼'} {num(Math.abs(deltaPct), 0)} % vs {prevName}
              </span>
            )}
          </div>
        </div>
        <div className="meter-row">
          {showFuel && (
            <Meter value={String(monthFuel)} label={monthFuel > 1 ? 'Pleins ce mois' : 'Plein ce mois'} />
          )}
          {showElec && (
            <Meter value={String(monthElec)} label={monthElec > 1 ? 'Recharges ce mois' : 'Recharge ce mois'} />
          )}
          {monthOther > 0 && <Meter value={num(monthOther, 0)} unit="€" label="Autres dépenses" />}
        </div>
        <div className="meter-row">
          {summary.avgConso != null && (
            <Meter value={num(summary.avgConso, 1)} unit="L/100" label="Conso moyenne" />
          )}
          {summary.avgConso == null && summary.avgConsoElec != null && (
            <Meter value={num(summary.avgConsoElec, 1)} unit="kWh/100" label="Conso moyenne" />
          )}
          {summary.costPerKm != null && (
            <Meter value={num(summary.costPerKm * 100, 1)} unit="c€/km" label="Énergie au km" />
          )}
          {summary.avgConso == null && summary.avgConsoElec == null && summary.costPerKm == null && (
            <span className="meter-encourage">
              Encore 1 plein complet et ta conso apparaît.
            </span>
          )}
        </div>
      </section>

      <div className="home-actions">
        <QuickCapture
          vehicles={vehicles}
          vehicleId={vehicleFilter !== 'all' ? vehicleFilter : null}
          userEmail={userEmail}
          variant="button"
          onSaved={onSaved}
          onLocated={onLocated}
          showToast={showToast}
        />
      </div>

      {drafts.length > 0 && (
        <section className="card">
          <h2>
            À compléter
            <span className="badge badge-draft">{drafts.length}</span>
          </h2>
          {drafts.map((f) => (
            <div key={f.id} className="fillup-item">
              <DraftThumb fillup={f} />
              <div className="body">
                <div className="date">
                  {fmtDateTime(f.filled_at)} · {vehicleName(f.vehicle_id)}
                </div>
                <div className="sub">Recopie les chiffres de la {f.energy === 'electric' ? 'borne' : 'pompe'}</div>
              </div>
              <button className="btn-ghost btn-complete" onClick={() => onOpenDraft(f.id)}>
                Compléter
              </button>
            </div>
          ))}
        </section>
      )}

      {recent.length > 0 ? (
        <section className="card">
          <h2>Dernières saisies</h2>
          {recent.map(({ f, e }) => f ? (
            <div key={f.id} className="fillup-item">
              <div className="body">
                <div className="date">
                  {fmtDateTime(f.filled_at)} · {vehicleName(f.vehicle_id)}
                </div>
                <div className="sub">
                  {f.energy === 'electric' ? fmtKwh(f.liters) : fmtLiters(f.liters)} ·{' '}
                  {fmtEur(f.total_price)} ·{' '}
                  {f.energy === 'electric'
                    ? fmtPricePerKwh(f.price_per_liter)
                    : fmtPricePerL(f.price_per_liter)}
                  {f.id === last?.id && trendCts != null && Math.abs(trendCts) >= 0.05 && (
                    <span className={trendCts > 0 ? 'trend up' : 'trend down'}>
                      {trendCts > 0 ? '▲' : '▼'} {num(Math.abs(trendCts), 1)} cts vs ta moyenne 6 mois
                    </span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div key={e.id} className="fillup-item">
              <div className="body">
                <div className="date">
                  {fmtDate(dayToDate(e.spent_on).toISOString())} · {vehicleName(e.vehicle_id)}
                </div>
                <div className="sub">
                  {categoryLabel(e.category)} · {fmtEur(e.amount)}
                </div>
              </div>
            </div>
          ))}
          <div className="row-actions">
            <button className="btn-ghost" onClick={onOpenHistory}>
              <HistoryIcon size={18} /> Tout l’historique
            </button>
          </div>
        </section>
      ) : (
        <div className="card empty">
          <div className="empty-ico">
            <PumpIcon size={30} />
          </div>
          <div className="empty-title">Aucun plein pour l’instant</div>
          Photographie la pompe avec le bouton Photo, ou saisis ton premier plein avec le « + » en bas de l’écran.
        </div>
      )}

    </>
  )
}
