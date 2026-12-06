import type { AgentToolAccess } from '../shared/ipc'
import { inlineModalDialog } from './inline-modal-dialog'
import './about.css'

const DENIED = 'Every other tool is denied, including web search, commands and local files.'

function toolList(heading: string, tools: readonly string[]): HTMLElement[] {
  if (tools.length === 0) return []
  const title = document.createElement('h2')
  title.textContent = heading
  const list = document.createElement('ul')
  list.append(
    ...tools.map((tool) => {
      const item = document.createElement('li')
      item.textContent = tool
      return item
    }),
  )
  return [title, list]
}

/** The Claude Tool Access dialog (`docs/PRODUCT.md` §28.4): an inline modal like About whose tool lists scroll. */
export function installAgentToolsDialog(changed: (open: boolean) => void = () => undefined) {
  const dialog = document.createElement('dialog')
  dialog.id = 'agent-tools-dialog'
  dialog.className = 'about-window agent-tools-window'
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-labelledby', 'agent-tools-title')
  dialog.setAttribute('data-editor-focus-borrow', '')
  dialog.innerHTML = `<main>
    <h1 id="agent-tools-title">Claude Tool Access</h1>
    <div class="agent-tools-lists" tabindex="0" role="region" aria-label="Tools"></div>
    <p class="agent-tools-note"></p>
    <button id="agent-tools-close" type="button" autofocus>Close</button>
  </main>`
  document.body.append(dialog)
  const lists = dialog.querySelector<HTMLDivElement>('.agent-tools-lists')!
  const note = dialog.querySelector<HTMLParagraphElement>('.agent-tools-note')!
  const modal = inlineModalDialog(dialog, dialog.querySelector<HTMLButtonElement>('#agent-tools-close')!, changed)

  return {
    show(access: AgentToolAccess) {
      if ('error' in access) {
        lists.replaceChildren()
        lists.hidden = true
        note.textContent = access.error
      } else {
        lists.replaceChildren(
          ...toolList('Claude may use', access.allowed),
          ...toolList('Not offered by a connected service now', access.notOffered),
        )
        lists.hidden = false
        note.textContent = DENIED
      }

      // A closed dialog ignores scrollTop, so the start is shown after it opens.
      if (modal.show()) lists.scrollTop = 0
    },
    close: modal.close,
    dispose: modal.dispose,
  }
}
