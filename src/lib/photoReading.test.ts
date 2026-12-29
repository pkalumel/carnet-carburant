import { describe, expect, it } from 'vitest'
import { fillFrom } from './photoReading'

const figures = { volume: 42.13, total: 71.1, confirmed: true, foreign: false }

describe('fillFrom', () => {
  it('remplit avec une virgule et deux décimales pour le prix', () => {
    expect(fillFrom(figures, 'fuel')).toMatchObject({ volume: '42,13', total: '71,10', note: { kind: 'info' } })
  })
  it('avertit quand les nombres n’ont pas pu être recoupés', () => {
    expect(fillFrom({ ...figures, confirmed: false }, 'fuel').note.kind).toBe('warn')
  })
  it('ne remplit pas un prix dans une autre devise', () => {
    const r = fillFrom({ ...figures, total: null, foreign: true }, 'fuel')
    expect(r).toMatchObject({ volume: '42,13', total: null, note: { kind: 'warn' } })
    expect(r.note.text).toContain('euros')
  })
  it('laisse tout vide si rien n’est reconnu ou si la lecture échoue', () => {
    const empty = { volume: null, total: null }
    expect(fillFrom({ ...figures, ...empty, confirmed: false }, 'electric')).toMatchObject(empty)
    expect(fillFrom('failed', 'fuel')).toMatchObject(empty)
  })
})
