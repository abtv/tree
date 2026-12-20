import { createContext } from 'react'

/** Scoped to one footer, so temporary messages never re-render the editor. */
export const HasStatusNotice = createContext(false)
