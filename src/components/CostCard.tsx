import type { CarCost, CostKey } from '../lib/cost'
import { categoryLabel } from '../lib/expenses'
import { fmtEur } from '../lib/format'
import { Meter } from './chartKit'

const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
const day = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

const percent = (part: number) => (part > 0 && part < 0.005 ? '< 1 %' : `${nf0.format(part * 100)} %`)

const label = (key: CostKey) =>
  key === 'energy' ? 'Carburant et recharges' : key === 'purchase' ? 'Perte de valeur' : categoryLabel(key)

/** Tout ce que coûte la voiture sur la période : par mois, au km, et poste par poste */
export default function CostCard({ cost, several }: { cost: CarCost; several: boolean }) {
  const { total, perMonth, perKm, km, shares } = cost
  const max = Math.max(...shares.map((s) => s.amount), 0)
  return (
    <section className="card">
      <h2>{several ? 'Coût des voitures' : 'Coût de la voiture'}</h2>
      <div className="meter-lead-row">
        <div className="meter-big lead">
          {nf0.format(perMonth ?? total)}
          <span className="meter-unit">{perMonth != null ? '€/mois' : '€'}</span>
        </div>
        <div className="meter-label">Tout compris</div>
        <div className="cost-period">
          Du {day(cost.from)} au {day(cost.to)}
          {perMonth == null && '. Le coût par mois s’affiche après 30 jours de saisies.'}
        </div>
      </div>
      <div className="meter-row">
        {perMonth != null && <Meter value={nf0.format(total)} unit="€" label="Sur la période" />}
        {perKm != null && <Meter value={nf1.format(perKm * 100)} unit="c€/km" label="Coût au km" />}
        {km != null && <Meter value={`≈\u00a0${nf0.format(km)}`} unit="km" label="Parcourus" />}
      </div>

      {shares.length > 0 && total > 0 && (
        <ul className="cost-shares">
          {shares.map((s) => (
            <li key={s.key}>
              <span className="cost-name">{label(s.key)}</span>
              <span className="cost-amount">
                {fmtEur(s.amount)}
                <span className="cost-pct">{percent(s.amount / total)}</span>
              </span>
              <span className="cost-track" aria-hidden>
                <span style={{ width: `${max > 0 ? Math.max(0, (s.amount / max) * 100) : 0}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}

      {!cost.hasPurchase && (
        <p className="chart-note">
          {several ? 'Le prix d’achat manque pour au moins une voiture' : 'Prix d’achat non compté'}. Le
          propriétaire l’ajoute dans Réglages → Véhicules.
        </p>
      )}
      {cost.resalePassed && (
        <p className="chart-note">
          La date de revente prévue est passée : la perte de valeur ne compte plus. Mets-la à jour dans
          Réglages → Véhicules.
        </p>
      )}
      {cost.energySince && (
        <p className="chart-note">
          Les pleins ne commencent que le {day(cost.energySince)} : l’énergie d’avant manque dans ce coût.
        </p>
      )}
    </section>
  )
}
