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
  PersistedWorkspaceTab,
  PersistedWorkspaceTabs,
  TreeNode,
} from './document-types'

export { JOIN_ATTACHMENTS_ERROR, MAX_DOCUMENT_DEPTH_ERROR } from './product-messages'

export {
  caseEdits,
  changeCaseOutsideLinks,
  isHttpUrl,
  linkAtPosition,
  linksAfterTextEdit,
  normalizeLinks,
  recognizeHttpLinks,
  reconcileLinkTextEdit,
  replaceLinkedText,
  replaceLinkedTextRanges,
  replayLinkedTextSplices,
  transformCase,
} from './document-links'

export type { CaseChange, LinkedTextEdit } from './document-links'

export { buildNodeIndex, locateNode, releaseNodeIndex, requireNode } from './document-index'

export {
  attachmentSummary,
  collectAttachmentIds,
  forestAttachmentSummary,
  retainedAttachmentSummary,
  isValidAttachmentId,
} from './document-attachments'

export {
  attachImage,
  cloneDocument,
  cloneNode,
  cloneNodeWithNewIds,
  createFirstChild,
  createInitialDocument,
  deleteLink,
  deleteNode,
  displayedNodes,
  editNodeContent,
  editNodeText,
  ensureRoot,
  insertSiblingAfter,
  insertSiblingBefore,
  insertSubtreeSiblings,
  isValidLocation,
  joinSiblingRange,
  moveSibling,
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
  toggleMarkNode,
  toggleStrikethrough,
  toggleStarNode,
  wouldExceedMaximumDepth,
} from './document-operations'
export type { SiblingRangeJoin, SiblingRangeShift, SubtreeMove } from './document-operations'

export {
  assertDocument,
  hasNewerDocumentVersion,
  isTabColumnWidth,
  parsePersistedState,
  serializeState,
  validatePersistedState,
} from './document-serialization'
export type { ViewState } from './document-serialization'
