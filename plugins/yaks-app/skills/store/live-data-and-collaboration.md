## Live data and collaboration

On a kit page, read the query the component draws with `useAnswered()` and draw
it through `Answer`. The hook opens and closes the live query as the component
mounts and unmounts; `Answer` says the list is loading until anything is known,
empty only once the store answered nothing (or answered nothing before and the
page is now offline), and why when it refused, and draws the rows otherwise.
Rows from the store's first snapshot show at once; while the live answer is
awaited or the page is offline, a note says so in a corner over the rows, and no
state change moves what is on screen. `useRows()` gives the rows alone.

```ts ignore
import { createElement as h } from 'react'
import { Answer, useAnswered } from '@yaks/ux'

let { default: app } = await import(
  new URL('api/client.js', document.baseURI).href
)

let Recipes = () =>
  h(Answer, {
    answered: useAnswered(app, '.recipe&?doc'),
    empty: 'No recipes yet',
    failed: 'The recipes could not load.',
    children: drawRecipes,
  })
```

On a plain JavaScript page, `subscribe(filter, draw)` gives the view its initial
rows and calls `draw` again when the answer changes. `draw(rows, state)` is also
told what is known: `state.status` is `loading` (nothing yet), `cached` (an
earlier answer, catching up), `live` or `refused`, and `state.offline` says the
page is cut off. Say "none yet" only when the status is not `loading`. Use
`watch(filter)` when you need a live query handle and `readOnce(filter)` when an
operation needs a snapshot.

Save shared changes with `apply()`. The live query updates every open view of
the same data, including another person's page. Keep unsaved input while the
view updates and wait for the write receipt before showing it as saved.

Check collaboration in two views of the same store. Save in one and see the
change appear in the other without refreshing. Check edits and deletes the app
supports as well as new rows.
