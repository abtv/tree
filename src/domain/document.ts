export { EMPTY_PERSISTED_VIEW, MAX_DOCUMENT_DEPTH } from './document-types'
export type {
  AttachmentId,
  AttachmentReference,
  AttachmentSummary,
  Document,
  LinkRange,
  LocatedNode,
  Location,
  NodeId,
  NodeIndex,
  PersistedEditorState,
  PersistedView,
  TreeNode,
} from './document-types'

export { MAX_DOCUMENT_DEPTH_ERROR } from './product-messages'

export {
  applyTextEdits,
  caseEdits,
  hasHttpLink,
  isHttpUrl,
  linkAtPosition,
  nodeLinks,
  recognizeHttpLinks,
  transformCase,
} from './document-links'

export type { CaseChange, TextEdit } from './document-links'

export { buildNodeIndex, locateNode, releaseNodeIndex, requireNode, visitStarredNodes } from './document-index'

export {
  attachmentSummary,
  collectAttachmentIds,
  forestAttachmentSummary,
  retainedAttachmentSummary,
  isValidAttachmentId,
} from './document-attachments'

export {
  attachImage,
  cloneNode,
  cloneNodeWithNewIds,
  createFirstChild,
  createInitialDocument,
  deleteNode,
  displayedNodes,
  editNodeText,
  ensureRoot,
  insertSiblingAfter,
  insertSiblingBefore,
  isValidLocation,
  joinSiblingRange,
  moveSubtree,
  nodePath,
  normalizeVisibleLocation,
  pasteMultilineText,
  pasteText,
  releaseMovedNodes,
  removeFromTrash,
  removeTextRange,
  replaceSiblingRange,
  shiftSiblingRange,
  splitNode,
  subtreeHeight,
  toggleStrikethrough,
  toggleStarNode,
  wouldExceedMaximumDepth,
} from './document-operations'
export type { SiblingRangeJoin, SiblingRangeShift, SubtreeMove } from './document-operations'

export {
  assertDocument,
  hasNewerDocumentVersion,
  parsePersistedState,
  serializeState,
  validatePersistedState,
} from './document-serialization'
export type { ViewState } from './document-serialization'
