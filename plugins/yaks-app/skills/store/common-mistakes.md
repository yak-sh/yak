## Common mistakes

**Asking for the wrong components.** A row carries only the components its
filter named. `readOnce('.recipe')` returns recipes with no titles, and a page
drawing `row.doc.title` prints `undefined` for every one of them. Ask for the
title beside it: `readOnce('.recipe&?doc')`. `&?doc` is how to ask for a
_second_ component; `.recipe.doc` addresses a _property_ of `recipe` named
`doc`, which `recipe` does not have. The same component selection applies to
`subscribe()`.

**Using localStorage.** State a page keeps in the browser is invisible to the
person's other devices, to anyone else looking at the same page, and to the
person's agent, and it is lost when they clear their browser data. It is not a
lightweight version of the store; it is storage nobody else can read. Save a row
instead. (In an installed app its space's owner sandboxed, `localStorage` is the
platform's: each signed-in person's keys are kept in the app's store rather than
the browser: <https://yaks.app/docs/sharing.md>.)

**Keeping local data in a cookie.** When something should stay in one browser
only, keep it in `localStorage` or IndexedDB, not a cookie. Sign-in is the
platform's, so an app needs no cookie of its own for it. A cookie is sent with
every request to the space's hostname, and it is the one kind of browser data
that outlives a change of hands: if the space is renamed and another space takes
its old name, a browser that visits the new space there has its local storage,
IndexedDB and caches cleared once, but its cookies are kept.

**Writing the app's own name into the app.** `/chores/api/client.js`,
`/chores/style.css`, `fetch('/chores/api/query?…')`: each one breaks when
somebody installs a copy at another address. Write `./api/client.js` and
`./style.css`. The only address that should name another app is a sibling store
you intend to read: `store('/lending/api/')`. A sandboxed copy reads a sibling
only as a stranger would.

**Saving a second row for the same file.** Because blobs are content-addressed,
the same bytes are one blob and one `attachment` row, but a row of your _own_
pointing at them is still a second row, and a photo wall shows the photo twice.
Query for an existing row first:

    let [seen] = await readOnce(`.photo.blob=${file.eid}`)
    if (!seen) await apply({ photo: { caption, blob: file.eid } })

**Checking access only after a refusal.** By then the guest has typed their
input and lost it. Call `me()` on every page load.

---

The whole guide is at <https://yaks.app/docs.md>; the filter syntax has its own
page, Query Syntax, at <https://yaks.app/docs/querying.md>.
