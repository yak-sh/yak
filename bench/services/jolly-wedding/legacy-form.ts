import type { Fields, Row } from './rsvp.ts'

let FIELD =
  /^account\[(?:people|related)_attributes\]\[(\d+)\](?:\[reply_attributes\])?\[(\w+)\]$/
let EDITABLE = [
  'id',
  'first_name',
  'last_name',
  'attending',
  'dietary_restrictions',
  'kids_meal',
]

export let legacyGuests = (fields: URLSearchParams, rows: Row[]) => {
  let people = new Map<string, Fields>()
  for (let [name, value] of fields) {
    let match = FIELD.exec(name)
    if (!match || !EDITABLE.includes(match[2])) continue
    if (match[2] === 'id' && name.includes('[reply_attributes]')) continue
    let person = people.get(match[1]) ?? {}
    person[match[2]] = value
    people.set(match[1], person)
  }
  return [...people.values()].map(({ id, ...person }) => ({
    ...person,
    eid: rows.find(({ guest }) => String(guest.order) === id)?.entity.eid,
  }))
}
