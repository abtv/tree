export const MAX_DOCUMENT_DEPTH_ERROR = 'Nodes cannot be nested deeper than 20 levels.'

export const INVALID_DELETED_NODES_ERROR = 'The saved deleted nodes are invalid.'

export const JOIN_ATTACHMENTS_ERROR = 'Cannot join nodes that both have attachments'

export const CUT_CONFLICT_ERROR = 'The cut could not finish because the text changed.'

export const PASTE_CONFLICT_ERROR = 'The paste could not finish because editing continued.'

export const IMAGE_LOAD_ERROR = 'Image could not be loaded.'

export const SAVE_ERROR_PREFIX = 'Changes could not be saved:'

export const OPERATION_ERROR_PREFIX = 'Operation failed:'

export const QUIT_SAVE_ERROR = 'The application could not finish saving before quit.'

export const SAVE_LOCKED_MESSAGE =
  'Saving failed repeatedly. The last saved version is safe. Fix the problem and restart the application. Changes made since the last successful save are not saved.'

export const QUIT_WITHOUT_SAVING_PROMPT =
  'Quit without saving? Changes made since the last successful save will be lost.'

export const GENERIC_OPERATION_ERROR = 'The editor could not complete the requested operation.'
