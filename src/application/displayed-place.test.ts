import { describe, expect, it } from 'vitest'
import type { Document, Location, TreeNode } from '../domain/document'
import {
  isRootLocation,
  recordedTreeOrigin,
  savedActiveView,
  savedTreeLocation,
  selectionChangesSave,
  showsTreeRoot,
  showsTreeRows,
  validKeywordOrigin,
  type DisplayedPlace,
} from './displayed-place'
import { COLLAPSED_EXPANSION_STATE } from './expansion-state'
import type { KeywordViewState } from './keyword-view'

const node = (id: string, children: TreeNode[] = []): TreeNode => ({ id, text: id, children })
// a > b; other.
const document: Document = { roots: [node('a', [node('b')]), node('other')] }
const inA: Location = { currentParentId: 'a', selectedNodeId: 'b' }
const gone: Location = { currentParentId: 'a', selectedNodeId: 'deleted' }
const shown: Location = { currentParentId: null, selectedNodeId: 'other' }

const keywordView = (location: Location, keepInWorkspaceTab = false): KeywordViewState => ({
  key: 'alex',
  label: 'Alex',
  ...(keepInWorkspaceTab ? { keepInWorkspaceTab: true as const } : {}),
  origin: { location, cursor: 3 },
  members: new Set(['other']),
  expansion: COLLAPSED_EXPANSION_STATE,
  headingSelected: false,
})

const tree: DisplayedPlace = { document, location: inA }
const keywords = (origin: Location, kept = false): DisplayedPlace => ({
  document,
  location: shown,
  keywordView: keywordView(origin, kept),
})

describe('the displayed place', () => {
  it('displays Tree rows only without a keyword view', () => {
    expect([tree, keywords(inA), keywords(gone)].map(showsTreeRows)).toEqual([true, false, false])
  })

  it('saves a new selection in Tree and in a keyword view whose origin is gone', () => {
    expect([tree, keywords(inA), keywords(gone)].map(selectionChangesSave)).toEqual([true, false, true])
  })

  it('treats a missing current parent as the root list', () => {
    expect(isRootLocation(document, { currentParentId: null, selectedNodeId: 'a' })).toBe(true)
    expect(isRootLocation(document, inA)).toBe(false)
    expect(isRootLocation(document, { currentParentId: 'deleted', selectedNodeId: 'b' })).toBe(true)

    expect(showsTreeRoot({ document, location: shown })).toBe(true)
    expect(showsTreeRoot(tree)).toBe(false)
    expect(showsTreeRoot(keywords(shown))).toBe(false)
  })

  it('saves the Tree location behind each presentation', () => {
    expect(savedTreeLocation(tree)).toBe(inA)
    expect(savedTreeLocation(keywords(inA))).toBe(inA)
  })

  it('saves the shown location for a keyword view once the origin is gone', () => {
    expect(savedTreeLocation(keywords(gone))).toBe(shown)
    expect(validKeywordOrigin(keywords(gone))).toBeUndefined()
    expect(validKeywordOrigin(keywords(inA))).toEqual({ location: inA, cursor: 3 })
  })

  it('records the origin as recorded, before any validity check', () => {
    expect(recordedTreeOrigin(tree, 5)).toEqual({ location: inA, cursor: 5 })
    expect(recordedTreeOrigin(keywords(gone), 5)).toEqual({ location: gone, cursor: 3 })
  })

  it('saves a keyword kept in its tab as the active view', () => {
    expect(savedActiveView(tree)).toEqual({})
    expect(savedActiveView(keywords(inA))).toEqual({})
    expect(savedActiveView(keywords(inA, true))).toEqual({ keyword: 'Alex' })
  })
})
