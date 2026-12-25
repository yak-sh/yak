// A posted notice, fanned out as a letter to each confirmed subscriber. It
// reads and writes only through its run, so a worker with no graph can take it,
// and asks for each sealed link, so it holds no secret.
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Handler, Handlers } from '@yaks/effects'

/** Someone who asked for an app's notices. */
export type Subscription = Bundle & {
  notice_subscription: {
    owner: string
    root: string
    ticket: string
    requested_at: string
  }
  notice_confirmed?: { at: string }
}

/** What sending an app's notices is lent. */
export type Posting = {
  app: string | null
  /** the link that ends each of these subscriptions, in their order */
  unsubscribes: (rows: Subscription[]) => Promise<string[]>
}

let PAGE = 100

/** A letter only the app itself may read. */
export let privateLetter = (
  app: string | null,
  eid: string,
  to: string,
  title: string,
  body: string,
): Bundle => ({
  entity: { eid },
  doc: { title, body },
  mail: {},
  deliver: { to },
  notice_letter: { owner: app },
})

/** A notice's durable fan-out uses stable letter ids, so retries cannot resend. */
export let noticePost =
  ({ app, unsubscribes }: Posting): Handler => async (event, tx, write) => {
    let [notice] = await tx.get([event.entity.eid])
    if (!notice?.doc) return
    let doc = notice.doc as { title?: string; body?: string }
    let was = (notice.notice_posted as { at?: string } | undefined)?.at
    let posted = was ?? event.at
    let rows = (app
      ? await tx.read(
        line`.notice_subscription.owner=${app} .notice_confirmed`,
      )
      : []) as Subscription[]
    let due = rows
      .filter((row) => !posted || row.notice_confirmed!.at <= posted)
      .map((row) => ({
        row,
        eid: derivedEid(
          JSON.stringify(['notice_letter', notice.entity.eid, row.entity.eid]),
        ),
      }))
    if (!was) {
      await write([{
        entity: notice.entity,
        notice_posted: { at: event.at ?? new Date().toISOString() },
      }])
    }
    // A page at a time: a worker's read of these ids travels in a URL.
    for (let i = 0; i < due.length; i += PAGE) {
      let page = due.slice(i, i + PAGE)
      let held = new Set(
        (await tx.get(page.map((d) => d.eid))).map((b) => b?.entity.eid),
      )
      page = page.filter((d) => !held.has(d.eid))
      if (!page.length) continue
      let links = await unsubscribes(page.map((d) => d.row))
      await write(page.map(({ row, eid }, n) =>
        privateLetter(
          app,
          eid,
          row.entity.eid,
          doc.title ?? 'Notice',
          `${doc.body ?? ''}\n\n[Unsubscribe](${links[n]})`,
        )
      ))
    }
  }

/** The effects of a worker that sends notices and does nothing else of this
 * package's. */
export let effects = (
  _host: unknown,
  { notices }: { notices?: Posting } = {},
): Handlers => notices ? { notice_post: noticePost(notices) } : {}
