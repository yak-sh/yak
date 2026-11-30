import { carried } from '@yaks/platform/installs'
import { kits, skins, stylesheet, themes } from '@yaks/ui'
import { Notice } from '@yaks/ui/parts'
import { h, render } from 'preact'
import { Page } from './page.js'

let root = document.querySelector('#history')
let base = new URL('./api/', document.baseURI)

let open = async () => {
  let [client, env, css] = await Promise.all([
    import(new URL('client.js', base).href),
    fetch(new URL('env', base)).then((res) => {
      if (!res.ok) throw Error('The archive settings are unavailable.')
      return res.json()
    }),
    stylesheet({ kits, theme: themes.linen, skin: skins.pencil }),
  ])
  let style = document.createElement('style')
  style.textContent = css
  document.head.append(style)

  let app = env.RESEARCH ? client.store(env.RESEARCH) : client.default
  let at = new URL(env.RESEARCH ?? base.href, base)
  let files = carried(new URL('blob/', at), base)

  let [who, defs] = await Promise.all([app.me(), app.words()])
  let linked = !!env.RESEARCH
  let archive = new URL('../', at)
  render(
    h(Page, {
      app: { ...app, draftEid: client.draftEid },
      who,
      defs,
      drafts: app.drafts(who.person ? { by: who.person } : undefined),
      files: files.href,
      archive,
      linked,
    }),
    root,
  )
}

open().catch((e) => {
  render(h(Notice, { mod: 'negative', role: 'alert' }, e.message), root)
  if (e.status == null) globalThis.reportError(e)
})
