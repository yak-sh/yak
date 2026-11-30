import { carried } from '@yaks/platform/installs'
import { Notice } from '@yaks/ui/parts'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { h, render } from 'preact'
import { Page } from './page.js'

let root = document.querySelector('#history')
let base = new URL('./api/', document.baseURI)

let open = async () => {
  let [client] = await Promise.all([
    import(new URL('client.js', base).href),
    wear({ kits, theme: themes.linen }),
  ])

  let app = client.default
  let files = carried(new URL('blob/', base), base)

  let [who, defs] = await Promise.all([app.me(), app.words()])
  return h(Page, {
    app: { ...app, draftEid: client.draftEid },
    who,
    defs,
    drafts: app.drafts(who.person ? { by: who.person } : undefined),
    files: files.href,
    archive: new URL('../', base),
  })
}

open()
  .catch((e) => {
    if (e.status == null) globalThis.reportError(e)
    return h(Notice, { mod: 'negative', role: 'alert' }, e.message)
  })
  .then((view) => {
    root.replaceChildren()
    render(view, root)
  })
