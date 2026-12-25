/**
 * The `/repl` page in the browser (./mcp-repl.ts): the REPL
 * (@yaks/mcp-client/repl) over yaks.app's own `/mcp`. What is typed is kept as
 * the person's drafts (@yaks/connections/settings-drafts-browser), the session's calls in
 * the tab's storage, and what is picked in the address.
 *
 * @module
 */
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { copying } from '@yaks/ui/copy-browser'
import { inPage } from '@yaks/ui/in-page'
import { caught } from '@yaks/client/caught'
import { Repl, type ReplProps } from '@yaks/mcp-client/repl'
import { rpcClient } from '@yaks/mcp-client/rpc'
import { MCP_REPL } from '@yaks/platform/routes'
import { settingsDrafts } from '@yaks/connections/settings-drafts-browser'

/** The view's root. */
export let VIEW = '[data-mcp-repl]'

/** Where signing in comes back to what was on screen. */
export let signIn = (at: string): string =>
  `/login?return=${encodeURIComponent(MCP_REPL + (at ? `#${at}` : ''))}`

type Win = {
  location: { hash: string; assign: (to: string) => void }
  addEventListener: (type: string, heard: () => void) => void
  removeEventListener: (type: string, heard: () => void) => void
}

/** Draw the REPL in `root`, again as the address moves. The answer lets go of
 * it all. */
export let bindRepl = (
  root: HTMLElement,
  { client, desk, storage, report }: Pick<
    ReplProps,
    'client' | 'desk' | 'storage' | 'report'
  >,
  win: Win = globalThis,
): () => void => {
  let person = root.getAttribute('data-mcp-repl')
  let draw = () => {
    let at = win.location.hash.slice(1)
    render(
      h(Repl, {
        client,
        desk,
        storage,
        report,
        slot: `yaks:mcp-repl:${person}`,
        at,
        signIn,
        leave: (to: string) => win.location.assign(to),
      }),
      root,
    )
  }
  // A new pick is read from its top, wherever the list was scrolled to.
  let moved = () => {
    draw()
    if ((root.getBoundingClientRect?.().top ?? 0) < 0) root.scrollIntoView()
  }
  win.addEventListener('hashchange', moved)
  draw()
  let still = copying(root)
  return () => {
    win.removeEventListener('hashchange', moved)
    still()
    render(null, root)
  }
}

let root = inPage() ? document.querySelector<HTMLElement>(VIEW) : null
if (root) {
  // The server's words while it loaded go; React draws into an empty root.
  root.replaceChildren()
  bindRepl(root, {
    client: rpcClient({ url: '/mcp', name: 'yaks.app/repl' }),
    desk: settingsDrafts({
      scope: 'repl',
      by: root.getAttribute('data-mcp-repl')!,
    }),
    storage: sessionStorage,
    report: (error) => caught(error, 'mcp repl'),
  })
}
