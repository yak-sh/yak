import { type Nested, nested } from '@yaks/api/body'
import type { Row } from './rsvp.ts'

type Person = Nested & { id?: string; reply_attributes?: Nested }
type Account = Record<string, Record<string, Person>>

// The Rails form's guests: each person's names beside their reply's fields.
// `replies` reads only the editable ones, and `eid` comes from the household.
export let legacyGuests = (fields: URLSearchParams, rows: Row[]) => {
  let { account = {} } = nested(fields) as { account?: Account }
  let people = { ...account.people_attributes, ...account.related_attributes }
  return Object.values(people).map(({ id, reply_attributes, ...person }) => ({
    ...person,
    ...typeof reply_attributes === 'object' && reply_attributes,
    eid: rows.find(({ guest }) => String(guest.order) === id)?.entity.eid,
  }))
}
