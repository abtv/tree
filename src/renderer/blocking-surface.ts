// An open native `<dialog>` (About, Claude Tool Access, the import, backup and quit-without-saving confirmations) or an
// `aria-modal` dialog (Global Search, the image preview) takes the keyboard from the notes. The command panel and
// Archive are not blocking surfaces here: the listeners that must yield to them receive them as `blocked` props, and
// `workspaceChangeable` in `App.tsx` checks the command panel for the workspace commands.
// `docs/architecture/interaction.md` §8.12 records which listener yields to which surface.
const BLOCKING_SURFACE = 'dialog[open], [role="dialog"][aria-modal="true"]'

/** Whether a blocking surface is open, so a global shortcut must leave the key alone. */
export function blockingSurfaceOpen(): boolean {
  return document.querySelector(BLOCKING_SURFACE) !== null
}
