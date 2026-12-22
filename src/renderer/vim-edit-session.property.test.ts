import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  beginInsertSession,
  createVimEditSessionState,
  insertRepeatChange,
  reconcileInsertFocus,
  structuralRepeatChange,
  type VimStructuralInsert,
  takeInsertSession,
} from './vim-edit-session'
import { calculateTextChange, insertPosition } from './vim-text-commands'
import type { VimTextChange } from './vim-keyboard-types'

it('captures an Insert session as a diff that reconstructs its final text on the origin node', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 60 }),
      fc.string({ maxLength: 60 }),
      fc.nat(1000),
      fc.constantFrom('insert', 'change', 'substitute'),
      (baseline, finalText, seed, kind) => {
        const position = seed % (baseline.length + 1)
        const change: VimTextChange =
          kind === 'insert'
            ? { kind: 'insert', entry: 'i' }
            : kind === 'change'
              ? { kind: 'change', motion: 'w', count: 1 }
              : { kind: 'substitute', count: 1 }

        const captured = insertRepeatChange({ nodeId: 'origin', baseline, position, change }, finalText)
        if (kind === 'insert' && finalText === baseline) {
          expect(captured).toBeUndefined()

          return
        }
        if (captured === undefined) throw new Error('expected a captured text change')

        // The payload carries no origin node, so the same diff can replay at another caret in another
        // node (PRODUCT §20.2.19).
        expect(captured).not.toHaveProperty('nodeId')

        const capture = captured as {
          insertedText?: string
          insertOffset?: number
          deleteCount?: number
        }
        const { insertedText = '', insertOffset = 0, deleteCount = 0 } = capture

        expect(
          baseline.slice(0, position + insertOffset) +
            insertedText +
            baseline.slice(position + insertOffset + deleteCount),
        ).toBe(finalText)
      },
    ),
  )
})

it('replays a captured Insert diff as a splice at the destination caret, on any node', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 12 }),
      fc.integer({ min: 0, max: 12 }),
      fc.string({ maxLength: 6 }),
      fc.string({ maxLength: 12 }),
      fc.integer({ min: 0, max: 12 }),
      (source, offsetSeed, typed, destination, cursorSeed) => {
        if (typed === '') return
        const offset = Math.min(offsetSeed, source.length)
        const finalText = source.slice(0, offset) + typed + source.slice(offset)

        const captured = insertRepeatChange(
          { nodeId: 'origin', baseline: source, position: offset, change: { kind: 'insert', entry: 'i' } },
          finalText,
        )
        if (captured === undefined || captured.kind !== 'insert') throw new Error('expected a captured insert')
        // Replaying is a pure splice of the captured fields onto the destination text: the origin
        // node's baseline is never consulted, so the same diff applies at any node (T8).
        const cursor = Math.min(cursorSeed, destination.length)

        const start = insertPosition(destination, cursor, captured.entry)
        const position = Math.max(0, Math.min(start + (captured.insertOffset ?? 0), destination.length))
        const expected =
          destination.slice(0, position) +
          (captured.insertedText ?? '') +
          destination.slice(Math.min(destination.length, position + (captured.deleteCount ?? 0)))
        const replay = calculateTextChange(destination, cursor, captured, true, [])
        if (replay === undefined || replay.kind !== 'edit') throw new Error('expected a replay edit')

        expect(replay.nextText).toBe(expected)
      },
    ),
  )
})

const nodeId = fc.string({ minLength: 1, maxLength: 6 })
const sessionArbitrary: fc.Arbitrary<VimStructuralInsert> = fc.oneof(
  fc.record({
    kind: fc.constant('open' as const),
    originNodeId: nodeId,
    position: fc.constantFrom('before' as const, 'after' as const),
  }),
  fc.record({ kind: fc.constant('child-open' as const), originNodeId: nodeId }),
  fc.record({
    kind: fc.constant('visual' as const),
    originNodeId: nodeId,
    command: fc.constantFrom('c' as const, 's' as const),
    span: fc.integer({ min: 1, max: 40 }),
  }),
)

const recording = fc.oneof(
  fc.record({ nodeId, structural: sessionArbitrary }),
  fc.record({
    nodeId,
    baseline: fc.string(),
    position: fc.constant(0),
    change: fc.constant({ kind: 'insert', entry: 'i' } as const),
  }),
)

it('keeps recording on a remount but never resumes a departed Insert on return', () => {
  fc.assert(
    fc.property(recording, (session) => {
      const state = createVimEditSessionState()
      beginInsertSession(state, session)

      reconcileInsertFocus(state, session.nodeId)

      expect(state.insert).toBe(session)

      reconcileInsertFocus(state, session.nodeId + '-other')
      reconcileInsertFocus(state, session.nodeId)

      expect(takeInsertSession(state)).toBeUndefined()
    }),
  )
})

it('takes only the most recent plain or structural Insert, preserving the register', () => {
  fc.assert(
    fc.property(fc.array(recording, { maxLength: 20 }), (sessions) => {
      const state = createVimEditSessionState()
      const register = { kind: 'text', value: 'retained' } as const
      state.register = register

      for (const session of sessions) beginInsertSession(state, session)

      expect(takeInsertSession(state)).toBe(sessions.at(-1))
      expect(takeInsertSession(state)).toBeUndefined()
      expect(state.register).toBe(register)
    }),
  )
})

it('maps every structural session to its complete repeat-change descriptor', () => {
  fc.assert(
    fc.property(sessionArbitrary, fc.string({ maxLength: 60 }), (session, text) => {
      const expected =
        session.kind === 'open'
          ? { kind: 'structural-open' as const, position: session.position, text }
          : session.kind === 'child-open'
            ? { kind: 'structural-child-open' as const, text }
            : { kind: 'structural-visual' as const, command: session.command, span: session.span, text }

      expect(structuralRepeatChange(session, text)).toEqual(expected)
    }),
  )
})
