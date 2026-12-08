/// <reference types="chrome" />
// The side panel: one per window, a frame of yaks.app's Operator chat signed
// in as the person is on yaks.app, and the bridge between that frame and the
// tab active in the window. The frame asks over postMessage (./frame.ts): a
// browser tool's call, which arrived on the frame's own socket to the
// Operator, is answered here from the tab, and the page goes with each
// message the person sends. Every screen is the frame's. Each decision is a
// pure module's; this file only reaches the browser.

import { answering, needs, type Seen } from './answer.ts'
import { aims, named } from './act.ts'
import { pattern, site } from './consent.ts'
import {
  type Glance,
  glance,
  type Heard,
  heard,
  replied,
  snapped,
  viewing,
} from './frame.ts'
import { read } from './read.ts'
import { type Touch, touch, type Touched } from './touch.ts'
import type { Call } from './wire.ts'
import { chatAt, ORIGIN, signingIn } from './yaks.ts'

type Tab = chrome.tabs.Tab & { id: number }

// How long a step waits for the page it started to load, in milliseconds.
let LOAD = 10_000

let wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

let said = (e: unknown) => e instanceof Error ? e.message : String(e)

let chat = document.querySelector<HTMLIFrameElement>('#chat')!
let start = chatAt(location.origin)
let post = (message: object) => chat.contentWindow?.postMessage(message, ORIGIN)
let { id: windowId } = await chrome.windows.getCurrent()

// The tab the panel follows. Chrome says its address on every site but one
// the person keeps from the extension in its site-access menu.
let active = async (): Promise<Tab | undefined> =>
  (await chrome.tabs.query({ active: true, windowId }))
    .find((t): t is Tab => t.id != null)

let usable = async (on: string | null) =>
  !!on && await chrome.permissions.contains({ origins: [pattern(on)] })

let page = async (tab: Tab): Promise<Glance | null> => {
  let [seen] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: glance,
  }).catch(() => [])
  return { page: tab.url!, title: tab.title ?? '', ...seen?.result }
}

// The page beside the chat, when Chrome lets the extension see it.
let beside = async () => {
  let tab = await active()
  return tab && await usable(site(tab.url ?? '')) ? await page(tab) : null
}

let tell = async () => post(viewing(await beside()))

let touched = async (tab: Tab, t: Touch): Promise<Touched> =>
  (await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: touch,
    args: [t],
  }))[0]?.result ?? { controls: [] }

// Where a tab is once what a step started has loaded, and whether the person
// shared its site.
let settled = async (id: number): Promise<Seen['now']> => {
  await wait(300)
  let end = Date.now() + LOAD
  let t = await chrome.tabs.get(id)
  while (t.status == 'loading' && Date.now() < end) {
    await wait(200)
    t = await chrome.tabs.get(id)
  }
  return {
    url: t.url ?? '',
    title: t.title,
    allowed: await usable(site(t.url ?? '')),
  }
}

// What each need asks of the tab (./answer.ts `Need`).
let GIVE: Record<
  NonNullable<ReturnType<typeof needs>>,
  (call: Call['call'], tab: Tab) => Promise<Partial<Seen>>
> = {
  page: async (_, tab) => ({
    page: (await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: read,
    }))[0]?.result,
  }),
  shot: async (_, tab) => ({
    shot: await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }),
  }),
  list: async (_, tab) => {
    let { controls, error } = await touched(tab, { op: 'list' })
    return { controls, more: error }
  },
  act: async (call, tab) => {
    let ref = String(call.args.ref ?? '')
    let [control] = (await touched(tab, { op: 'find', ref })).controls
    if (!control || !named(call.args.name, control)) {
      return { controls: control ? [control] : [] }
    }
    let done = await touched(tab, {
      op: call.tool == 'browser_click' ? 'click' : 'type',
      ref,
      name: control.name,
      text: String(call.args.text ?? ''),
      enter: call.args.enter === true,
    })
    return done.error
      ? { controls: [control], failed: done.error }
      : { controls: [control], now: await settled(tab.id) }
  },
  go: async (call, tab) => {
    let url = String(call.args.url)
    let opened = call.args.new_tab === true
      ? await chrome.tabs.create({ url, active: true })
      : await chrome.tabs.update(tab.id, { url })
    return { now: await settled(opened?.id ?? tab.id) }
  },
}

/** What the tab gives for a call. On a site the person keeps from the
 * extension, Chrome's own request to use it is raised on the tab, which its
 * toolbar shows. */
let look = async (call: Call['call']): Promise<Seen> => {
  let tab = await active()
  let url = tab?.url ?? ''
  let seen: Seen = {
    url,
    title: tab?.title,
    ...tab && !url ? { hidden: true as const } : {},
    allowed: await usable(site(aims(call, url))),
  }
  if (tab && !seen.allowed && call.tool != 'browser_navigate') {
    chrome.permissions.addHostAccessRequest({ tabId: tab.id }).catch(() => {})
  }
  let need = needs(call.tool)
  if (seen.allowed && need && tab) {
    Object.assign(
      seen,
      await GIVE[need](call, tab).catch((e) => ({ failed: said(e) })),
    )
  }
  return seen
}

// A picture of what the window shows, as the chat takes one: a JPEG. None
// where Chrome lets the extension take none (./answer.ts `unlent`).
let picture = (): Promise<Blob | null> =>
  chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 80 })
    .then(async (url) => await (await fetch(url)).blob())
    .catch(() => null)

let snap = async (id: string) => {
  let detail = await beside()
  post(snapped(id, detail, detail ? await picture() : null))
}

// After a sign-in in a tab of its own, the chat opens again once the person
// is past it: signed in, or on another page. The sign-in tab's own first
// loads are still the sign-in.
let signing = false
let back = (url?: string) => {
  if (!signing) return void tell()
  if (signingIn(url)) return
  signing = false
  chat.src = start
}

// What the frame asks, by type.
let DOES: Record<string, (m: Heard) => unknown> = {
  ready: tell,
  problem: tell,
  snapshot: (m) => m.id && snap(m.id),
  call: async (m) =>
    m.call && post(replied(answering(m.call, await look(m.call)).answer)),
  renew: () => chat.src = start,
  restore: () => chat.src = start,
  signin: () => {
    signing = true
    return chrome.tabs.create({ url: `${ORIGIN}/login` })
  },
  microphone: () => chrome.tabs.create({ url: 'mic.html' }),
  close: () => globalThis.close(),
  escape: () => globalThis.close(),
}
addEventListener('message', (e) => {
  if (e.source != chat.contentWindow || e.origin != ORIGIN) return
  let m = heard(e.data)
  if (m) Promise.resolve(DOES[m.type]?.(m)).catch(reportError)
})

// The frame hears of the page as the person moves, and as Chrome's
// site-access menu gives a site to the extension or keeps it.
chrome.tabs.onActivated.addListener(async (at) =>
  at.windowId == windowId && back((await chrome.tabs.get(at.tabId)).url)
)
chrome.tabs.onUpdated.addListener((_, change, t) =>
  t.windowId == windowId && t.active &&
  (change.url || change.title || change.status == 'complete') && back(t.url)
)
chrome.permissions.onAdded.addListener(() => void tell())
chrome.permissions.onRemoved.addListener(() => void tell())

// Opened once the bridge listens, so the chat's first word is heard.
chat.src = start
