import { describe, expect, it } from 'vitest'
import { aliasVimKeyEvent } from './vim-key-aliases'
import type { VimCommandState } from './vim-command-state'

const event = (key: string, shiftKey = false) => ({ key, shiftKey })

describe('Vim special-key aliases', () => {
  // @requirement PRODUCT.md §20.2.33
  it.each([
    ['ArrowLeft', false, 'h'],
    ['ArrowRight', false, 'l'],
    ['ArrowLeft', true, 'b'],
    ['ArrowRight', true, 'w'],
    ['Home', false, '0'],
    ['End', false, '$'],
    ['Backspace', false, 'h'],
    [' ', false, 'l'],
    ['Delete', false, 'x'],
  ] as const)('dispatches %s (Shift %s) as %s in Normal and Visual mode', (key, shiftKey, alias) => {
    expect(aliasVimKeyEvent(event(key, shiftKey), 'normal', {})?.key).toBe(alias)
    expect(aliasVimKeyEvent(event(key, shiftKey), 'visual', {})?.key).toBe(alias)
  })

  it('keeps the event and its other properties', () => {
    const original = { key: 'ArrowLeft', shiftKey: false, marker: 1 }

    const aliased = aliasVimKeyEvent(original, 'normal', {})

    expect(aliased?.marker).toBe(1)
    expect(original.key).toBe('ArrowLeft')
  })

  it.each(['insert', 'replace', 'visual-node', undefined] as const)('leaves keys alone in %s mode', (mode) => {
    const original = event('ArrowLeft')

    expect(aliasVimKeyEvent(original, mode, {})).toBe(original)
  })

  it.each([
    ['an awaited character', { count: '', motionCount: '', awaiting: 'f' }],
    ['a text-object prefix', { count: '', motionCount: '', operator: 'd', prefix: 'i' }],
    ['a g prefix', { count: '2', motionCount: '', prefix: 'g' }],
    ['a z prefix', { count: '', motionCount: '', prefix: 'z' }],
  ] as const)('keeps the key for %s', (_name, pending) => {
    const original = event('ArrowLeft')

    expect(aliasVimKeyEvent(original, 'normal', { pending } as VimCommandState)).toBe(original)
  })

  // @requirement PRODUCT.md §20.2.33
  it('keeps Space as the character that f, t and r await', () => {
    const original = event(' ')

    for (const awaiting of ['f', 't', 'r'] as const)
      expect(aliasVimKeyEvent(original, 'normal', { pending: { count: '', motionCount: '', awaiting } })).toBe(original)
  })

  // @requirement PRODUCT.md §20.2.33
  it('gives Space to an operator as l, so d Space deletes one character', () => {
    const state: VimCommandState = { pending: { count: '', motionCount: '', operator: 'd' } }

    expect(aliasVimKeyEvent(event(' '), 'normal', state)?.key).toBe('l')
  })

  it('removes the last typed count digit with Delete', () => {
    const state: VimCommandState = { pending: { count: '12', motionCount: '' } }

    expect(aliasVimKeyEvent(event('Delete'), 'normal', state)).toBeUndefined()
    expect(state.pending).toEqual({ count: '1', motionCount: '' })

    expect(aliasVimKeyEvent(event('Delete'), 'normal', state)).toBeUndefined()
    expect(state.pending).toBeUndefined()
  })

  it('removes the last motion count digit with Delete while an operator waits', () => {
    const state: VimCommandState = { pending: { count: '2', motionCount: '3', operator: 'd' } }

    expect(aliasVimKeyEvent(event('Delete'), 'normal', state)).toBeUndefined()
    expect(state.pending).toEqual({ count: '2', motionCount: '', operator: 'd' })
  })

  it('leaves Delete unaliased after an operator so the operator is cancelled', () => {
    const original = event('Delete')

    expect(aliasVimKeyEvent(original, 'normal', { pending: { count: '', motionCount: '', operator: 'd' } })).toBe(
      original,
    )
  })

  it('discards a typed count for Home, which always moves to the first character', () => {
    const state: VimCommandState = { pending: { count: '3', motionCount: '', operator: 'd' } }

    expect(aliasVimKeyEvent(event('Home'), 'normal', state)?.key).toBe('0')
    expect(state.pending).toEqual({ count: '', motionCount: '', operator: 'd' })
  })
})
