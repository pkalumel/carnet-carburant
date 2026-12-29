import { useMemo, useState } from 'react'
import {
  Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { carCost, sumCosts } from '../lib/cost'
import { toDay, totalExpenses } from '../lib/expenses'
import { consumptionSeries, monthlyCostsByVehicle, movingAverage, priceSeries, summarize } from '../lib/stats'
import { fmtConso, fmtConsoElec, fmtEur, fmtKm, fmtPricePerKwh, fmtPricePerL } from '../lib/format'
import { ACTIVE_DOT, AXIS, CURSOR, GRID, SERIES } from '../lib/chartTheme'
import { Meter, Tip } from './chartKit'
import CostCard from './CostCard'
import type { Expense, Fillup, Purchase, Vehicle } from '../lib/types'

interface Props {
  fillups: Fillup[]
  expenses: Expense[]
  purchases: Purchase[]
  vehicles: Vehicle[]
  vehicleFilter: string
}

type Period = '3m' | '12m' | 'all'

const num = (v: number | null, digits: number) =>
  v == null
    ? '—'
    : v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits })

const monthLabel = (m: string) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' })
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

const SPARSE_NOTE = (
  <p className="chart-note">Encore quelques pleins et la courbe s’anime.</p>
)

export default function Stats({ fillups, expenses, purchases, vehicles, vehicleFilter }: Props) {
  const [period, setPeriod] = useState<Period>('12m')

  const since = useMemo(() => {
    if (period === 'all') return null
    const cutoff = new Date()
    cutoff.setMonth(cutoff.getMonth() - (period === '3m' ? 3 : 12))
    return cutoff
  }, [period])
  const scoped = useMemo(
    () => (since ? fillups.filter((f) => f.filled_at >= since.toISOString()) : fillups),
    [fillups, since],
  )
  const paid = useMemo(
    () => (since ? expenses.filter((e) => e.spent_on >= toDay(since)) : expenses),
    [expenses, since],
  )

  // Coût complet, véhicule par véhicule : une dépense étalée payée avant la
  // période y compte aussi, d'où les listes entières
  const cost = useMemo(
    () =>
      sumCosts(
        vehicles.flatMap((v) => {
          const mine = <T extends { vehicle_id: string }>(rows: T[]) => rows.filter((r) => r.vehicle_id === v.id)
          return (
            carCost(
              { fillups: mine(fillups), expenses: mine(expenses), purchase: mine(purchases)[0] },
              since,
            ) ?? []
          )
        }),
      ),
    [vehicles, fillups, expenses, purchases, since],
  )

  const summary = summarize(scoped, vehicles)
  const totalPaid = summary.totalSpent + totalExpenses(paid)
  const singleVehicle = vehicleFilter !== 'all'
  const vehicleColor = new Map(vehicles.map((v, i) => [v.id, SERIES[i % SERIES.length]]))
  const hasFuel = scoped.some((f) => !f.is_draft && f.energy === 'fuel')
  const hasElec = scoped.some((f) => !f.is_draft && f.energy === 'electric')

  const months = useMemo(
    () =>
      monthlyCostsByVehicle(scoped, paid).map((m) => ({
        ...m.totals,
        label: monthLabel(m.month),
        tip: [
          monthLabel(m.month),
          ...vehicles
            .filter((v) => m.totals[v.id])
            .map((v) => `${v.name} ${fmtEur(m.totals[v.id])}`),
          ...(Object.keys(m.totals).length > 1 ? [`Total ${fmtEur(m.total)}`] : []),
        ].join('\n'),
      })),
    [scoped, paid, vehicles],
  )

  const conso = useMemo(() => {
    if (!singleVehicle) return []
    const pts = consumptionSeries(scoped)
    const ma = movingAverage(pts.map((p) => p.per100))
    return pts.map((p, i) => ({
      ...p,
      ma: ma[i],
      label: dayLabel(p.date),
      tip: `${dayLabel(p.date)}\n${fmtConso(p.per100)} sur ${fmtKm(p.km)}`,
    }))
  }, [scoped, singleVehicle])
  const battery = vehicles.find((v) => v.id === vehicleFilter)?.battery_kwh ?? null
  const consoElec = singleVehicle
    ? consumptionSeries(scoped, 'electric', battery).map((p) => ({
        ...p,
        label: dayLabel(p.date),
        tip: `${dayLabel(p.date)}\n${fmtConsoElec(p.per100)} sur ${fmtKm(p.km)}`,
      }))
    : []
  const prices = singleVehicle
    ? priceSeries(scoped).map((p) => ({
        ...p,
        label: dayLabel(p.date),
        tip: `${dayLabel(p.date)}\n${fmtPricePerL(p.price)}`,
      }))
    : []
  const pricesElec = singleVehicle
    ? priceSeries(scoped, 'electric').map((p) => ({
        ...p,
        label: dayLabel(p.date),
        tip: `${dayLabel(p.date)}\n${fmtPricePerKwh(p.price)}`,
      }))
    : []

  const stackedVehicles = vehicles.filter((v) => months.some((m) => (m as Record<string, unknown>)[v.id]))

  if (fillups.length === 0 && expenses.length === 0) {
    return (
      <div className="card empty">
        <div className="empty-ico">
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 20V4" />
            <path d="M4 20h16" />
            <path d="M7.5 15.5l3.5-4 3 2.5 4.5-6" />
          </svg>
        </div>
        <div className="empty-title">Pas encore de statistiques</div>
        Elles apparaîtront après les premières saisies.
      </div>
    )
  }

  return (
    <>
      <div className="seg" role="tablist" aria-label="Période">
        {(['3m', '12m', 'all'] as const).map((p) => (
          <button
            key={p}
            className={period === p ? 'active' : ''}
            onClick={() => setPeriod(p)}
          >
            {p === '3m' ? '3 mois' : p === '12m' ? '12 mois' : 'Tout'}
          </button>
        ))}
      </div>

      <div className="stats-grid">
      {cost && <CostCard cost={cost} several={!singleVehicle && vehicles.length > 1} />}

      {singleVehicle && conso.length > 0 && (
        <section className="card">
          <h2>Consommation</h2>
          <div className="kpi-row">
            <span className="kpi-val">{num(summary.avgConso, 1)}</span>
            <span className="kpi-sub">L/100 km · moyenne mobile en jaune</span>
          </div>
          {conso.length < 3 ? SPARSE_NOTE : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={conso} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={44} domain={['auto', 'auto']} />
              <Tooltip content={<Tip />} cursor={{ stroke: GRID }} />
              <Line isAnimationActive={false} type="monotone" dataKey="per100" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3, fill: SERIES[0], strokeWidth: 0 }} activeDot={{ r: 5, fill: 'var(--ink)' }} />
              <Line isAnimationActive={false} type="monotone" dataKey="ma" stroke="var(--accent)" strokeWidth={2} dot={false} activeDot={false} />
            </LineChart>
          </ResponsiveContainer>
          )}
        </section>
      )}

      {months.length > 0 && (
        <section className="card">
          <h2>Dépense par mois</h2>
          <div className="kpi-row">
            <span className="kpi-val">{num(totalPaid, 0)}</span>
            <span className="kpi-sub">€ payés sur la période</span>
          </div>
          {months.length < 3 ? SPARSE_NOTE : (
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={months} margin={{ top: 8, right: 8, left: -6, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={44} />
              <Tooltip content={<Tip />} cursor={{ fill: CURSOR }} />
              {(singleVehicle ? vehicles.filter((v) => v.id === vehicleFilter) : stackedVehicles).map((v, i, arr) => (
                <Bar
                  key={v.id}
                  isAnimationActive={false}
                  dataKey={v.id}
                  stackId="mois"
                  fill={vehicleColor.get(v.id)}
                  radius={i === arr.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]}
                  maxBarSize={36}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
          )}
          {!singleVehicle && stackedVehicles.length > 1 && (
            <div className="legend">
              {stackedVehicles.map((v) => (
                <span key={v.id} className="legend-item">
                  <span className="dot" style={{ background: vehicleColor.get(v.id) }} />
                  {v.name}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {singleVehicle && prices.length > 1 && (
        <section className="card">
          <h2>Prix du litre</h2>
          <div className="kpi-row">
            <span className="kpi-val">{num(summary.avgPricePerLiter, 3)}</span>
            <span className="kpi-sub">€/L en moyenne</span>
          </div>
          {prices.length < 3 ? SPARSE_NOTE : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={prices} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={48} domain={['auto', 'auto']} tickFormatter={(v: number) => v.toFixed(2)} />
              <Tooltip content={<Tip />} cursor={{ stroke: GRID }} />
              <Line isAnimationActive={false} type="monotone" dataKey="price" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3, fill: SERIES[0], strokeWidth: 0 }} activeDot={{ r: 5, fill: ACTIVE_DOT }} />
            </LineChart>
          </ResponsiveContainer>
          )}
        </section>
      )}

      <section className="card hero">
        <h2>En résumé</h2>
        <div className="meter-lead-row">
          <div className="meter-big lead">
            {num(totalPaid, 2)}
            <span className="meter-unit">€</span>
          </div>
          <div className="meter-label">Total dépensé</div>
        </div>
        <div className="meter-row">
          {summary.avgConso != null && (
            <Meter value={num(summary.avgConso, 1)} unit="L/100" label={hasElec ? 'Conso carburant' : 'Conso moyenne'} />
          )}
          {summary.avgConsoElec != null && (
            <Meter value={num(summary.avgConsoElec, 1)} unit="kWh/100" label={hasFuel ? 'Conso élec' : 'Conso moyenne'} />
          )}
          {summary.costPerKm != null && (
            <Meter value={num(summary.costPerKm * 100, 1)} unit="c€/km" label="Énergie au km" />
          )}
          {summary.avgPricePerLiter != null && (
            <Meter value={num(summary.avgPricePerLiter, 3)} unit="€/L" label={hasElec ? 'Prix du litre' : 'Prix moyen'} />
          )}
          {summary.avgPricePerKwh != null && (
            <Meter value={num(summary.avgPricePerKwh, 3)} unit="€/kWh" label={hasFuel ? 'Prix du kWh' : 'Prix moyen'} />
          )}
        </div>
        {summary.avgConso == null && summary.avgConsoElec == null && (
          <p className="hero-note">
            La consommation se calcule entre deux pleins (ou charges) complets avec kilométrage relevé,
            ou entre deux charges partielles dont le % après est noté
            {singleVehicle ? '.' : ' — choisis un véhicule en haut pour la voir.'}
          </p>
        )}
      </section>

      {singleVehicle && consoElec.length > 0 && (
        <section className="card">
          <h2>Consommation électrique (kWh/100 km)</h2>
          {consoElec.length < 3 ? SPARSE_NOTE : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={consoElec} margin={{ top: 8, right: 8, left: -4, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={44} domain={['auto', 'auto']} />
              <Tooltip content={<Tip />} cursor={{ stroke: GRID }} />
              <Line isAnimationActive={false} type="monotone" dataKey="per100" stroke={SERIES[3]} strokeWidth={2} dot={{ r: 3, fill: SERIES[3], strokeWidth: 0 }} activeDot={{ r: 5, fill: ACTIVE_DOT }} />
            </LineChart>
          </ResponsiveContainer>
          )}
        </section>
      )}

      {singleVehicle && pricesElec.length > 1 && (
        <section className="card">
          <h2>Prix du kWh (€/kWh)</h2>
          {pricesElec.length < 3 ? SPARSE_NOTE : (
          <ResponsiveContainer width="100%" height={200}>
            <LineChart data={pricesElec} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} />
              <YAxis tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={48} domain={['auto', 'auto']} tickFormatter={(v: number) => v.toFixed(2)} />
              <Tooltip content={<Tip />} cursor={{ stroke: GRID }} />
              <Line isAnimationActive={false} type="monotone" dataKey="price" stroke={SERIES[3]} strokeWidth={2} dot={{ r: 3, fill: SERIES[3], strokeWidth: 0 }} activeDot={{ r: 5, fill: ACTIVE_DOT }} />
            </LineChart>
          </ResponsiveContainer>
          )}
        </section>
      )}

      {!singleVehicle && vehicles.length > 1 && (
        <section className="card">
          <h2>Par véhicule</h2>
          {vehicles.map((v) => {
            const s = summarize(scoped.filter((f) => f.vehicle_id === v.id), [v])
            const others = paid.filter((e) => e.vehicle_id === v.id)
            const consoTxt =
              [
                s.avgConso != null ? fmtConso(s.avgConso) : null,
                s.avgConsoElec != null ? fmtConsoElec(s.avgConsoElec) : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'conso —'
            return (
              <div key={v.id} className="fillup-item">
                <div className="body">
                  <div className="nums">
                    <span className="dot" style={{ background: vehicleColor.get(v.id), marginRight: 8 }} />
                    {v.name}
                  </div>
                  <div className="sub">
                    {s.count + others.length === 0
                      ? 'aucune saisie sur la période'
                      : [
                          s.count > 0 && `${s.count} plein${s.count > 1 ? 's' : ''}`,
                          others.length > 0 && `${others.length} dépense${others.length > 1 ? 's' : ''}`,
                          fmtEur(s.totalSpent + totalExpenses(others)),
                          consoTxt,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                  </div>
                </div>
              </div>
            )
          })}
        </section>
      )}
      </div>
    </>
  )
}
