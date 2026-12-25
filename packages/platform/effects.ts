// The effects a hosted store owes that are this package's own, each where the
// host lends what it needs: in an app's store `notice_post`, a posted notice
// sent to its confirmed subscribers; in the directory yaks.app's letters to its
// members, the outreach trials and the hourly refusal report.
import type { Comp } from '@yaks/graph'
import type { Handlers } from '@yaks/effects'
import { noticeEnabled } from '@yaks/mail/notices-vocab'
import type { Noticing } from '@yaks/mail/notices'
import type { Subscription } from '@yaks/mail/notice-post'
import type { Mailroom } from '@yaks/mail/member-letters'
import type { Trials } from '@yaks/mail/outreach-trial'

/** What a host lends this package's effects. */
export type Lent = {
  noticing?: Noticing
  /** what a member letter is written and sent with */
  letters?: Mailroom
  /** what an outreach trial is sent and read with */
  trials?: () => Promise<Trials>
  /** report the refusals counted by the hour a wake fired */
  refusals?: (fired: string) => Promise<unknown>
}

export let effects = (
  _host: unknown,
  { noticing, letters, trials, refusals }: Lent = {},
): Handlers => ({
  ...noticing && noticeEnabled(noticing.graph.vocab)
    ? {
      notice_post: async (...args) => {
        let [{ noticePost }, { link }] = await Promise.all([
          import('@yaks/mail/notice-post'),
          import('@yaks/mail/notices'),
        ])
        let unsubscribes = (rows: Subscription[]) =>
          Promise.all(rows.map((row) => link(noticing, row, 'unsubscribe')))
        return await noticePost({ app: noticing.app, unsubscribes })(...args)
      },
    } satisfies Handlers
    : {},
  ...letters ? lettering(letters) : {},
  ...trials
    ? {
      outreach_write: async (event) =>
        await (await import('@yaks/mail/outreach-trial'))
          .write(await trials(), event.entity.eid),
      outreach_read: async (event) =>
        await (await import('@yaks/mail/outreach-trial'))
          .collect(await trials(), event.entity.eid),
    } satisfies Handlers
    : {},
  ...refusals
    ? {
      report_refusals: async (event, tx) => {
        let [row] = await tx.get([event.entity.eid])
        let fired = (row?.fired as Comp | undefined)?.at
        if (fired) await refusals(String(fired))
      },
    } satisfies Handlers
    : {},
})

// The letters' effects, loaded as the first letter is sent.
let lettering = (room: Mailroom): Handlers =>
  Object.fromEntries(
    ['member_letter_prove', 'member_letter_send'].map((name) => [
      name,
      async (...args: Parameters<Handlers[string]>) =>
        await (await import('@yaks/mail/member-letters'))
          .letterEffects(room)[name](...args),
    ]),
  )
