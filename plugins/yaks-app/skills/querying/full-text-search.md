## Full-text search

A bare word searches doc titles and bodies and other searchable properties. On a
released app, the answer comes back ranked, best first:

    await readOnce('lemon')
    await search('lemon')                  // the same search
    await readOnce('lemon&.recipe&?doc')    // ranked, and only recipes

    → [{ kind: 'recipe', entity: {…},
         doc: {title: 'Lemon drizzle', body: '3 lemons, 200g butter'},
         recipe: {minutes: 50, serves: 8},
         rank: {title: 'Lemon drizzle', snip: '3 \x01lemons\x02, 200g butter',
                score: 2.0000017} }]

A word names no component to leave out, so, as with `id=` above, a filter of
only words returns the whole entity, the app's own components included. That
lets a page render search results directly. With a component named beside the
word, the ordinary rule applies: `lemon&.recipe` returns recipes with no titles,
`lemon&.recipe&?doc` returns both.

`rank` is added to live search results and is never stored. Its `snip` marks the
match with `\x01` and `\x02` so a page can wrap it in its own markup; the store
never returns HTML.

A draft preview searches its branch data, including draft edits, instead of the
live index. Its results follow the query’s order, without ranks or snippets.

Terms match whole tokens: `lemon` does not find `lemons`. A trailing `*`
prefix-matches, and quotes make a phrase:

    await readOnce('lemo*')
    await readOnce('"coconut milk"')

Words and predicates can be mixed in one filter, so a search box can pass its
whole string to `readOnce()`, and a saved filter is a valid search.
