import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  applyReplaceKey,
  beginInsertSession,
  beginReplaceSession,
  createVimEditSessionState,
  insertRepeatChange,
  reconcileInsertFocus,
  structuralRepeatChange,
  type VimStructuralInsert,
  resolveReplaceCommit,
  takeInsertSession,
  takeReplaceSession,
} from './vim-edit-session'
import { calculateTextChange, insertPosition } from './vim-text-commands'
import type { VimTextChange } from './vim-keyboard-types'

// A single UTF-16 code unit, so `key.length === 1` holds for every generated character key.
const characterKey = fc.oneof(
  fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code)),
  fc.constantFrom('İ', 'Ж', 'Σ'),
)
const replaceKey = fc.oneof(fc.constant('Backspace'), characterKey, fc.string({ minLength: 2, maxLength: 3 }))

it('consumes each pending session at most once without disturbing the other session', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 40 }),
      fc.string({ maxLength: 40 }),
      fc.nat(1000),
      fc.nat(1000),
      (insertBaseline, replaceBaseline, insertSeed, replaceSeed) => {
        const state = createVimEditSessionState()
        state.register = { kind: 'text', value: insertBaseline }
        const insertSession = {
          nodeId: 'insert-node',
          baseline: insertBaseline,
          position: insertSeed % (insertBaseline.length + 1),
          change: { kind: 'insert', entry: 'i' } as const,
        }
        const replaceSession = {
          nodeId: 'replace-node',
          baseline: replaceBaseline,
          position: replaceSeed % (replaceBaseline.length + 1),
        }

        beginInsertSession(state, insertSession)
        beginReplaceSession(state, replaceSession)

        expect(takeInsertSession(state)).toBe(insertSession)
        expect(takeInsertSession(state)).toBeUndefined()
        expect(state.replace).toEqual({ ...replaceSession, typed: '' })
        expect(state.register).toEqual({ kind: 'text', value: insertBaseline })

        expect(takeReplaceSession(state)).toEqual({ ...replaceSession, typed: '' })
        expect(takeReplaceSession(state)).toBeUndefined()
        expect(state.insert).toBeUndefined()
      },
    ),
  )
})

it('commits every buffered Replace character at its recorded position', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 60 }), fc.nat(1000), fc.string({ maxLength: 40 }), (baseline, seed, typed) => {
      const position = seed % (baseline.length + 1)

      const commit = resolveReplaceCommit({ baseline, position, typed })
      if (typed === '') {
        expect(commit).toBeUndefined()

        return
      }
      if (commit === undefined) throw new Error('expected a commit for non-empty typed text')
      const replacedEnd = position + Math.min(typed.length, baseline.length - position)

      expect(commit.replacedStart).toBe(position)
      expect(commit.replacedEnd).toBe(replacedEnd)
      expect(commit.rawCursor).toBe(position + typed.length)
      expect(commit.finalText).toBe(baseline.slice(0, position) + typed + baseline.slice(replacedEnd))
    }),
  )
})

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

it('keeps the incremental Replace working text equal to the splice its commit would produce', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 40 }),
      fc.nat(1000),
      fc.array(replaceKey, { maxLength: 30 }),
      (baseline, seed, keys) => {
        const position = seed % (baseline.length + 1)
        const session = { nodeId: 'a', baseline, position, typed: '' }
        const emitted: string[] = []
        for (const key of keys) {
          const typedBefore = session.typed

          const result = applyReplaceKey(session, key)
          if (key === 'Backspace') {
            emitted.pop()
            if (result === undefined) throw new Error('expected Backspace to be consumed')
          } else if (key.length === 1) {
            emitted.push(key)
            if (result === undefined) throw new Error('expected a character key to be consumed')
          } else {
            expect(result).toBeUndefined()
            expect(session.typed).toBe(typedBefore)

            continue
          }

          const expected = emitted.join('')

          expect(session.typed).toBe(expected)

          const replaced = Math.min(emitted.length, baseline.length - position)

          expect(result?.workingText).toBe(baseline.slice(0, position) + expected + baseline.slice(position + replaced))
          expect(result?.cursor).toBe(position + expected.length)
        }

        const expected = emitted.join('')
        const commit = resolveReplaceCommit(session)
        if (expected === '') {
          expect(commit).toBeUndefined()

          return
        }
        const replaced = Math.min(emitted.length, baseline.length - position)

        expect(commit?.finalText).toBe(baseline.slice(0, position) + expected + baseline.slice(position + replaced))
        expect(commit?.rawCursor).toBe(position + expected.length)
      },
    ),
  )
})

it('replaces a selected range once, overwrites its suffix, and restores the baseline after Backspace', () => {
  fc.assert(
    fc.property(
      fc.string({ maxLength: 40 }),
      fc.nat(1000),
      fc.nat(1000),
      fc.array(replaceKey, { maxLength: 30 }),
      (baseline, startSeed, endSeed, keys) => {
        const position = startSeed % (baseline.length + 1)
        const selectionEnd = position + (endSeed % (baseline.length - position + 1))
        const session = { nodeId: 'a', baseline, position, selectionEnd, typed: '' }
        const emitted: string[] = []
        for (const key of keys) {
          if (key === 'Backspace') emitted.pop()
          else if (key.length === 1) emitted.push(key)

          const result = applyReplaceKey(session, key)
          if (key !== 'Backspace' && key.length !== 1) {
            expect(result).toBeUndefined()

            continue
          }
          const typed = emitted.join('')
          const end =
            typed === ''
              ? position
              : Math.min(baseline.length, Math.max(position + 1, selectionEnd) + emitted.length - 1)
          const expected = baseline.slice(0, position) + typed + baseline.slice(end)

          expect(result).toEqual({ workingText: expected, cursor: position + typed.length })
          expect(resolveReplaceCommit(session)).toEqual(
            typed === ''
              ? undefined
              : {
                  finalText: expected,
                  replacedStart: position,
                  replacedEnd: end,
                  rawCursor: position + typed.length,
                },
          )
        }
        while (session.typed !== '') applyReplaceKey(session, 'Backspace')

        expect(applyReplaceKey(session, 'Backspace')).toEqual({ workingText: baseline, cursor: position })
        expect(resolveReplaceCommit(session)).toBeUndefined()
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

it('takes only the most recent plain or structural Insert, preserving the register and Replace', () => {
  fc.assert(
    fc.property(fc.array(recording, { maxLength: 20 }), (sessions) => {
      const state = createVimEditSessionState()
      const register = { kind: 'text', value: 'retained' } as const
      state.register = register
      beginReplaceSession(state, { nodeId: 'other', baseline: 'old', position: 1 })
      const replace = state.replace

      for (const session of sessions) beginInsertSession(state, session)

      expect(takeInsertSession(state)).toBe(sessions.at(-1))
      expect(takeInsertSession(state)).toBeUndefined()
      expect(state.register).toBe(register)
      expect(state.replace).toBe(replace)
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
