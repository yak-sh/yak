/** A space's yearly plan requested by invoice. The provider may accept the
 * subscription and lose the answer, so every attempt uses the same key.
 * Only the progress, never billing details or provider errors, goes to the page. */
import type { Handlers } from '@yaks/effects'
import { type Progress, progress } from '@yaks/effects/progress'
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import { type Line, line, sub } from '@yaks/query'
import type { Space } from '@yaks/platform/directory-types'

type At = Pick<Space, 'eid' | 'plan'>
type Ask = {
  key: string
  email: string
  name: string
  contact: string
}

type Tried = { count: number; next?: string | null }

export let invoiceKey = ({ eid, plan }: At): string =>
  `invoice|${eid}|${plan?.subscription ?? ''}|${plan?.at ?? ''}`

/** One request per space. A second submit cannot replace the recipient
 * while the first is in flight, or revive a request after the plan moves. */
export let requestInvoice = (
  space: At,
  to: { email: string; name: string },
  contact: string,
): Bundle => ({
  entity: { eid: space.eid },
  plan_invoice: { ...to, contact, key: invoiceKey(space) },
  $was: {
    plan_invoice: { key: null },
    plan: { at: token(space.plan?.at || null) },
  },
})

/** Invoice progress by space identity, or by address when read alongside
 * the dashboard's admission. Only the attempt belongs in the read result. */
export let invoicing = async (
  dir: { read(q: Line): Promise<Bundle[]> },
  space: string | { slug: string },
): Promise<Progress | null> => {
  let at = typeof space == 'string'
    ? line`.entity.eid=${space}`
    : line`.space.slug=${space.slug}`
  let [row] = await dir.read(
    line`${
      sub(at)
    }&.plan_invoice&?invoice_attempt&.fields=invoice_attempt.count,invoice_attempt.next`,
  )
  if (!row) return null
  let tried = row.invoice_attempt as Tried | undefined
  return progress(
    tried && !tried.next ? { state: 'failed' } : { next: tried?.next },
    {
      kept: 'We saved your invoice request.',
      pending:
        'We’re asking the payment provider to send it. The Pro plan starts when you pay.',
      retrying:
        'The payment provider hasn’t confirmed your invoice yet. We’ll try again automatically.',
      failed:
        'We couldn’t confirm your invoice after several tries. Contact support before requesting another one.',
    },
  )
}

/** A webhook can confirm the subscription before a retry. Read the plan
 * again before each call, including after a restart. */
export let issuingInvoices = <S extends At & { trashed?: unknown }>(
  at: (space: string) => Promise<S | null>,
  issue: (space: S, request: Ask) => Promise<unknown>,
): Handlers => ({
  issue_plan_invoice: async ({ entity }, tx, _write, attempt) => {
    let [row] = await tx.get([entity.eid], ['plan_invoice', 'invoice_attempt'])
    let request = row?.plan_invoice as Ask | undefined
    let previous = row?.invoice_attempt as Tried | undefined
    if (!request || previous && !previous.next) return
    if (!attempt?.perform) throw new Error('Invoicing requires the effect pool')
    await attempt.perform({
      previous,
      tries: 12,
      backoff: { baseMs: 5000, capMs: 300_000 },
      run: async () => {
        let space = await at(entity.eid)
        if (!space || space.trashed || request.key != invoiceKey(space)) return
        await issue(space, request)
      },
      record: ({ state, attempt: { count, next } }) =>
        state == 'succeeded'
          ? { plan_invoice: null, invoice_attempt: null }
          : { invoice_attempt: { count, next } },
    })
  },
})
