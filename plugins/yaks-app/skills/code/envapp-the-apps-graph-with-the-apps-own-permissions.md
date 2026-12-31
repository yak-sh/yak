## env.APP: the app's graph, with the app's own permissions

    let r = await env.APP.fetch('/query?.household.code=' + hash)

`env.APP.fetch(path, init)` calls the same endpoints at the same paths as
`env.STORE`, with one difference: it acts as the app itself, with the `editor`
role, on the app's own store. It reads and writes the store whatever the app's
`access` is, `private` included, and a write through it is signed by the app, so
`created.by` is the app's own entity and not a guest.

In an open draft preview, either worker binding can upload a whole file with
`fetch('/blob', {method: 'POST', headers, body})`, using the same permissions as
on the released app. The upload's rows stay on the draft branch until merged.

It exists for one kind of app: **one where the worker enforces the
permissions.** `access` is one setting for the whole store. When each person
signs in, a `personal` component keeps their rows to themselves with no code
(<https://yaks.app/docs/components.md>). A guest who never signs in, such as a
household answering its own invitation, holds a pass, which the store enforces
with no code ([Guest Links Without an Account](../guests/SKILL.md)). Any other
rule has to be code, and the code needs access to the store that `access` does
not already refuse. `env.APP` provides that access.

**A private app's worker still runs.** `private` sends a stranger to sign in
(`/_yaks/signin` on the app's own address), but only after your worker has
received the request, and not for the calls your worker makes through
`env.FILES`. So a guest holding an invitation card reaches your route, and your
route can return a page to them. The rest of `private` still applies: they
cannot call the store endpoints, and they cannot request a file directly. The
scripts a page loads are the exception: the compiled modules and packs its HTML
names with `?v=` load for anyone, so a page your worker returns runs without
your worker serving its scripts.

The stylesheets, pictures, fonts and data files that page loads are not an
exception. For a stranger, the platform asks your worker for each one at its own
path (`/theme.css`), and a 404 there leaves the file refused with 401
`not_a_reader`. List the files anyone may read in `assets.public`, or have the
worker return them from `env.FILES` after its own check:

```json
{ "assets": { "public": ["theme.css", "art/"] } }
```

You and the app's other members can read every file, so check a guest page
signed out.

Everything said above of `env.STORE` applies to `env.APP` too. It takes a path,
not a URL. The grant naming your store is refused by every other store. Your
code never sees the grant: the platform mints it per request and the binding
keeps it in a closure, so no header a caller sends can become one.

Two limits:

- **It is not an owner.** An editor writes the app's data and never its list of
  members. A batch (everything written in one `apply` call) that touches
  `member`, `grant` or `access` is refused through this binding as through any
  other, so a worker cannot promote anyone, itself included.
- **It is not for the whole worker.** Use `env.STORE` for everything the visitor
  is allowed to do, and `env.APP` only on the code path where your own check has
  passed. A worker that uses `env.APP` everywhere makes the app as good as
  `open`, with more code.

### Example: an RSVP site with invitation codes

The example is a wedding site. Every household has an invitation code, and may
see and change its own reply and nothing else. Set the app to `private`, so the
store answers a stranger with nothing at all, and let the worker handle the
guests' requests: it still runs, and it can still read the app's pages with
`env.FILES` to return one.

Store a **hash** of the code, never the code itself. The codes are printed on
cards sent by post, while the graph is something you will export, back up and
show on a screen, and a leaked code gives access to that household's row.

    // Seeding, once, as an owner: a household per card.
    { entity: { eid: '$h' },
      doc: { title: 'The Okonkwos' },
      household: { code: '<sha-256 of the code>', seats: 2 } }

The route accepts the code, hashes it, finds the one row that matches, and
writes only that row:

    let hashed = async (code) => {
      let bytes = new TextEncoder().encode(code.trim().toUpperCase())
      let sum = await crypto.subtle.digest('SHA-256', bytes)
      return [...new Uint8Array(sum)]
        .map((b) => b.toString(16).padStart(2, '0')).join('')
    }

    export default {
      async fetch(req, env) {
        let url = new URL(req.url)
        if (!url.pathname.endsWith('/rsvp')) {
          return new Response('not found', { status: 404 })
        }
        let sent = await req.json()
        let code = String(sent.code ?? '')
        // The check comes first. Nothing below it may run without it.
        if (!code) return new Response('no code', { status: 403 })
        let r = await env.APP.fetch(
          '/query?.household.code=' + await hashed(code) + '&?doc&limit=1',
        )
        let [found] = await r.json()
        // A wrong code and a missing household get the same response: 403,
        // with nothing saying which it was.
        if (!found) return new Response('no invitation by that code', {
          status: 403,
        })
        // The eid comes from the row the code found, never from the body.
        let w = await env.APP.fetch('/apply', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            entities: [{
              entity: { eid: found.entity.eid },
              household: { coming: Number(sent.coming ?? 0) },
            }],
          }),
        })
        if (!w.ok) return new Response(await w.text(), { status: w.status })
        return Response.json({ ok: true, title: found.doc?.title })
      },
    }

**This is the one place where your own check is the only permission check.**
Everywhere else the store checks too: if your check misses a case, the store
still refuses. Through `env.APP` the store does not check. So:

- **The check comes first**, before the first `env.APP` call on that path, with
  nothing between the two.
- **The refusal is 403**, and it reveals nothing else: not 404, not "no such
  household", and not a different message for a wrong code than for a missing
  one. Any difference lets someone work out the guest list.
- **The eid comes from the row the check found**, never from the request body.
  Writing an eid taken from the caller lets the caller choose which row to
  change, which undoes the check.
- **Nothing else on that path uses `env.APP`.** Listing every household to find
  one makes the private app's data public; query for the one row, not the whole
  table.

Rate-limit guesses if the code is short (a four-character code is ten thousand
tries), or make the code long enough that guessing it is not practical.
