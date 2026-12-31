## Counting: `.count`, `.tally` and `.distinct`

Three directives return a value instead of rows. They are written beside the
filters that select the rows they reduce, and they read from the index, so a
page that needs a number should ask for the number, not fetch the rows to count.

    await readOnce('.recipe&.count')
    → {count: 3}

    await readOnce('.recipe&.tally=recipe.cuisine')
    → {tally: {american: 1, british: 1, thai: 1}}

    await readOnce('.recipe&.distinct=recipe.cuisine')
    → {distinct: ['american', 'british', 'thai']}

`.count` counts what the rest of the filter selects. `.tally=` counts each value
of one property; `.distinct=` returns those values themselves, sorted. Both name
one property, never a path, and your own properties must be written with their
component — `.tally=recipe.cuisine`, not `.tally=cuisine`. A time property is
counted by the exact instant it stores; the grammar has no date functions, so to
count by day, read the times with `.fields=` and group them in your code.

The answer is an object, not an array, so a page has to branch on which it asked
for. Ask for one aggregate at a time: with two in one filter, only the first is
used.

    let { count } = await readOnce('.chore&!completed&.count')
    badge.textContent = `${count} to do`
