/// <reference types="chrome" />
// The side panel: one per window, following the tab active in it. It draws
// ./screen.ts from what storage holds and that tab's address, runs what its
// buttons name, and under them frames the host's chat with the person's
// agent (./frame.ts), telling it of the page beside it when the person
// allowed its site. A site's permission is asked for here, because the
// browser grants one only during a click; signing in and the chat's ticket
// are the background's, which holds the grant. The build bundles it with a
// line that calls `panel` with the configuration.

import {
  allow,
  allowed,
  type Consent,
  dismiss,
  NONE,
  pattern,
  revoke,
  site,
} from './consent.ts'
import { type Config, framed, spaceOf, type Ticket } from './connect.ts'
import { chatting, screen } from './screen.ts'
import { type Glance, glance, heard, snapped, viewing } from './frame.ts'
import { keep, said, stored } from './chrome.ts'

let send = async <T>(does: string): Promise<T | undefined> =>
  (await chrome.runtime.sendMessage({ do: does }))?.value

let consent = async (change: (c: Consent) => Consent) =>
  keep({ consent: change((await stored()).consent ?? NONE) })

// The person's answer to the step waiting on their Do it.
let decide = async (yes: boolean) => {
  let { confirm } = await stored()
  if (confirm) await keep({ confirm: { ...confirm, yes } })
}

// A picture of what the window shows, as the chat takes one: a JPEG. None
// where Chrome lets the extension take none (./answer.ts `unlent`).
let picture = (windowId: number): Promise<Blob | null> =>
  chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 })
    .then(async (url) => await (await fetch(url)).blob())
    .catch(() => null)

export let panel = async (config: Config): Promise<void> => {
  let top = document.querySelector<HTMLElement>('#top')!
  let chat = document.querySelector<HTMLIFrameElement>('#chat')!
  let host = config.panel ? new URL(config.panel).origin : ''
  let { id: windowId = chrome.windows.WINDOW_ID_CURRENT } = await chrome
    .windows.getCurrent()
  let tab: chrome.tabs.Tab | undefined

  // The space the chat is framed for, and whether its ticket could not be
  // had, so it is asked for again once the socket comes back.
  let opened = '', failed = false, restored = false, link = ''
  let open = async (space: string) => {
    opened = space
    failed = false
    let ticket = await send<Ticket>('ticket')
    if (opened != space) return
    if (!ticket) return void (failed = true)
    chat.src = framed({ panel: config.panel! }, ticket.ticket)
  }

  let drawn = ''
  let draw = async () => {
    let s = await stored()
    let state = {
      signed: !!s.grant?.access_token,
      space: s.space,
      link: s.link,
      consent: s.consent ?? NONE,
      tab: tab?.url,
      lend: s.lend,
      confirm: s.confirm?.yes == null ? s.confirm : undefined,
      error: s.error,
    }
    let html = screen(config, state)
    // Drawn again only when it changed, so a fold stays open and a field
    // keeps what is typed in it.
    if (html != drawn) {
      let folded = top.querySelector('details')?.open
      top.innerHTML = drawn = html
      let fold = top.querySelector('details')
      if (fold && folded) fold.open = true
    }
    let on = chatting(config, state)
    let back = s.link == 'connected' && link != 'connected'
    link = s.link ?? ''
    chat.hidden = !on
    if (!on && opened) {
      opened = ''
      chat.src = 'about:blank'
    } else if (on && (opened != s.space || failed && back)) {
      await open(s.space!)
    }
  }

  // The page beside the chat, when the person allowed its site.
  let page = async (): Promise<Glance | null> => {
    let url = tab?.url ?? ''
    let on = site(url)
    let { consent = NONE } = await stored()
    if (tab?.id == null || !on || !allowed(on)(consent)) return null
    let [seen] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: glance,
    }).catch(() => [])
    return { page: url, title: tab.title ?? '', ...seen?.result }
  }
  let tell = async () =>
    chat.contentWindow?.postMessage(viewing(await page()), host)
  let snap = async (id: string) => {
    let detail = await page()
    let image = detail ? await picture(windowId) : null
    chat.contentWindow?.postMessage(snapped(id, detail, image), host)
  }

  // What the frame asks.
  let ASKS: Record<string, (id?: string) => unknown> = {
    ready: () => (restored = false, tell()),
    problem: tell,
    snapshot: (id) => id && snap(id),
    renew: () => opened && open(opened),
    // A frame that lost its ticket opens again once; again, it is told.
    restore: () =>
      restored ? tell() : (restored = true, opened && open(opened)),
    signin: () => send('signin'),
    close: () => globalThis.close(),
    escape: () => globalThis.close(),
  }
  addEventListener('message', (e) => {
    if (e.source != chat.contentWindow || e.origin != host) return
    let a = heard(e.data)
    if (a) ASKS[a.type]?.(a.id)
  })

  // The tab the panel follows, whenever another is active in its window or
  // that one moves.
  let follow = async () => {
    ;[tab] = await chrome.tabs.query({ active: true, windowId })
    await draw()
    await tell()
  }
  chrome.tabs.onActivated.addListener((at) =>
    at.windowId == windowId && follow()
  )
  chrome.tabs.onUpdated.addListener((_, change, t) =>
    t.windowId == windowId && t.active &&
    (change.url || change.title || change.status == 'complete') && follow()
  )

  // What each button does, given the site it names. A permission request must
  // be the first thing a click does, before anything is awaited.
  let DOES: Record<string, (site: string) => Promise<unknown>> = {
    signin: () => send('signin'),
    signout: () => send('signout'),
    change: () => keep({ space: undefined }).then(() => send('connect')),
    allow: async (site) => {
      if (!await chrome.permissions.request({ origins: [pattern(site)] })) {
        return
      }
      await consent(allow(site))
      await tell()
    },
    dismiss: () => consent(dismiss),
    yes: () => decide(true),
    no: () => decide(false),
    revoke: (site) =>
      chrome.permissions.remove({ origins: [pattern(site)] }).catch(() => {})
        .then(() => consent(revoke(site))).then(tell),
  }

  top.addEventListener('click', (e) => {
    let b = e.target instanceof Element && e.target.closest('button[data-do]')
    if (!(b instanceof HTMLButtonElement)) return
    let does = DOES[b.dataset.do ?? '']
    does?.(b.dataset.site ?? '').catch((e) => keep({ error: said(e) }))
  })
  top.addEventListener('submit', (e) => {
    e.preventDefault()
    let form = e.target instanceof HTMLFormElement ? e.target : undefined
    let space = spaceOf(config, String(new FormData(form).get('space') ?? ''))
    keep(
      space ? { space, error: undefined } : {
        error: `That isn't a space's name. It is the part before .${
          new URL(config.origin).host
        } in your space's address.`,
      },
    ).then(() => space && send('connect'))
  })
  chrome.storage.onChanged.addListener(draw)
  // Opening the panel is a click on the extension's button, which lets
  // Chrome take a screenshot of this tab: a screenshot waiting on it is
  // taken again.
  if ((await stored()).lend) await keep({ lend: undefined })
  await follow()
}
