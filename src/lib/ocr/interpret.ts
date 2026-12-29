import type { Energy } from '../types'

/**
 * Du texte lu sur la photo aux chiffres de la saisie. Un écran de pompe ne dit
 * pas toujours quel nombre est le prix : c'est l'arithmétique qui tranche
 * (volume × prix unitaire = total), et elle repère du même coup un chiffre
 * mal lu. Dans le doute, rien n'est proposé. Logique pure.
 */

export interface PhotoFigures {
  volume: number | null
  total: number | null
  /** les trois nombres de l'écran concordent */
  confirmed: boolean
  /** la photo montre une autre devise : le total n'est pas repris */
  foreign: boolean
}

interface Candidate {
  value: number
  decimals: number
  /** virgule absente ou en double sur la lecture : sa place est supposée */
  guessed: boolean
  /** unité écrite juste à côté */
  hint: 'volume' | 'total' | 'unit' | null
  /** nombre de lectures (tailles d'image) où il apparaît */
  seen: number
}

/** Prix au litre ou au kWh possibles, en euros */
const UNIT_RANGE: Record<Energy, [number, number]> = { fuel: [0.4, 3.5], electric: [0.05, 1.5] }
/** Sans prix unitaire lu ni prix habituel : la fourchette courante */
const COMMON_UNIT: Record<Energy, [number, number]> = { fuel: [1, 2.5], electric: [0.15, 1] }
const MAX_VOLUME = 250
const FOREIGN = /CHF|GBP|USD|SEK|DKK|NOK|PLN|CZK|HUF|£|\$/i

function hintOf(before: string, after: string, energy: Energy): Candidate['hint'] {
  const unit = energy === 'fuel' ? '(l|lit(re|er)s?|ltr)' : 'kwh'
  const money = '(€|eur)'
  if (new RegExp(`^\\s*${money}\\s*/\\s*${unit}\\b`, 'i').test(after)) return 'unit'
  if (new RegExp(`${money}\\s*/\\s*${unit}\\W*$`, 'i').test(before)) return 'unit'
  if (new RegExp(`^\\s*${unit}\\b`, 'i').test(after)) return 'volume'
  if (new RegExp(`^\\s*${money}`, 'i').test(after) || new RegExp(`${money}\\W*$`, 'i').test(before)) return 'total'
  return null
}

function candidatesIn(line: string, energy: Energy): Omit<Candidate, 'seen'>[] {
  const out: Omit<Candidate, 'seen'>[] = []
  for (const m of line.matchAll(/\d(?:[\d.,]*\d)?/g)) {
    const after = line.slice(m.index + m[0].length)
    if (/^\s*%/.test(after)) continue
    const hint = hintOf(line.slice(0, m.index), after, energy)
    const digits = m[0].replace(/\D/g, '')
    const separators = m[0].length - digits.length
    if (separators > 0) {
      const decimals = m[0].length - 1 - Math.max(m[0].lastIndexOf('.'), m[0].lastIndexOf(','))
      if (decimals > 3) continue
      out.push({ value: Number(digits) / 10 ** decimals, decimals, guessed: separators > 1, hint })
    } else if (digits.length >= 3 && digits.length <= 5) {
      for (const decimals of [2, 3])
        out.push({ value: Number(digits) / 10 ** decimals, decimals, guessed: true, hint })
    }
  }
  return out
}

/** Réunit les lectures d'une même photo à plusieurs tailles */
function gather(readings: string[][], energy: Energy): Candidate[] {
  const all = new Map<string, Candidate>()
  for (const lines of readings) {
    const here = new Set<string>()
    for (const c of lines.flatMap((l) => candidatesIn(l, energy))) {
      const key = `${c.value}|${c.decimals}`
      const known = all.get(key)
      if (!known) all.set(key, { ...c, seen: 1 })
      else {
        if (!here.has(key)) known.seen++
        known.guessed &&= c.guessed
        known.hint ??= c.hint
      }
      here.add(key)
    }
  }
  return [...all.values()].filter((c) => c.value > 0)
}

const within = (v: number, [min, max]: [number, number]) => v >= min && v <= max

type Pair = { volume: number; total: number; rank: number }

/** Le meilleur couple, ou rien si deux couples différents se valent */
function best(pairs: Pair[]): Pair | null {
  if (pairs.length === 0) return null
  const top = Math.max(...pairs.map((p) => p.rank))
  const [first, ...others] = pairs.filter((p) => p.rank === top)
  return others.every((p) => p.volume === first.volume && p.total === first.total) ? first : null
}

const fits = (c: Candidate, role: Candidate['hint']) => c.hint === null || c.hint === role

export function interpret(
  readings: string[][],
  energy: Energy,
  /** dernier prix unitaire payé avec ce véhicule, s'il est connu */
  usualUnit: number | null,
): PhotoFigures {
  const foreign = readings.some((lines) => lines.some((l) => FOREIGN.test(l)))
  const found = gather(readings, energy)
  const volumes = found.filter((c) => fits(c, 'volume') && c.value <= MAX_VOLUME)
  const totals = found.filter((c) => fits(c, 'total') && c.decimals === 2)
  const units = found.filter((c) => fits(c, 'unit') && within(c.value, UNIT_RANGE[energy]))
  const result = (volume: number | null, total: number | null, confirmed: boolean): PhotoFigures => ({
    volume,
    total: foreign ? null : total,
    confirmed,
    foreign,
  })
  const weight = (...cs: Candidate[]) =>
    cs.reduce((sum, c) => sum + c.seen + (c.hint ? 3 : 0) - (c.guessed ? 4 : 0), 0)

  // 1. Les trois nombres concordent, aux arrondis de la pompe près
  const triples: Pair[] = []
  for (const v of volumes)
    for (const u of units)
      for (const t of totals) {
        if (v === u || v === t || u === t || [v, u, t].filter((c) => c.guessed).length > 1) continue
        const rounding = v.value * 0.5 * 10 ** -u.decimals + u.value * 0.5 * 10 ** -v.decimals + 0.0101
        if (Math.abs(v.value * u.value - t.value) <= rounding)
          triples.push({ volume: v.value, total: t.value, rank: weight(v, u, t) })
      }
  const triple = best(triples)
  if (triple) return result(triple.volume, triple.total, true)

  // 2. Volume et total seulement : lus au moins deux fois à l'identique, et
  //    leur rapport doit être un prix crédible pour ce véhicule
  const range: [number, number] = usualUnit ? [usualUnit * 0.75, usualUnit * 1.3] : COMMON_UNIT[energy]
  const solid = (c: Candidate) => c.seen > 1 && !c.guessed
  const pairs: Pair[] = []
  for (const v of volumes.filter(solid))
    for (const t of totals.filter(solid))
      if (v !== t && within(t.value / v.value, range)) pairs.push({ volume: v.value, total: t.value, rank: weight(v, t) })
  const pair = best(pairs)
  if (pair) return result(pair.volume, pair.total, false)

  // 3. Un volume seul, si son unité est écrite à côté (écran de borne)
  const alone = [...new Set(volumes.filter((v) => solid(v) && v.hint === 'volume').map((v) => v.value))]
  return result(alone.length === 1 ? alone[0] : null, null, false)
}
