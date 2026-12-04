// The corner of an app's pages where a member who may write the app reaches
// the space's Operator (page-script.ts, apps.ts `editOf`).
//
// The app's Operator chat opens beside it in the platform's own frame.
// The pencil: Pressed, it loads edit mode (edit-mode.ts, at the app's
// `./api/_edit.js`) and the app's store client, and the panel beside it
// counts the person's changes and saves them (`./api/save`, save.ts). Edit
// mode stays on across a reload of the tab until Done.
//
// The controls share a fixed corner with the badge (corner.js). Its tag
// says where the Operator's chat for this app is (`data-yak-edit`),
// where a save's time is sent (`data-yak-interaction`), and where the app's
// own `api/` is when it is not under the mount (`data-yak-api`): the home
// app's at yaks.app, whose `/api/` is the platform's.
;(() => {
  let CSS = `
:host {
  all: initial !important;
  position: relative !important;
  display: block !important;
  pointer-events: none !important;
  font: 500 13px/1.3 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif !important;
}
@media print {
  :host { display: none !important }
}
.panel {
  position: absolute;
  inset: var(--yaks-corner-panel, auto calc(100% + 6px) 0 auto);
  width: max-content;
  pointer-events: auto;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 6px 10px;
  max-width: min(360px, calc(100vw - 62px
    - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid #e3d3bf;
  border-radius: 12px;
  background: #fffbf5;
  color: #523828;
  box-shadow: 0 2px 8px rgb(82 56 40 / 0.2);
}
.panel:empty { display: none }
.panel p { margin: 0; flex: 1 1 100% }
.panel a { color: #4c773e; font-weight: 600 }
button {
  font: inherit;
  color: inherit;
  cursor: pointer;
  pointer-events: auto;
  -webkit-tap-highlight-color: transparent;
}
.panel button {
  padding: 5px 10px;
  border: 1px solid #e3d3bf;
  border-radius: 999px;
  background: #fff;
}
.panel button[hidden] { display: none }
.chat { position: relative }
.chat[data-unread]::after {
  content: '';
  position: absolute;
  top: 1px;
  right: 1px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #b94d26;
  border: 2px solid #fffbf5;
}
.pencil {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid #e3d3bf;
  border-radius: 50%;
  background: #fffbf5;
  box-shadow: 0 1px 3px rgb(82 56 40 / 0.22);
}
.pencil[aria-pressed=true] { background: #4c773e; color: #fff; border-color: #4c773e }
.pencil:disabled { opacity: 0.6; cursor: progress }
button:focus-visible, a:focus-visible { outline: 2px solid #4c773e; outline-offset: 2px }
svg { width: 18px; height: 18px }
.stack { display: flex; flex-direction: var(--yaks-corner-stack, column); gap: 6px }
@media (prefers-color-scheme: dark) {
  .panel, .pencil, .panel button {
    border-color: #4d3d34;
    background: #2b231f;
    color: #f1e6d8;
  }
  .panel a { color: #a7c080 }
}`
  let PENCIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
    'aria-hidden="true"><path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>' +
    '<path d="m15 5 4 4"/></svg>'

  let CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ' +
    'aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'

  let script = document.currentScript
  let at = script?.dataset.yakAt || '/'
  let api = script?.dataset.yakApi || at
  let version = () =>
    document.documentElement.dataset.yakVersion ||
    script?.dataset.yakVersion
  let ask = script?.dataset.yakEdit || 'https://yaks.app/'
  let KEPT = 'yaks:editing:' + at
  let host = document.createElement('yaks-edit')
  let root = shade(host, CSS)
  let panel = document.createElement('div')
  panel.className = 'panel'
  panel.setAttribute('role', 'group')
  panel.setAttribute('aria-label', 'Edit mode')
  let pencil = document.createElement('button')
  pencil.type = 'button'
  pencil.className = 'pencil'
  pencil.innerHTML = PENCIL
  pencil.title = "Edit this page's words"
  pencil.setAttribute('aria-label', "Edit this page's words")
  pencil.setAttribute('aria-pressed', 'false')
  let chat = document.createElement('button')
  chat.type = 'button'
  chat.className = 'pencil chat'
  chat.innerHTML = CHAT
  chat.title = 'Chat with the Operator'
  chat.setAttribute('aria-label', chat.title)
  chat.setAttribute('aria-expanded', 'false')
  let buttons = document.createElement('div')
  buttons.className = 'stack'
  buttons.append(chat, pencil)
  root.append(panel, buttons)

  let context = () => {
    let sel = document.getSelection?.()
    let node = sel?.anchorNode
    let anchor = node?.nodeType == 1 ? node : node?.parentElement
    let privateField = anchor?.closest(
      'input,textarea,select,[data-private],[data-sensitive]',
    )
    let text = sel && !sel.isCollapsed && !privateField
      ? String(sel).trim()
      : ''
    let el = mode?.picked() ?? (text ? anchor : null)
    let section = ''
    for (let up = el; up && !section; up = up.parentElement) {
      for (let s = up; s && !section; s = s.previousElementSibling) {
        if (/^H[1-6]$/.test(s.tagName)) section = s.textContent.trim()
      }
    }
    let picked = mode?.picked()
    let release = version()
    return {
      page: location.href,
      title: document.title.slice(0, 200),
      ...text ? { selection: text.slice(0, 1000) } : {},
      ...section ? { section: section.slice(0, 200) } : {},
      ...picked
        ? {
          element: picked.getAttribute('data-copy') ||
            picked.closest('[data-copy-list]')?.getAttribute(
              'data-copy-list',
            ) ||
            picked.id || picked.tagName.toLowerCase(),
        }
        : {},
      ...release ? { release: Number(release) } : {},
    }
  }
  let chatReady, heldContext
  let startChat = () =>
    chatReady ??= import(api + 'api/_operator-corner.js')
      .then(({ operatorCorner }) =>
        operatorCorner({
          button: chat,
          api,
          at: new URL(at, location.href).href,
          ask,
          context,
          shade,
        })
      )
      .catch((error) => {
        chatReady = undefined
        if (document.visibilityState != 'hidden') {
          globalThis.reportError?.(error)
        }
        return null
      })
  chat.addEventListener('pointerdown', () => {
    heldContext = context()
  })
  chat.addEventListener('click', async () => {
    let page = heldContext ?? context()
    heldContext = undefined
    let opened = await startChat()
    if (opened) opened.toggle(page)
    else panel.textContent = 'Chat could not load. Try again.'
  })

  let kept = (on) => {
    try {
      on ? sessionStorage.setItem(KEPT, '1') : sessionStorage.removeItem(KEPT)
    } catch { /* a page with no storage forgets edit mode on reload */ }
  }
  let mode = null
  let close = () => {
    closing = mode?.stop()
    mode = null
    kept(false)
    pencil.setAttribute('aria-pressed', 'false')
  }
  let closing
  let start = async () => {
    pencil.disabled = true
    try {
      let [client, edit] = await Promise.all([
        import(api + 'api/client.js'),
        import(api + 'api/_edit.js'),
      ])
      await closing
      mode = edit.editMode(document, client.drafts(), {
        panel,
        at: api,
        ask,
        report: script?.dataset.yakInteraction,
        done: close,
      })
      kept(true)
      pencil.setAttribute('aria-pressed', 'true')
    } catch (e) {
      let says = document.createElement('p')
      says.textContent = `Edit mode could not load. ${
        matchMedia('(pointer: coarse)').matches ? 'Tap' : 'Click'
      } the pencil to try again.`
      panel.replaceChildren(says)
      // The reporter (report.js) hears it.
      queueMicrotask(() => {
        throw e
      })
    } finally {
      pencil.disabled = false
    }
  }
  pencil.addEventListener('click', () => mode ? close() : start())

  inCorner(host)
  withBody(() => {
    let on = false
    try {
      on = sessionStorage.getItem(KEPT) == '1'
    } catch { /* no storage: edit mode starts off */ }
    if (on) start()
    let idle = globalThis.requestIdleCallback ?? ((run) => setTimeout(run, 250))
    idle(startChat)
  })
})()
