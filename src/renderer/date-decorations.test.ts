// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { dayNumberOf } from '../domain/calendar-date'
import { KeywordMatcher } from '../domain/keywords'
import { agendaDecorations, treeDecorations } from './date-decorations'
import { DATE_LIKE_CLASS, richTextHtml, setSelectionRange, updateDateLikeUnderline } from './editor-dom'

const node = (text: string, links?: { start: number; end: number; url: string }[]) => ({
  id: 'n',
  text,
  children: [],
  ...(links === undefined ? {} : { links }),
})

// @requirement PRODUCT.md §20.16.2
it.each([
  ['Visit New York', ['New', 'York'], ['New', 'York']],
  ['New\t  York Boston', ['New', 'York', 'Boston'], ['New', 'York', 'Boston']],
  ['New\u00a0York', ['New', 'York'], ['New', 'York']],
  ['York City Hall', ['York', 'City Hall'], ['York', 'City Hall']],
  ['New York City Hall', ['New York', 'City Hall'], ['New York', 'City Hall']],
  ['Visit New York', ['New', 'York', 'New York'], []],
  ['Visit York', ['York'], []],
  ['Visit soon', ['York'], []],
  ['New and York', ['New', 'York'], []],
  ['New, York', ['New', 'York'], []],
  ['New\nYork', ['New', 'York'], []],
  ['York YORK', ['York'], []],
])('underlines only different neighboring occurrences in %j', (text, phrases, expected) => {
  const value = node(text)
  const keywords = new KeywordMatcher(phrases)
  const today = dayNumberOf({ year: 2026, month: 10, day: 8 })
  const underlined = (decorations = treeDecorations(value, today, keywords) ?? []) =>
    decorations
      .filter(({ className }) => className.includes('keyword-adjacent'))
      .map(({ start, end }) => text.slice(start, end))

  expect(underlined()).toEqual(expected)
  expect(underlined(agendaDecorations(value, today, today, keywords))).toEqual(expected)
})

// @requirement PRODUCT.md §20.11
it('leaves #, @ and & text undecorated and still colors a date that follows #', () => {
  const day = dayNumberOf({ year: 2026, month: 10, day: 8 })

  expect(treeDecorations(node('#topic @Anna_Smith &weekly-review'), day)).toBeUndefined()
  expect(agendaDecorations(node('#topic @Anna_Smith &weekly-review'), day, day)).toEqual([])
  expect(treeDecorations(node('#Work #2026-10-08'), day)).toEqual([
    { start: 7, end: 17, className: 'agenda-date-active date-today' },
  ])
})

// @requirement PRODUCT.md §20.10
describe('date-like decorations', () => {
  it('keeps ordinary Tree text undecorated and decorates resembling tokens', () => {
    expect(treeDecorations(node('plain text'))).toBeUndefined()
    expect(treeDecorations(node('call 2026-1-5 now'))).toEqual([{ start: 5, end: 13, className: DATE_LIKE_CLASS }])
  })
  it('skips hyperlink text', () => {
    const text = '2026-02-31 link'

    expect(treeDecorations(node(text, [{ start: 0, end: 10, url: 'https://example.com' }]))).toBeUndefined()
  })
  it('orders Agenda decorations by position across valid and resembling dates', () => {
    const day = dayNumberOf({ year: 2026, month: 10, day: 14 })

    expect(agendaDecorations(node('2026-02-31 a 2026-10-14 b 2026-11-20'), day, day)).toEqual([
      { start: 0, end: 10, className: DATE_LIKE_CLASS },
      { start: 13, end: 23, className: 'agenda-date-active date-today' },
      { start: 26, end: 36, className: 'agenda-date-secondary date-future' },
    ])
  })
})

// @requirement PRODUCT.md §20.11
describe('Tree date visualization', () => {
  it('assigns a temporal color to every recognized date and orders all decorations', () => {
    expect(
      treeDecorations(node('2026-02-31 a 2026-10-14 b 2026-11-20'), dayNumberOf({ year: 2026, month: 10, day: 14 })),
    ).toEqual([
      { start: 0, end: 10, className: DATE_LIKE_CLASS },
      { start: 13, end: 23, className: 'agenda-date-active date-today' },
      { start: 26, end: 36, className: 'agenda-date-active date-future' },
    ])
  })
  it('compares calendar days across year boundaries independently of the Agenda occurrence', () => {
    const today = dayNumberOf({ year: 2027, month: 1, day: 1 })
    const value = node('2026-12-31 2027-01-01 2027-01-02')

    expect(treeDecorations(value, today)?.map((item) => item.className)).toEqual([
      'agenda-date-active date-past',
      'agenda-date-active date-today',
      'agenda-date-active date-future',
    ])
    expect(agendaDecorations(value, today + 1, today).map((item) => item.className)).toEqual([
      'agenda-date-secondary date-past',
      'agenda-date-secondary date-today',
      'agenda-date-active date-future',
    ])
  })
  it('excludes hyperlink dates and dates with touching digits', () => {
    expect(treeDecorations(node('2026-10-14', [{ start: 0, end: 10, url: 'https://example.com' }]))).toBeUndefined()
    expect(treeDecorations(node('12026-10-14 2026-10-140'))).toBeUndefined()
  })
})

// @requirement PRODUCT.md §20.10
describe('date-like underline caret rule', () => {
  function editor(text: string): HTMLElement {
    const input = document.createElement('div')
    input.contentEditable = 'true'
    input.tabIndex = 0
    const decorations = treeDecorations(node(text))
    input.innerHTML = richTextHtml(node(text), decorations ?? [])
    document.body.append(input)
    return input
  }
  const marked = (input: HTMLElement): boolean => input.querySelector(`.${DATE_LIKE_CLASS}`)!.hasAttribute('data-caret')

  it('shows every underline while the element is not focused', () => {
    const input = editor('x 2026-10-1 y')

    updateDateLikeUnderline(input)

    expect(marked(input)).toBe(false)

    input.remove()
  })
  it('hides the token the caret is in or adjacent to and shows it elsewhere', () => {
    const input = editor('ab 2026-10-1 cd')
    input.focus()
    for (const [caret, hidden] of [
      [0, false],
      [2, false],
      [3, true],
      [8, true],
      [12, true],
      [13, false],
      [15, false],
    ] as const) {
      setSelectionRange(input, caret, caret)

      updateDateLikeUnderline(input)

      expect(marked(input), `caret ${caret}`).toBe(hidden)
    }
    input.remove()
  })
  it('treats a one-character Normal block as the caret before that character', () => {
    const input = editor('ab 2026-10-1 cd')
    input.focus()
    for (const [block, hidden] of [
      [1, false],
      [2, false],
      [3, true],
      [11, true],
      [12, true],
      [13, false],
    ] as const) {
      setSelectionRange(input, block, block + 1)

      updateDateLikeUnderline(input)

      expect(marked(input), `block ${block}`).toBe(hidden)
    }
    input.remove()
  })
  it('hides the token when a selection overlaps or touches it', () => {
    const input = editor('ab 2026-10-1 cd')
    input.focus()
    setSelectionRange(input, 0, 3)

    updateDateLikeUnderline(input)

    expect(marked(input)).toBe(true)

    setSelectionRange(input, 0, 2)

    updateDateLikeUnderline(input)

    expect(marked(input)).toBe(false)

    input.remove()
  })
  it('shows the underline again when focus leaves', () => {
    const input = editor('2026-10-1')
    input.focus()
    setSelectionRange(input, 4, 4)

    updateDateLikeUnderline(input)

    expect(marked(input)).toBe(true)

    input.blur()
    updateDateLikeUnderline(input)

    expect(marked(input)).toBe(false)

    input.remove()
  })
})
