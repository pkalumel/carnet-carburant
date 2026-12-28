import { createClient, type Session } from '@supabase/supabase-js'

// Type d'arrivée par lien e-mail (#type=invite|recovery|…), capturé AVANT
// que le client ne consomme et n'efface le fragment d'URL. Sert à imposer
// la définition du mot de passe avant d'entrer dans l'application.
const hashParams = new URLSearchParams(window.location.hash.slice(1))
export const emailLinkType = hashParams.get('type')

const url: string = import.meta.env.VITE_SUPABASE_URL
// Nom que supabase-js donne déjà par défaut : le changer déconnecterait tout le monde
const SESSION_KEY = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`

export const supabase = createClient(url, import.meta.env.VITE_SUPABASE_ANON_KEY, {
  auth: { storageKey: SESSION_KEY },
})

/**
 * Dernière session connue du téléphone, même expirée. Sans réseau, supabase-js ne
 * peut pas la renouveler et répond « aucune session », mais il la garde : il ne
 * l'efface qu'à la déconnexion ou si le serveur la refuse.
 */
export function storedSession(): Session | null {
  try {
    const session = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as Session | null
    return session?.user ? session : null
  } catch {
    return null
  }
}
