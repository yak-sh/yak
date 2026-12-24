// What a connector's `subscriptions/listen` stream hears. The kernel holds the
// client's stream, for as long as half a day, and follows the person's Wire
// over a socket that lets the Wire sleep between calls.
import type { Door } from '@yaks/durable-object/door'
import { identityEid } from '@yaks/graph/identity'
import type { Kept } from '@yaks/api/reached'
import { type Heard, holder, type Log } from '@yaks/mcp/stream'
import { caught } from '@yaks/workerd/defects'
import { ACTIVITY_WS } from './connected-activity.ts'
import { type Watch, watching } from '@yaks/platform/store-sockets'
import type { Asked } from './wire.ts'

let LINE = '.mcpNews.holder='

/** The line that follows one client's news. */
export let newsLine = (who: string): string => LINE + JSON.stringify(who)

/** Follow a client's news in its log, or nothing for a line of another kind.
 * The first frame is empty: news is only what happens after it. */
export let newsIn = (
  log: Pick<Log, 'follow'>,
  line: string,
  sink: (frame: Kept) => void,
): (() => void) | undefined => {
  if (!line.startsWith(LINE)) return
  let who = String(JSON.parse(line.slice(LINE.length)))
  let stop = log.follow(who, (method) =>
    sink({
      bundles: [{
        entity: { eid: identityEid('yak/mcp-news', [who, method]) },
        mcpNews: { method },
      }],
    }))
  sink({ bundles: [], reset: true })
  return stop
}

/** Follow a client's news from the kernel. A client whose list was already old
 * as its stream opened, such as one a deploy cut off, is told at once. */
export let newsOf = (
  { wire, asked, rostered, watch = watching }: {
    wire: Door
    asked: Asked
    rostered: (asked: Asked) => Promise<Heard>
    watch?: Watch
  },
  publish: (method: string) => void,
): () => void => {
  let failed = (e: unknown) => caught(e, { request: 'mcp listen' })
  rostered(asked).then(({ moved }) => {
    if (moved) publish('notifications/tools/list_changed')
  }).catch(failed)
  return watch(
    wire,
    'mcp news',
    newsLine(holder(asked)),
    ({ bundles, refused }) => {
      if (refused) return void failed(refused)
      for (let { mcpNews } of bundles ?? []) {
        publish(String((mcpNews as { method: string }).method))
      }
    },
    {},
    ACTIVITY_WS,
  )
}
