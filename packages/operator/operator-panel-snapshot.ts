/** The page an app or extension sends with a message from its chat. @module */
import { type Clock, resolvers, toBase64, within } from '@yaks/fp'
import {
  type PageContext,
  pageContext,
  screenOf,
  SNAPSHOT,
  SNAPSHOT_BYTES,
} from './operator-panel.ts'

type Snapshot = {
  id: string
  detail: unknown
  image?: unknown
  summary?: unknown
}

/** A picture the parent sent with an earlier message. */
export type Capture = { hash: string; request: string }

/** Only the frame and its authenticated socket know the screen id. The app
 * supplies the summary each time a message leaves, and the picture of the
 * page beside it, which rides with the words as context and is drawn small
 * under them. A picture the same as the one sent with an earlier message
 * refers back to it. */
export let panelSnapshots = (
  origin: string | null,
  ask: (request: { id: string; screen?: true }) => void,
  clock?: Clock,
) => {
  let screen = origin === null ? undefined : crypto.randomUUID()
  let pending = new Map<string, (data: Snapshot) => void>()
  let snapshot = async () => {
    let id = crypto.randomUUID()
    let { promise, resolve } = resolvers<Snapshot>()
    pending.set(id, resolve)
    ask({ id, ...screen ? { screen: true } : {} })
    let data = await within(promise, 3200, clock)
    pending.delete(id)
    return data
  }
  let attach = async (
    form: FormData,
    request: string,
    page: PageContext | null,
    last?: Capture,
  ) => {
    if (!page) {
      form.delete('page')
      return { image: null, detail: null }
    }
    let data = await snapshot()
    let detail = pageContext(data?.detail, origin) ?? { ...page }
    detail.screen = screenOf({ id: screen, summary: data?.summary })
    let { page: address, ...fields } = detail
    form.set('page', address)
    let image =
      data?.image instanceof Blob && data.image.type == 'image/jpeg' &&
        data.image.size <= SNAPSHOT_BYTES
        ? data.image
        : null
    let sent = { ...fields, ...image ? { screenshot: SNAPSHOT } : {} }
    let bytes = new Blob([
      JSON.stringify([address, sent]),
      ...image ? [image] : [],
    ])
    let hash = toBase64(
      new Uint8Array(
        await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()),
      ),
    )
    let repeat = last?.hash == hash ? last.request : undefined
    // The screen names this turn's socket, so it rides even on a repeat.
    form.set(
      'context',
      JSON.stringify(
        repeat
          ? {
            sameAs: repeat,
            ...fields.screen ? { screen: fields.screen } : {},
          }
          : sent,
      ),
    )
    if (image && !repeat) form.set('page_snapshot', image, SNAPSHOT)
    return {
      captured: { hash, request: repeat ?? request },
      image: repeat ? null : image,
      detail,
    }
  }
  return {
    screen,
    attach,
    receive: (data: Snapshot) => pending.get(data.id)?.(data),
  }
}
