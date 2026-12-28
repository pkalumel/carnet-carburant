import type { Expense, ExpenseCategory } from './types'

/** Catégories, dans l'ordre d'affichage ; `spread` = mois couverts proposés d'office */
export const EXPENSE_CATEGORIES: { key: ExpenseCategory; label: string; spread: number | null }[] = [
  { key: 'maintenance', label: 'Entretien', spread: null },
  { key: 'tires', label: 'Pneus', spread: null },
  { key: 'repair', label: 'Réparation', spread: null },
  { key: 'insurance', label: 'Assurance', spread: 12 },
  { key: 'tax', label: 'Taxes', spread: 12 },
  { key: 'inspection', label: 'Contrôle technique', spread: 12 },
  { key: 'parking', label: 'Parking et péages', spread: null },
  { key: 'other', label: 'Autre', spread: null },
]

export const categoryLabel = (key: ExpenseCategory) =>
  EXPENSE_CATEGORIES.find((c) => c.key === key)?.label ?? 'Autre'

/** Un jour « 2026-12-28 » en date locale ; midi évite tout glissement de jour */
export const dayToDate = (day: string) => new Date(`${day}T12:00:00`)

/** « 2026-12-28 » dans le fuseau du téléphone */
export function toDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** « 1 an », « 6 mois » */
export const spreadLabel = (months: number) =>
  months % 12 === 0 ? `${months / 12} an${months > 12 ? 's' : ''}` : `${months} mois`

export const totalExpenses = (expenses: Expense[]) => expenses.reduce((s, e) => s + e.amount, 0)
