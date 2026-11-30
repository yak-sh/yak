export function legacyGuests(fields, rows) {
  let people = new Map()
  for (let [name, value] of fields) {
    let match =
      /^account\[(?:people|related)_attributes\]\[(\d+)\](?:\[reply_attributes\])?\[(\w+)\]$/
        .exec(name)
    if (
      !match ||
      ![
        'id',
        'first_name',
        'last_name',
        'attending',
        'dietary_restrictions',
        'kids_meal',
      ].includes(match[2])
    ) continue
    let person = people.get(match[1]) || {}
    if (match[2] === 'id' && name.includes('[reply_attributes]')) continue
    person[match[2]] = value
    people.set(match[1], person)
  }
  return [...people.values()].map(({ id, ...person }) => ({
    ...person,
    eid: rows.find(({ guest }) => String(guest.order) === id)?.entity.eid,
  }))
}
