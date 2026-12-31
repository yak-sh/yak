## Example filters

    .recipe&?doc
      every recipe, with its title and body

    .recipe.minutes<=30&?doc
      what you can cook in half an hour

    .recipe.cuisine=thai,vietnamese&?doc
      two cuisines at once

    .doc.title~=lemon&.recipe
      recipes whose title contains lemon — a substring, not a search, and the
      title predicate already asked for the doc

    .chore&!completed&?doc
      the chores still to do

    .chore&.completed.at=today&?doc
      the chores done today

    .chore&.count
      how many chores there are, without listing one

    .task.status=open&.tally=filed.domain
      how much open work each part of the house has

    .reading&.reading.done=1&.reading.started>=2026-01-01&?doc
      books finished since the new year (your own bool is 1, your own time
      is ISO text)

    .recipe&!comments&?doc
      recipes nobody has commented on

    .doc&.created.by=<who.person>&.created&limit=20
      the newest twenty things this person saved, with their stamps

    id=<eid>
      one entity, whole, however many components it has

The whole guide is at <https://yaks.app/docs.md>.
