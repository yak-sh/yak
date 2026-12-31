## Re-clipping a page on a schedule

A clipped page can be read again on a schedule, so that a price or a listing
stays current. This uses the platform's scheduling
(<https://yaks.app/docs/wakes.md>): a command whose `worker` is the clip route,
and a `call` with a `wake` on the clipped row that runs it.

Declare the command in the app's `vocab.json`. `"worker": "/clip"` makes it call
the `/clip` route in the app's `worker.js`:

    "reclip": {
      "tool": true,
      "description": "Read a clipped page again and update its row",
      "input": { "url": { "type": "string" } },
      "required": ["url"],
      "worker": "/clip" }

The platform calls a command's route with a `POST` to that path, with the call's
arguments as a JSON body, not with the `GET` and query string the clip page
sends. So the route reads the address from whichever one it received, in place
of the two `searchParams` lines of the generic worker:

    let asked = req.method == 'POST'
      ? await req.json()
      : Object.fromEntries(url.searchParams)
    let from = asked.url ?? ''
    let told = asked.title ?? ''

A scheduled run has no browser, so there is no title to fall back on when the
site blocks the fetch, and the generic worker would replace the saved title with
the bare address. Return before writing instead, right after the `fetch`:

    // A scheduled re-clip that the site refused leaves the row as it was.
    if (!got.ok && req.method == 'POST') {
      return Response.json({ eid: await idOf('clip:' + from), thin: true })
    }

Then a page puts the schedule on the clipped row: a `call` naming the command
and the address, and a `wake` saying how often to run it:

    import { apply, query } from './api/client.js'

    // Read the page behind a clipped row again every week.
    let reclipWeekly = async (eid, from) => {
      let [reclip] = await query('.tool.name=reclip')
      await apply({
        entity: { eid },
        call: { to: reclip.entity.eid, args: { url: from } },
        wake: { every: '@weekly' },
      })
    }

`eid` is the one the route returned when the page was first clipped. Each week
the store writes a call for that week and the platform POSTs `{ "url": … }` to
`/clip`, with no page open. The route writes the same eid, the hash of the
address, so the row is updated in place and `source.at` records when it was last
read. A scheduled run gets up to 5 seconds of CPU time instead of 50 ms, with
the same limit of 50 subrequests. A response with a 4xx or 5xx status fails that
week's call, recorded as a `failed` execution.

To stop re-clipping a page, remove the `call` and the `wake` together
(`call: null, wake: null`), as Scheduling says for any standing request.
