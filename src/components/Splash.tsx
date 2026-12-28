/** Écran de lancement, tant qu'il n'y a rien à montrer ; `onRetry` après un échec */
export default function Splash({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="auth-wrap splash">
      <div className="auth-logo">
        <img src="/icons/icon-192.png" alt="" />
        <h1>
          Carbu<em>volt</em>
        </h1>
      </div>
      <p role="status">
        {onRetry ? 'Impossible de charger tes données. Vérifie ta connexion.' : 'Chargement…'}
      </p>
      {onRetry && (
        <button className="btn btn-primary" onClick={onRetry}>
          Réessayer
        </button>
      )}
    </div>
  )
}
