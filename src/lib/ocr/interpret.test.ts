import { describe, expect, it } from 'vitest'
import { interpret } from './interpret'

const none = { volume: null, total: null, confirmed: false, foreign: false }
/** la même lecture à trois tailles d'image */
const steady = (...lines: string[]) => [lines, lines, lines]

describe('interpret', () => {
  it('reconnaît les trois nombres d’une pompe, quel que soit leur ordre', () => {
    const expected = { volume: 42.13, total: 71.16, confirmed: true, foreign: false }
    expect(interpret([['71,16', '42,13', '1,689']], 'fuel', null)).toEqual(expected)
    expect(interpret([['1.689', '42.13', '71.16']], 'fuel', null)).toEqual(expected)
  })

  it('ignore les autres prix au litre affichés', () => {
    expect(interpret([['71,16', '42,13', '1,749', '1,689', '1,899']], 'fuel', null)).toMatchObject({
      volume: 42.13, total: 71.16, confirmed: true,
    })
  })

  it('retrouve une virgule manquante ou en double grâce aux deux autres nombres', () => {
    expect(interpret([['7116', '42,13', '1,689']], 'fuel', null)).toMatchObject({ total: 71.16, confirmed: true })
    expect(interpret([['71,16', '4.2.13', '1,689']], 'fuel', null)).toMatchObject({ volume: 42.13, confirmed: true })
  })

  it('ne propose rien quand un chiffre mal lu casse le calcul et le prix', () => {
    expect(interpret(steady('11,16', '42,13', '1,689'), 'fuel', 1.7)).toEqual(none)
  })

  it('sans prix unitaire, accepte un couple crédible lu deux fois', () => {
    expect(interpret(steady('71,16', '42,13'), 'fuel', 1.7)).toEqual({
      volume: 42.13, total: 71.16, confirmed: false, foreign: false,
    })
    expect(interpret([['71,16', '42,13']], 'fuel', 1.7)).toEqual(none)
    expect(interpret(steady('71,16', '42,13'), 'fuel', 0.8)).toEqual(none)
  })

  it('ne choisit pas entre deux couples qui se valent', () => {
    expect(interpret(steady('71,16', '71,76', '42,13'), 'fuel', 1.7)).toEqual(none)
  })

  it('lit une borne : kWh et total, ou kWh seuls si l’unité est écrite', () => {
    expect(interpret(steady('21,44 kWh', '14,86 €'), 'electric', null)).toMatchObject({ volume: 21.44, total: 14.86 })
    expect(interpret(steady('21,44 kWh', '00:42:10', '87 %'), 'electric', null)).toMatchObject({ volume: 21.44, total: null })
    expect(interpret(steady('21,44'), 'electric', null)).toEqual(none)
  })

  it('lit un ticket malgré la date, la TVA et les numéros', () => {
    const ticket = [
      'STATION 1234', '29.12.2026 18:15', 'EURO 95 42,13 L', '1,689 EUR/L', 'TOTAL 71,16 EUR',
      'TVA 21,00 %', 'HTVA 58,81', 'TVA 12,35',
    ]
    expect(interpret([ticket], 'fuel', null)).toEqual({ volume: 42.13, total: 71.16, confirmed: true, foreign: false })
  })

  it('laisse le total vide dans une autre devise', () => {
    expect(interpret([['CHF 71.16', '42.13', '1.689']], 'fuel', null)).toEqual({
      volume: 42.13, total: null, confirmed: true, foreign: true,
    })
  })

  it('une photo sans nombre utile ne donne rien', () => {
    expect(interpret([[], ['BONNE ROUTE'], ['12']], 'fuel', 1.7)).toEqual(none)
  })
})
