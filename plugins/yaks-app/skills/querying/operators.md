## Operators

    .recipe.cuisine=thai          equals
    .recipe.cuisine!=thai         not
    .doc.title~=drizzle           contains, case-insensitive, literal
    .recipe.minutes<30            less than
    .recipe.minutes<=30           at most
    .recipe.serves>4              more than
    .recipe.serves>=4             at least
    .recipe.cuisine=thai,british  any of
    .recipe.minutes=20..35        a range, both ends included
    .recipe.minutes=20...35       a range, the end excluded
    !recipe.cuisine              the property is empty or absent
    .recipe.cuisine               the property has a value

A number property compares numerically and every other property as text, which
is why an ISO stamp compares correctly as text. A comparison a property's type
cannot make, such as `.recipe.serves>many`, is refused rather than guessed.

A list and a range are values, not extra syntax: `.recipe.cuisine!=thai,indian`
is "neither", and `.recipe.minutes!=20..35` is "outside that range".

`!=` requires a value after it. To find recipes with a cuisine, write
`.recipe.cuisine` by itself. A query ending in `.recipe.cuisine!=` is refused
with that spelling.

`.recipe.cuisine!=thai` also matches rows that lack a cuisine. Combine presence
and inequality to find recipes whose cuisine has a value other than `thai`.

    await readOnce('.recipe.cuisine&.recipe.cuisine!=thai&?doc')

`~=` is a plain substring test on the stored text, not full-text search: it
finds `drizzle` inside `Lemon drizzle`, and it will not stem, rank, or match
across a word boundary. Bare words do full-text search (see Full-text search,
below).
