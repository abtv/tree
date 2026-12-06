import iconUrl from '../../assets/icons/tree-icon-source.png?url'
import { inlineModalDialog } from './inline-modal-dialog'
import './about.css'

/** One eagerly mounted dialog, shared by both platform entry points. */
export function installAboutDialog(version: string, changed: (open: boolean) => void = () => undefined) {
  const dialog = document.createElement('dialog')
  dialog.id = 'app-about-dialog'
  dialog.className = 'about-window'
  dialog.setAttribute('role', 'dialog')
  dialog.setAttribute('aria-labelledby', 'about-title')
  dialog.setAttribute('data-editor-focus-borrow', '')
  dialog.innerHTML = `<main>
    <img id="about-icon" width="64" height="64" alt="">
    <h1 id="about-title">Tree</h1>
    <span id="app-version"></span>
    <p>© 2026 Andrei Butov</p>
    <p>Licensed under the <a href="https://github.com/abtv/tree/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">MIT License</a></p>
    <p><a id="app-repository" href="https://github.com/abtv/tree" target="_blank" rel="noopener noreferrer">GitHub repository</a></p>
    <button id="about-close" type="button" autofocus>Close</button>
  </main>`
  dialog.querySelector<HTMLImageElement>('#about-icon')!.src = iconUrl
  dialog.querySelector('#app-version')!.textContent = version
  document.body.append(dialog)
  const modal = inlineModalDialog(dialog, dialog.querySelector<HTMLButtonElement>('#about-close')!, changed)

  return {
    show() {
      modal.show()
    },
    close: modal.close,
    dispose: modal.dispose,
  }
}
