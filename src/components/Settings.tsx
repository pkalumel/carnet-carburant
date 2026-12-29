import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useTheme, type ThemePref } from '../lib/theme'
import { categoryLabel, dayToDate } from '../lib/expenses'
import { photoReadingOn, setPhotoReading } from '../lib/photoReading'
import type { Expense, Fillup, Purchase, Vehicle } from '../lib/types'
import VehicleManager from './VehicleManager'
import ShareManager from './ShareManager'
import { DownloadIcon, KeyIcon, LogoutIcon, ShieldIcon } from './icons'

interface Props {
  vehicles: Vehicle[]
  fillups: Fillup[]
  expenses: Expense[]
  purchases: Purchase[]
  userId: string
  userEmail: string | null
  isAdmin: boolean
  onOpenAdmin: () => void
  onChanged: () => void
  showToast: (msg: string, kind?: 'ok' | 'err') => void
}

/** CSV « Excel FR » : séparateur ; virgule décimale, BOM UTF-8 */
function buildCsv(fillups: Fillup[], expenses: Expense[], vehicles: Vehicle[]): string {
  const byId = (id: string) => vehicles.find((v) => v.id === id)
  const dec = (v: number | null) => (v == null ? '' : String(v).replace('.', ','))
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const rows = [
    'date;vehicule;carburant;energie;litres_ou_kwh;prix_total_eur;prix_unitaire_eur;compteur_km;plein_complet;estimation;batterie_avant_pct;batterie_apres_pct;lieu;notes;auteur;depense;reparti_sur_mois;oubli_avant',
    ...fillups
      .filter((f) => !f.is_draft)
      .map((f) =>
        [
          new Date(f.filled_at).toLocaleString('fr-FR'),
          esc(byId(f.vehicle_id)?.name ?? f.vehicle_id),
          esc(byId(f.vehicle_id)?.fuel ?? ''),
          f.energy === 'electric' ? 'recharge' : 'carburant',
          dec(f.liters),
          dec(f.total_price),
          dec(f.price_per_liter != null ? Math.round(f.price_per_liter * 1000) / 1000 : null),
          f.odometer_km ?? '',
          f.is_full ? 'oui' : 'non',
          f.liters_estimated ? 'oui' : 'non',
          f.battery_before_pct ?? '',
          f.battery_after_pct ?? '',
          esc(f.place ?? ''),
          esc(f.notes ?? ''),
          esc(f.created_by_email ?? ''),
          '',
          '',
          f.missed_before ? 'oui' : 'non',
        ].join(';'),
      ),
    // mêmes colonnes : ce qui ne concerne qu'un plein reste vide
    ...expenses.map((e) =>
      [
        dayToDate(e.spent_on).toLocaleDateString('fr-FR'),
        esc(byId(e.vehicle_id)?.name ?? e.vehicle_id),
        esc(byId(e.vehicle_id)?.fuel ?? ''),
        'depense', '', dec(e.amount), '',
        e.odometer_km ?? '',
        '', '', '', '', '',
        esc(e.notes ?? ''),
        esc(e.created_by_email ?? ''),
        categoryLabel(e.category),
        e.spread_months ?? '',
        '',
      ].join(';'),
    ),
  ]
  return '﻿' + rows.join('\r\n')
}

export default function Settings({ vehicles, fillups, expenses, purchases, userId, userEmail, isAdmin, onOpenAdmin, onChanged, showToast }: Props) {
  const [theme, setTheme] = useTheme()
  const [readPhotos, setReadPhotos] = useState(photoReadingOn)
  const [newPassword, setNewPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const realCount = fillups.filter((f) => !f.is_draft).length + expenses.length

  function exportCsv() {
    const blob = new Blob([buildCsv(fillups, expenses, vehicles)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `carbuvolt-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault()
    if (newPassword.length < 6) {
      showToast('6 caractères minimum', 'err')
      return
    }
    setBusy(true)
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) throw error
      setNewPassword('')
      showToast('Mot de passe modifié ✓')
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Modification impossible', 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="settings-grid">
      <VehicleManager vehicles={vehicles} fillups={fillups} expenses={expenses} purchases={purchases} userId={userId} onChanged={onChanged} showToast={showToast} />

      <div className="settings-aside">
      {isAdmin && (
        <section className="card">
          <h2>Administration</h2>
          <p className="settings-note">
            Comptes, activité et santé du service — réservé aux administrateurs.
          </p>
          <button className="btn-ghost" style={{ width: '100%' }} onClick={onOpenAdmin}>
            <ShieldIcon /> Ouvrir la console d’administration
          </button>
        </section>
      )}

      <section className="card">
        <h2>Apparence</h2>
        <div className="seg" role="radiogroup" aria-label="Thème">
          {(
            [
              ['auto', 'Auto'],
              ['light', 'Clair'],
              ['dark', 'Sombre'],
            ] as [ThemePref, string][]
          ).map(([value, label]) => (
            <button
              key={value}
              className={theme === value ? 'active' : ''}
              onClick={() => setTheme(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="settings-note" style={{ marginTop: 10, marginBottom: 0 }}>
          « Auto » suit le réglage clair/sombre du téléphone.
        </p>
      </section>

      <section className="card">
        <h2>Lecture des photos</h2>
        <div className="seg" role="radiogroup" aria-label="Lecture des photos">
          {(
            [
              [true, 'Automatique'],
              [false, 'Désactivée'],
            ] as [boolean, string][]
          ).map(([on, label]) => (
            <button
              key={label}
              className={readPhotos === on ? 'active' : ''}
              onClick={() => {
                setPhotoReading(on)
                setReadPhotos(on)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="settings-note" style={{ marginTop: 10, marginBottom: 0 }}>
          Les litres ou kWh et le prix se remplissent d’après la photo de la pompe, de la borne ou du
          ticket. La lecture se fait sur ce téléphone, aucun service extérieur ne reçoit la photo. Le
          lecteur se télécharge au premier usage (15 Mo).
        </p>
      </section>

      <ShareManager
        vehicles={vehicles}
        userId={userId}
        userEmail={userEmail}
        showToast={showToast}
        onChanged={onChanged}
      />

      <section className="card">
        <h2>Données</h2>
        <p className="settings-note">
          {realCount === 0
            ? 'Aucune saisie à exporter pour l’instant.'
            : realCount === 1
              ? '1 saisie enregistrée.'
              : `${realCount} saisies enregistrées.`}{' '}
          L’export CSV s’ouvre dans Excel, Numbers ou Google Sheets.
        </p>
        <button className="btn-ghost" style={{ width: '100%' }} onClick={exportCsv} disabled={realCount === 0}>
          <DownloadIcon /> Exporter toutes les saisies en CSV
        </button>
      </section>

      <section className="card">
        <h2>Compte</h2>
        <p className="settings-note">Connecté en tant que <strong>{userEmail ?? '—'}</strong></p>
        <form onSubmit={changePassword}>
          <label className="field">
            <span className="lbl">Nouveau mot de passe</span>
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              placeholder="6 caractères minimum"
            />
          </label>
          <button className="btn-ghost" style={{ width: '100%' }} disabled={busy || newPassword.length === 0}>
            <KeyIcon /> Changer le mot de passe
          </button>
        </form>
        <button
          className="btn-ghost btn-danger"
          style={{ width: '100%', marginTop: 12 }}
          onClick={() => void supabase.auth.signOut()}
        >
          <LogoutIcon /> Se déconnecter
        </button>
      </section>
      </div>
    </div>
  )
}
