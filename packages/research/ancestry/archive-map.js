import { Notice } from '@yaks/ui/parts'
import { kits, themes } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { h, render } from 'preact'
import { readFamilyMap } from './map/ancestry.js'
import { ArchiveMap } from './map/view.js'

let root = document.querySelector('#archive-map')
let base = new URL('./api/', document.baseURI)
let ancestry = new URL('../', base)

let href = (row) => {
  let id = encodeURIComponent(row.entity.eid)
  if (row.ancestor_person) {
    return ancestry.href + '#tree?person=' + id + '&details=1'
  }
  if (row.genealogy_document) return ancestry.href + '#documents?id=' + id
  if (row.genealogy_source) return ancestry.href + '#research?id=' + id
  if (row.genealogy_photo) return ancestry.href + '#photos?id=' + id
}

let open = async () => {
  let [client] = await Promise.all([
    import(new URL('client.js', base).href),
    wear({ kits, theme: themes.linen }),
  ])
  return h(ArchiveMap, {
    app: client.default,
    read: readFamilyMap,
    files: new URL('blob/', base).href,
    href,
  })
}

open().catch((error) => {
  if (error.status == null) globalThis.reportError(error)
  return h(Notice, { mod: 'negative', role: 'alert' }, error.message)
}).then((view) => {
  root.replaceChildren()
  render(view, root)
})
