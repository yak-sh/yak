// A space's mailbox became one of its Gmail connections (T-7661): the
// `gmail-mailbox` integration is gone, and each connection made through it
// moves onto `gmail`, or onto the space's Gmail connection already connected as
// the address its mailbox chose.
import { CONNECTION, INTEGRATION, integrationEid } from '@yaks/connections'
import type { Bundle, Comp } from '@yaks/graph'
import { GMAIL } from '@yaks/mail/gmail'
import { type Line, line } from '@yaks/query'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Rule } from './mover.ts'

// The integration's name, frozen here: it is history.
let RETIRED = 'gmail-mailbox'

let connectionOf = (b: Bundle) => (b[CONNECTION] ?? {}) as Comp

/** One row of the retired integration's: its own row is deleted, and a
 * connection through it is retyped, or replaced by the space's Gmail
 * connection that is already the account its mailbox chose. */
export let gmailMailboxMove = (
  row: Bundle,
  read: (line: Line) => Bundle[] = () => [],
): Bundle[] => {
  let eid = row.entity.eid
  if (row[INTEGRATION]) return [{ entity: { eid }, $delete: true }]
  let c = connectionOf(row)
  if (c.integration != RETIRED) return []
  let [box] = read(line`.gmail_mailbox.connection=${eid}&*`)
  let address = (box?.gmail_mailbox as Comp | undefined)?.address
  let [same] = address
    ? read(
      line`.${CONNECTION}.owner=${
        String(c.owner)
      }&.${CONNECTION}.integration=${GMAIL}&*`,
    ).filter((b) => connectionOf(b).account == address)
      .toSorted((a, b) =>
        +(connectionOf(b).status == 'connected') -
        +(connectionOf(a).status == 'connected')
      )
    : []
  return same
    ? [
      {
        entity: { eid: box.entity.eid },
        gmail_mailbox: { connection: same.entity.eid },
      },
      { entity: { eid }, $delete: true },
    ]
    : [{ entity: { eid }, [CONNECTION]: { integration: GMAIL } }]
}

export let gmailMailboxRule: Rule = {
  mark: 'yak/store/gmail-mailbox-connection/1',
  stores: [PLATFORM_STORE],
  live: 'all',
  find: line`.${CONNECTION}.integration=${RETIRED}&*|.entity.eid=${
    integrationEid(RETIRED)
  }&.${INTEGRATION}&*`,
  move: gmailMailboxMove,
}
