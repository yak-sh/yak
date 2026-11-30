import { nameOf } from './model.js'

export let datedEvents = (groups, people, yearOf) =>
  groups.flatMap(({ id: placeId, at, label: place, entries }) =>
    at
      ? entries.flatMap((entry) => {
        let person = people.get(entry.subject)
        let year = yearOf(entry.from)
        return person?.ancestor_person && year
          ? [{
            id: entry.id + ':' + placeId,
            person: entry.subject,
            name: nameOf(person),
            label: entry.label,
            place,
            placeId,
            year,
            at,
          }]
          : []
      })
      : []
  )
