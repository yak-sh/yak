import { cloneElement, createElement as h } from 'react'
import { markup as renderToString } from '@yaks/html'
import { parseHTML } from 'linkedom'
import type { Connections, Face, Offered, Shown } from './connections-page.ts'
import {
  connectionsSearch,
  type ConnectionsView,
  connectionsView,
} from './connections-view.ts'

export let SPACE = 'space-1'
export let ADA = 'person-1'

export let face = (name: string, title = name): Face => ({
  name,
  title,
  tagline: '',
  site: '',
  logo: '',
  image: '',
  instructions: '',
  theirs: false,
  fields: [{ name: 'key', label: 'Key' }],
})

/** A connection through `name`: holding a credential its service took,
 * unless `stands` says it holds none or the service refused it. */
export let shown = (
  name: string,
  stands: 'held' | 'unheld' | 'refused' = 'held',
): Shown => ({
  eid: `c-${name}`,
  integration: name,
  face: face(name),
  own: false,
  each: false,
  held: stands != 'unheld',
  standing: {
    state: stands == 'held' ? 'connected' : 'unconnected',
    reason: stands == 'refused' ? 'Token revoked.' : '',
  },
  account: '',
  title: '',
  keyed: true,
  hosts: [`api.${name}.test`],
  about: null,
  listed: false,
  scopes: [],
  access: [],
  lacking: [],
  apps: [],
  binding: name.toUpperCase(),
  available: [],
  saving: '',
  instructions: '',
  failed: '',
  mailbox: null,
  mailable: false,
})

export let offered = (name: string): Offered => ({
  name,
  keyed: true,
  face: face(name),
})

/** A page holding the weather connection and offering cal. */
export let connections = (over: Partial<Connections> = {}): Connections => ({
  on: true,
  list: [shown('weather')],
  services: [],
  built: [offered('cal')],
  borrowed: [],
  ...over,
})

export let connectionsViewOf = (ask = ''): ConnectionsView => ({
  person: ADA,
  space: { eid: SPACE, slug: 'ada' },
  env: { APEX: 'yaks.test' },
  spaces: [],
  ask,
})

/** The page as the server draws it, in a document of its own. */
export let page = (view = connectionsViewOf(), c = connections()) => {
  let content = connectionsView(view, c)
  let html = renderToString(
    h(
      'div',
      null,
      h(
        'header',
        null,
        cloneElement(connectionsSearch(view, c), { controls: 'content' }),
      ),
      h(
        'main',
        { id: 'content' },
        h(
          'div',
          {
            'data-view': 'connections',
            'data-connections-view': JSON.stringify(view),
          },
          content,
        ),
      ),
    ),
  )
  let { document } = parseHTML(`<html><body>${html}</body></html>`)
  return document.querySelector<HTMLElement>('[data-view]')!
}
