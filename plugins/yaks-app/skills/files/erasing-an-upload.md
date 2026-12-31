## Erasing an upload

A delete can be undone; an erase cannot. Erase an upload when the app has
promised that it is gone: an album that expired, a photo someone asked to have
removed. `erase` takes the upload's eid (`file.eid`, or `f.attachment.blob` from
a listing), or a list of them:

    import { erase } from './api/client.js'

    let { erased, files, bytes } = await erase(photos.map((p) => p.photo.blob))

One call does all of this, whether the upload is still standing or already in
the trash:

- The upload's content row is deleted, with every attachment that names it, and
  every saved copy of them leaves the trash and the store's history, so nothing
  in the trash can bring them back.
- Its bytes, and every size and poster made from them, leave the app's storage.
  The answer's `bytes` is how much that freed, and the space's storage counts
  them no more from its next hourly reading.
- From then on its `./api/blob/` addresses answer `404 no_such_file`, as after a
  delete.

It answers `{erased, uploads, files, bytes}`: every entity erased, the uploads
among them, how many there were, and the bytes freed. Erasing an upload that is
already gone erases nothing more and frees 0 bytes, so a retried erase is safe.

An eid that is not an upload is erased the same way: an app's own row, such as a
guest's name on a photo, is deleted and leaves the trash and history for good.
Erase your own rows that point at an upload in the same call, so nothing
recoverable still names it:

    await erase([p.entity.eid, p.photo.blob])   // the photo row and its upload

Only an owner or editor may erase, and so may the app's own worker through
`env.APP` ([Backend Code](../code/SKILL.md)), which is how an app erases on a
schedule. A visitor on an `open` app may delete what they uploaded but not erase
it. From a worker, post the eids to `/trash/erase`:

    let r = await env.APP.fetch('/trash/erase', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eids }),
    })

What erasing does not reach: a copy a browser already saved or a person
downloaded, and `store_restore`, which for 30 days can bring back the rows
(never the bytes) if someone restores the whole store to a moment before the
erase. A restored row then names bytes that are gone, and its address answers as
a missing file.

### Saying what the app does: hidden, or erased

People take "deleted" to mean gone for good, and a delete keeps everything in
recoverable trash. So an app's own words follow what its code does, on every
button, confirmation, help text, terms page and privacy page:

- What `apply` deletes is "removed", "hidden" or "moved to the trash", never
  "deleted" or "permanently deleted".
- Only what the app erases with `erase` is "deleted" or "erased". A button that
  erases says it cannot be undone and asks for confirmation first.
- A promise of when something is erased ("photos are deleted 90 days after the
  event") stands only if the app schedules that erase, as below. Write the
  promise and the schedule in the same change.
- No promise reaches what erasing does not: copies people downloaded or saved,
  and a restore of the whole store within 30 days.

### Erasing an album when it expires

An app that promises to erase an album on a date erases it on a schedule, with
no page open: a command whose route in `worker.js` erases the album, and a
`call` with a `wake` at the expiry that runs it
([Scheduling](../wakes/SKILL.md), "Scheduling a command"). The command, in
`vocab.json`:

    "expire_album": {
      "tool": true,
      "description": "Erase an expired album's photos for good",
      "input": { "album": { "type": "string" } },
      "required": ["album"],
      "worker": "/expire"
    }

When the album is made, the page schedules its end:

    let [expire] = await query('.tool.name=expire_album')
    await apply({
      entity: { eid: '$end' },
      call: { to: expire.entity.eid, args: { album: album.entity.eid } },
      wake: { at: album.album.expires },
    })

The route reads the album's photos and erases each photo row with its upload, a
batch at a time, through `env.APP`:

    let post = (env, path, body) =>
      env.APP.fetch(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })

    export default {
      async fetch(req, env) {
        if (!new URL(req.url).pathname.endsWith('/expire')) {
          return new Response('not found', { status: 404 })
        }
        let { album } = await req.json()
        let r = await env.APP.fetch(`/query?.photo.album=${album}&?photo`)
        if (!r.ok) return r
        let photos = await r.json()
        for (let i = 0; i < photos.length; i += 200) {
          let eids = photos.slice(i, i + 200)
            .flatMap((p) => [p.entity.eid, p.photo.blob])
          let erased = await post(env, '/trash/erase', { eids })
          if (!erased.ok) return erased
        }
        return Response.json({ erased: photos.length })
      },
    }

A run that fails part way leaves a `failed` result on the call, and running it
again erases what is left: erasing what is already gone frees nothing and is not
refused. The album's own row can go in the last batch, or stay as a record that
it expired.
