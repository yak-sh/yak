import { carried } from '@yaks/platform/installs'
import { Notice } from '@yaks/ui/parts'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { h, render } from 'preact'
import { Page } from './page.js'

let root = document.querySelector('#history')
let base = new URL('./api/', document.baseURI)

let open = async () => {
  let [client, env] = await Promise.all([
    import(new URL('client.js', base).href),
    fetch(new URL('env', base)).then((res) => {
      // Draft previews expose only their isolated store.
      if (res.status == 404) return {}
      if (!res.ok) throw Error('The archive settings are unavailable.')
      return res.json()
    }),
    wear({ kits, theme: themes.linen }),
  ])

  let app = env.RESEARCH ? client.store(env.RESEARCH) : client.default
  let at = new URL(env.RESEARCH ?? base.href, base)
  let files = carried(new URL('blob/', at), base)

  let [who, defs] = await Promise.all([app.me(), app.words()])
  let linked = !!env.RESEARCH
  let archive = new URL('../', at)
  return h(Page, {
    app: { ...app, draftEid: client.draftEid },
    who,
    defs,
    drafts: app.drafts(who.person ? { by: who.person } : undefined),
    files: files.href,
    archive,
    linked,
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
