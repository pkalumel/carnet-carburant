import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { emailLinkType, storedSession, supabase } from './lib/supabase'
import { loadFillups, loadLocalFillups, loadLocalVehicles, loadVehicles } from './lib/db'
import { checkIsAdmin } from './lib/adminDb'
import { claimShares } from './lib/sharesDb'
import { listOutbox } from './lib/outbox'
import { flushOutbox, onSyncChange, type SaveStatus } from './lib/sync'
import type { Fillup, Vehicle } from './lib/types'
import AuthScreen from './components/AuthScreen'
import SetPasswordScreen from './components/SetPasswordScreen'
import Splash from './components/Splash'
import FillupForm from './components/FillupForm'
import Home from './components/Home'
import History from './components/History'
import Settings from './components/Settings'
import VehicleManager from './components/VehicleManager'
import { GearIcon, HistoryIcon, HomeIcon, PlusIcon, PumpIcon, StatsIcon } from './components/icons'
import { FILL_COUNT_KEY, useInstallBanner, usePwaUpdate } from './lib/pwa'
import { PULL_THRESHOLD, usePullToRefresh } from './lib/usePullToRefresh'

const Stats = lazy(() => import('./components/Stats'))
const Admin = lazy(() => import('./components/Admin'))

type Tab = 'new' | 'history' | 'stats' | 'settings' | 'admin'

const VEHICLE_KEY = 'carnet:vehicle'
/** Nouvel essai des saisies en attente : un réseau faible ne déclenche pas « online » */
const RETRY_MS = 60_000

// Raccourci PWA (?action=new|recharge) capturé avant le premier rendu
const bootAction = new URLSearchParams(window.location.search).get('action')
if (bootAction) window.history.replaceState({}, '', window.location.pathname)

export default function App() {
  // Ouverture immédiate avec le dernier compte connu, même sans réseau ; un lien
  // reçu par e-mail peut en désigner un autre, on attend alors sa session
  const [session, setSession] = useState<Session | null | undefined>(() =>
    emailLinkType ? undefined : (storedSession() ?? undefined),
  )
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [fillups, setFillups] = useState<Fillup[]>([])
  // Premier chargement accompli : avant lui, une liste vide veut dire
  // « pas encore chargé », pas « aucun véhicule » — on n'affiche rien
  // plutôt que de faire clignoter l'écran « Bienvenue ! » au démarrage.
  const [loaded, setLoaded] = useState(false)
  // Ni le serveur ni le téléphone n'ont pu donner les véhicules
  const [loadFailed, setLoadFailed] = useState(false)
  // Saisies à renvoyer (un refus attend une correction, pas un nouvel essai)
  const [hasUnsent, setHasUnsent] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [tab, setTab] = useState<Tab>('new')
  const [vehicleFilter, setVehicleFilter] = useState<string>(
    () => localStorage.getItem(VEHICLE_KEY) ?? 'all',
  )
  const [toast, setToast] = useState<{
    msg: string
    kind: 'ok' | 'err'
    action?: { label: string; onAction: () => void }
  } | null>(null)
  const toastTimer = useRef(0)
  const [isAdmin, setIsAdmin] = useState(false)
  // Brouillon à ouvrir directement dans l'éditeur de l'Historique
  const [draftToOpen, setDraftToOpen] = useState<string | null>(null)
  // Arrivée par lien d'invitation ou de récupération : le mot de passe se
  // définit avant d'entrer dans l'app.
  const [needsPassword, setNeedsPassword] = useState(
    () => emailLinkType === 'invite' || emailLinkType === 'recovery',
  )
  const update = usePwaUpdate()
  // Feuille de saisie GLOBALE : le « + » central l'ouvre depuis tout onglet
  const [entryOpen, setEntryOpen] = useState(bootAction === 'new' || bootAction === 'recharge')
  // Coche de succès : elle démarre AVANT la fermeture de la sheet pour rester visible
  const [successFlash, setSuccessFlash] = useState(false)
  const [fillCount, setFillCount] = useState(() => Number(localStorage.getItem(FILL_COUNT_KEY) ?? 0))
  const install = useInstallBanner(fillCount)

  const showToast = useCallback(
    (
      msg: string,
      kind: 'ok' | 'err' = 'ok',
      action?: { label: string; onAction: () => void },
      durationMs?: number,
    ) => {
      window.clearTimeout(toastTimer.current)
      setToast({ msg, kind, action })
      toastTimer.current = window.setTimeout(() => setToast(null), durationMs ?? 3500)
    },
    [],
  )

  // Session Supabase
  useEffect(() => {
    // « Aucune session » peut vouloir dire « pas de réseau pour la renouveler » :
    // on garde la dernière connue tant que supabase-js ne l'a pas effacée
    const apply = (s: Session | null) => {
      const next = s ?? storedSession()
      setSession((cur) => (cur && cur.access_token === next?.access_token ? cur : next))
    }
    void supabase.auth.getSession().then(({ data }) => apply(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => apply(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  // Un compte ne montre jamais les données d'un autre
  const accountId = session?.user.id
  useEffect(() => {
    setLoaded(false)
    setVehicles([])
    setFillups([])
  }, [accountId])

  const refreshSeq = useRef({ started: 0, shown: 0 })
  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current.started
    // Une réponse plus ancienne, arrivée en retard, n'écrase pas la plus récente
    const isLate = () => seq < refreshSeq.current.shown
    const showUnsent = async () => {
      const outbox = await listOutbox()
      if (!isLate()) setHasUnsent(outbox.some((i) => !i.refused))
    }
    setLoadFailed(false)

    // Ce que le téléphone sait déjà s'affiche sans attendre le serveur
    const [localV, localF] = await Promise.all([loadLocalVehicles(), loadLocalFillups()])
    if (isLate()) return
    refreshSeq.current.shown = seq
    setFillups(localF)
    if (localV.length > 0) {
      setVehicles((shown) => (shown.length > 0 ? shown : localV))
      setLoaded(true)
    }
    await showUnsent()

    let [v, f] = await Promise.all([loadVehicles(), loadFillups()])
    // Course possible juste après la connexion : la requête part avant que la
    // session soit active et retombe sur un cache vide alors que des pleins
    // existent. Un nouvel essai après un court délai suffit.
    if (v?.length === 0 && f.some((x) => !x.pending)) {
      await new Promise((r) => setTimeout(r, 800))
      ;[v, f] = await Promise.all([loadVehicles(), loadFillups()])
    }
    if (isLate()) return
    setFillups(f)
    if (v) {
      setVehicles(v)
      setLoaded(true)
    } else {
      setLoadFailed(true)
    }
    await showUnsent()
  }, [])

  /** Envoie ce qui attend et annonce ce qui est arrivé (l'écran suit via onSyncChange) */
  const sync = useCallback(async () => {
    const n = await flushOutbox()
    if (n > 0) showToast(n === 1 ? '1 saisie synchronisée ✓' : `${n} saisies synchronisées ✓`)
  }, [showToast])

  // Chargement initial + synchronisation au retour du réseau. L'affichage
  // n'attend pas l'envoi : une photo en attente peut prendre du temps.
  useEffect(() => {
    if (!session) return
    const unsubscribe = onSyncChange(() => void refresh())
    void refresh()
    void flushOutbox()
    const onOnline = () => {
      setOnline(true)
      void refresh()
      void sync()
    }
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      unsubscribe()
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [session, refresh, sync])

  // Tant qu'une saisie attend : nouvel essai chaque minute et au retour dans l'app
  useEffect(() => {
    if (!session || !hasUnsent) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void sync()
    }
    const timer = window.setInterval(onVisible, RETRY_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [session, hasUnsent, sync])

  useEffect(() => {
    localStorage.setItem(VEHICLE_KEY, vehicleFilter)
  }, [vehicleFilter])

  // Détection admin, indépendante de refresh() et de son retry : en cas
  // d'échec réseau l'onglet reste caché (la console est un usage en ligne).
  useEffect(() => {
    if (!session) {
      setIsAdmin(false)
      return
    }
    void checkIsAdmin().then(setIsAdmin)
  }, [session])

  // La feuille ouverte fige le défilement de la page derrière
  useEffect(() => {
    if (!entryOpen) return
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [entryOpen])

  // Rattache les invitations de partage en attente portant mon adresse
  // (inscription via le lien d'invitation OU inscription normale), puis
  // recharge si des partages viennent d'être récupérés.
  useEffect(() => {
    if (!session) return
    void claimShares().then((n) => {
      if (n > 0) void refresh()
    })
  }, [session, refresh])

  // Tirer la page vers le bas : resynchronise et recharge tout depuis le
  // serveur, et vérifie au passage si une nouvelle version de l'app existe
  // (la bannière « Mettre à jour » apparaît alors).
  const [reloadTick, setReloadTick] = useState(0)
  const pullRefresh = useCallback(async () => {
    if (!navigator.onLine) {
      showToast('Hors ligne — impossible d’actualiser', 'err')
      return
    }
    void navigator.serviceWorker?.getRegistration().then((r) => r?.update())
    // Pas de toast « À jour » : la pastille suffit ; on ne signale que
    // la synchronisation effective de saisies en attente.
    void sync()
    await refresh()
    void checkIsAdmin().then(setIsAdmin)
    setReloadTick((t) => t + 1)
  }, [refresh, showToast, sync])
  const { pull, refreshing } = usePullToRefresh(pullRefresh)

  if (session === undefined) return <Splash />
  if (!session) return <AuthScreen />
  if (needsPassword) {
    return (
      <>
        <SetPasswordScreen
          userEmail={session.user.email ?? null}
          invited={emailLinkType === 'invite'}
          onDone={() => setNeedsPassword(false)}
          showToast={showToast}
        />
        {toast && (
        <div className={`toast ${toast.kind}`}>
          {toast.msg}
          {toast.action && (
            <button
              className="toast-action"
              onClick={() => {
                toast.action?.onAction()
                setToast(null)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
      </>
    )
  }

  // Données pas encore là : on prolonge l'écran de lancement plutôt que de
  // faire clignoter l'onboarding « Bienvenue ! » ou des écrans vides.
  if (!loaded) return <Splash onRetry={loadFailed ? () => void refresh() : undefined} />

  const filtered =
    vehicleFilter === 'all' ? fillups : fillups.filter((f) => f.vehicle_id === vehicleFilter)
  const userEmail = session.user.email ?? null
  const userId = session.user.id
  const refused = fillups.filter((f) => f.refused)
  const waitingCount = fillups.filter((f) => f.pending && !f.refused).length

  function openEntry(id: string) {
    setVehicleFilter('all') // le véhicule d'une saisie refusée peut avoir disparu
    setDraftToOpen(id)
    setTab('history')
  }

  /** Suite d'un enregistrement, depuis le formulaire comme depuis la photo rapide */
  function onSaved({ id, status }: { id: string; status: SaveStatus }, draft: boolean) {
    if (status === 'refused') {
      showToast('Gardé sur le téléphone, mais refusé par le serveur', 'err', undefined, 6000)
      openEntry(id)
    } else {
      showToast(
        status === 'queued'
          ? 'Enregistré sur le téléphone — synchronisation dès que possible'
          : draft
            ? 'Photo enregistrée — à compléter dans l’historique'
            : 'Plein enregistré ✓',
      )
      if (draft) setTab('history')
    }
    if (!draft) {
      const n = fillCount + 1
      setFillCount(n)
      localStorage.setItem(FILL_COUNT_KEY, String(n))
    }
    // une saisie confirmée a déjà rafraîchi l'écran via onSyncChange
    if (status !== 'synced') void refresh()
  }

  return (
    <>
      <div
        className={`ptr${pull >= PULL_THRESHOLD || refreshing ? ' armed' : ''}`}
        style={{
          transform: `translate(-50%, ${(refreshing ? 64 : pull) - 56}px)`,
          transition: pull > 0 ? 'none' : 'transform 0.2s ease',
        }}
        aria-hidden
      >
        {refreshing ? (
          <svg className="ptr-spin" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 3a9 9 0 1 1-8.2 5.3" />
          </svg>
        ) : (
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ transform: `rotate(${Math.min(pull * 3, 180)}deg)`, transition: 'transform 0.1s linear' }}
          >
            <path d="M12 5v14M5 12l7 7 7-7" />
          </svg>
        )}
      </div>

      <header className="topbar">
        <div className="brand-row">
          <span className="brand">
            <span className="mark">
              <PumpIcon size={18} />
            </span>
            <span>
              Carbu<em>volt</em>
            </span>
          </span>
        </div>
        {/* Le filtre cadre l'accueil et la consultation ; la saisie s'ouvre en feuille */}
        {(tab === 'new' || tab === 'history' || tab === 'stats') && vehicles.length > 0 && (
          <div className="chips-wrap">
            <div className="chips" role="tablist" aria-label="Filtrer par véhicule">
              <button
                className={vehicleFilter === 'all' ? 'chip active' : 'chip'}
                onClick={() => setVehicleFilter('all')}
              >
                Tous
              </button>
              {vehicles.map((v) => (
                <button
                  key={v.id}
                  className={vehicleFilter === v.id ? 'chip active' : 'chip'}
                  onClick={() => setVehicleFilter(v.id)}
                >
                  {v.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </header>

      {update.ready && (
        <button className="netbanner update banner-action" onClick={update.apply}>
          Nouvelle version disponible — Mettre à jour
        </button>
      )}
      {install.show && (
        <div className="netbanner pending install-banner">
          <span>
            {install.canPrompt
              ? 'Installe Carbuvolt sur ton écran d’accueil'
              : 'Installe l’app : Partager → « Sur l’écran d’accueil »'}
          </span>
          {install.canPrompt && (
            <button className="banner-btn" onClick={install.install}>
              Installer
            </button>
          )}
          <button className="banner-x" onClick={install.dismiss} aria-label="Ne plus proposer">
            ✕
          </button>
        </div>
      )}
      {!online && (
        <div className="netbanner offline">
          Hors ligne — les pleins saisis seront synchronisés au retour du réseau
        </div>
      )}
      {online && waitingCount > 0 && (
        <div className="netbanner pending">
          {waitingCount === 1 ? '1 saisie en attente' : `${waitingCount} saisies en attente`} de
          synchronisation
        </div>
      )}
      {refused.length > 0 && (
        <button className="netbanner refused banner-action" onClick={() => openEntry(refused[0].id)}>
          {refused.length === 1
            ? '1 saisie refusée par le serveur'
            : `${refused.length} saisies refusées par le serveur`}{' '}
          — corriger
        </button>
      )}

      <main className="content">
        {tab === 'new' && (
          <div className="screen-narrow">
            {vehicles.length === 0 ? (
              <>
                <div className="card empty">
                  <div className="empty-ico">
                    <PumpIcon size={30} />
                  </div>
                  <div className="empty-title">Bienvenue !</div>
                  Commence par ajouter le premier véhicule de la famille juste en dessous.
                </div>
                <VehicleManager vehicles={vehicles} fillups={fillups} userId={userId} onChanged={() => void refresh()} showToast={showToast} />
              </>
            ) : (
              <Home
                vehicles={vehicles}
                fillups={filtered}
                vehicleFilter={vehicleFilter}
                userEmail={userEmail}
                showToast={showToast}
                onOpenHistory={() => setTab('history')}
                onOpenDraft={(id) => {
                  setDraftToOpen(id)
                  setTab('history')
                }}
                onSaved={(saved) => onSaved(saved, true)}
                onLocated={() => void refresh()}
              />
            )}
          </div>
        )}

        {tab === 'history' && (
          <History
            fillups={filtered}
            allFillups={fillups}
            vehicles={vehicles}
            userId={userId}
            initialEditId={draftToOpen}
            onInitialEditConsumed={() => setDraftToOpen(null)}
            onResetFilter={() => setVehicleFilter('all')}
            onChanged={() => void refresh()}
            showToast={showToast}
          />
        )}

        {tab === 'stats' && (
          <Suspense fallback={<div className="card empty">Chargement…</div>}>
            <Stats fillups={filtered} vehicles={vehicles} vehicleFilter={vehicleFilter} />
          </Suspense>
        )}

        {tab === 'settings' && (
          <Settings
            vehicles={vehicles}
            fillups={fillups}
            userId={userId}
            userEmail={userEmail}
            isAdmin={isAdmin}
            onOpenAdmin={() => setTab('admin')}
            onChanged={() => void refresh()}
            showToast={showToast}
          />
        )}

        {tab === 'admin' && isAdmin && (
          <Suspense fallback={<div className="card empty">Chargement…</div>}>
            {/* key : le tirer-pour-actualiser remonte la console et refait ses requêtes */}
            <Admin key={reloadTick} showToast={showToast} onBack={() => setTab('settings')} />
          </Suspense>
        )}
      </main>

      <nav className="tabs">
        <div className="inner">
          <button className={tab === 'new' ? 'active' : ''} onClick={() => setTab('new')}>
            <span className="ico"><HomeIcon /></span>Accueil
          </button>
          <button className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>
            <span className="ico"><HistoryIcon /></span>Historique
          </button>
          <button
            className="tab-plus"
            aria-label="Saisir un plein ou une recharge"
            onClick={() => setEntryOpen(true)}
          >
            <PlusIcon size={26} />
          </button>
          <button className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>
            <span className="ico"><StatsIcon /></span>Stats
          </button>
          <button className={tab === 'settings' ? 'active' : ''} onClick={() => setTab('settings')}>
            <span className="ico"><GearIcon /></span>Réglages
          </button>
        </div>
      </nav>

      {entryOpen && (
        <div className="page-modal" role="dialog" aria-modal="true" aria-label="Saisie d’un plein">
          <FillupForm
            vehicles={vehicles}
            fillups={fillups}
            defaultVehicleId={vehicleFilter !== 'all' ? vehicleFilter : null}
            defaultEnergy={bootAction === 'recharge' ? 'electric' : undefined}
            userEmail={userEmail}
            showToast={showToast}
            onClose={() => setEntryOpen(false)}
            onSaved={(saved, draft) => {
              if (saved.status === 'refused') {
                setEntryOpen(false)
              } else {
                navigator.vibrate?.(30)
                setSuccessFlash(true)
                window.setTimeout(() => setEntryOpen(false), 150)
                window.setTimeout(() => setSuccessFlash(false), 900)
              }
              onSaved(saved, draft)
            }}
          />
        </div>
      )}

      {successFlash && (
        <div className="success-flash" role="status" aria-live="polite">
          <span className="sr-only">Plein enregistré</span>
          <svg viewBox="0 0 52 52" aria-hidden>
            <circle cx="26" cy="26" r="24" />
            <path d="M15 27l7 7 15-16" />
          </svg>
        </div>
      )}

      {toast && (
        <div className={`toast ${toast.kind}`}>
          {toast.msg}
          {toast.action && (
            <button
              className="toast-action"
              onClick={() => {
                toast.action?.onAction()
                setToast(null)
              }}
            >
              {toast.action.label}
            </button>
          )}
        </div>
      )}
    </>
  )
}
