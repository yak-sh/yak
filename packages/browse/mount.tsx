/** @jsxImportSource react */
import './domain-host.tsx'
import './browser-links.ts'
// Mount the browsing app with the configured plugins’ shared views and home
// query. The door chooses the facets; domains own their queries and readings.
import { render } from '@yaks/react/draw'
import { agreementProbe, boot, clientId, config } from './live.ts'
import { restore } from './components/nav.tsx'
import { App } from './components/App.tsx'
import { ux } from './components/registry.ts'
import { contribute, type Facet } from './components/inspect.tsx'
import { box, type Hosting } from './hosting.ts'
import { lone } from '@yaks/draft/input'
import { Ux } from '@yaks/ux'
import { selecting } from '@yaks/ux/select'
import { panes } from '@yaks/ui/panes-browser'
import { contextMenus } from '@yaks/ux/context-menu-browser'
import { searchLists } from '@yaks/ux/search'
import { swipe } from '@yaks/ux/swipe'

export let mount = async (
  facets: Facet[] = [],
  home?: Hosting['home'],
) => {
  if (home) {
    let g = globalThis as { YAK_WEB?: Hosting }
    g.YAK_WEB = { ...(g.YAK_WEB ?? box), home }
  }
  await contribute(facets)

  // Name this tab to the socket before it opens, so its writes journal a
  // resolved actor (T-6669). Fill the cache, open the socket, render.
  config.client = clientId()
  config.agreement = agreementProbe(location.search)
  await boot()
  // Until this browser is bound to someone, it types as the graph's lone
  // person (components/drafts.ts).
  void lone()

  restore()

  // The cursor is update-only: nav.tsx publishes where this client
  // looks, but nothing reads it back to move the tab. Rendering answers to the
  // URL and to gestures, never to graph state, so there is no follow to arm here.

  // A Select opens the kit's list of its choices.
  selecting(document)
  // A card's menu, and on a phone the side: opened by its link or a swipe.
  contextMenus(document)
  // A search over the rows of the page it is on.
  searchLists(document)
  panes(document, window)
  swipe(document, window)
  render(
    <Ux host={ux}>
      <App />
    </Ux>,
    document.body,
  )
}
