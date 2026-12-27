// The frames a store's page sockets send, as the store notes them: what each
// asked, for what the object ran (@yaks/durable-object/held), a query in a
// retired spelling, an app's use, and where a person's tab is.
import { decode } from '@yaks/api'
import type { Wire } from '@yaks/durable-object'
import type { Ran } from '@yaks/durable-object/held'
import type { ReadOpts } from '@yaks/graph'
import { tabSaid } from '@yaks/notify/whereabouts'
import { mask } from '@yaks/query/core'
import type { PagePresence } from './page-presence.ts'
import type { StoreUses } from './store-uses.ts'

// A batch of reads (`/reads`) carries many lines: what is said stays short.
let ABOUT = 320

/** What a request asked: the query lines of its address, values hidden, so a
 * stall names the query that read the rows and never what a person typed. */
export let asked = (url: URL): string =>
  url.searchParams.getAll('q').map(mask).join(' + ').slice(0, ABOUT)

/** What a store object lends the frames of its sockets. */
export type StoreFramesHost = {
  /** the piece of work the frame is */
  doing: () => Ran | undefined
  /** whether the store holds an app */
  app: () => boolean
  presence: () => Pick<PagePresence, 'said'>
  uses: Pick<StoreUses, 'used' | 'spoke'>
}

/** Takes one frame. A tab a page says is kept for its person's whereabouts,
 * and asks the sockets nothing. */
export let storeFrames = (host: StoreFramesHost) =>
async (
  ws: Wire,
  data: string | ArrayBuffer,
  take: () => Promise<boolean>,
): Promise<void> => {
  let input = decode(data)
  let message = 'value' in input ? input.value : null
  let doing = host.doing()
  if (
    doing && message && typeof message == 'object' &&
    'subscribe' in message && typeof message.subscribe == 'string'
  ) doing.about = mask(message.subscribe).slice(0, ABOUT)
  let tab = tabSaid(message)
  if (tab) return await host.presence().said(ws, tab)
  if (!await take()) return
  if (!message || typeof message != 'object') return
  if ('subscribe' in message) host.uses.spoke(message.subscribe)
  if ('ask' in message) host.uses.spoke(message.ask)
  let held = ws.deserializeAttachment() as { read?: ReadOpts } | null
  let active = host.app() && !held?.read?.administrative &&
    (('ask' in message && typeof message.ask == 'string') ||
      ('relay' in message && Array.isArray(message.relay) &&
        message.relay.length))
  if (active && ws.readyState == 1) host.uses.used()
}
