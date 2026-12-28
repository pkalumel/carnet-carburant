import { useEffect, useState } from 'react'
import { getPhotoUrl } from './db'
import type { Fillup } from './types'

type WithPhoto = Pick<Fillup, 'photo_path' | 'localPhoto'>

/** URL d'affichage de la photo : sur le téléphone tant qu'elle n'est pas envoyée */
export function usePhoto({ photo_path: path, localPhoto }: WithPhoto): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (localPhoto) {
      const local = URL.createObjectURL(localPhoto)
      setUrl(local)
      return () => URL.revokeObjectURL(local)
    }
    let alive = true
    if (path) void getPhotoUrl(path).then((u) => alive && setUrl(u))
    else setUrl(null)
    return () => {
      alive = false
    }
  }, [path, localPhoto])
  return url
}
