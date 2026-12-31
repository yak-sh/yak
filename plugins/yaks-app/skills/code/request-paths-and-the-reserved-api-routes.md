## Request paths and the reserved `/api/` routes

Route on the path relative to the app's **mount**, the URL path prefix under
which the app is served. `x-yak-mount` gives that prefix when the platform sets
it. For an ordinary request under the app's slug, the header can be absent:
`/recipes/mine` reaches the worker as `/recipes/mine`, and the mount is
`/recipes/`. On a custom domain or when the app is the space's front page, the
mount can be `/` and the worker sees `/mine`.

An `app_preview` draft link has its own mount, such as `/recipes/~<code>/`.
There, `x-yak-app` is still `recipes`. Stripping only `/recipes/` leaves the
preview prefix in the route, so the worker can return a 404 and fall through to
the app's files instead of rendering the page.

Use `x-yak-mount` when it matches the start of `url.pathname`. Otherwise, fall
back to the app's slug prefix if it matches, or `/`. Match the resulting path
against your routes. This also works for installed copies with a different slug.

    export default {
      fetch(req) {
        let url = new URL(req.url)
        let mount = req.headers.get('x-yak-mount')
        let slug = req.headers.get('x-yak-app')
        let prefix = slug ? `/${slug}/` : '/'
        let base = mount && url.pathname.startsWith(mount)
          ? mount
          : url.pathname.startsWith(prefix) ? prefix : '/'
        let path = '/' + url.pathname.slice(base.length)
        if (path == '/' || path == '/mine') return new Response('My recipes')
        return new Response('Not found', { status: 404 })
      },
    }

For links or redirects within the app, include `base` in the URL path. For
example, `new URL(base + 'mine', req.url)` stays under the preview mount when
called from a preview.

- `/_yaks/signin` is reserved too, on an app's own address
  (`<space>.yaks.app/<app>` or its own domain). It is the app's sign-in page,
  and the platform answers it ahead of the app's files and its worker, so a
  route of yours there is never reached. A signed-out visitor there is sent to
  it and handed back to the address they asked for. On yaks.app itself, sign-in
  stays at `/login`.
- `/api/*` is reserved for the platform. Its paths are the platform's endpoints,
  and the platform answers a request for one without calling the worker. The
  worker's routes go outside `/api/`. The endpoints an app's code calls, with
  the page that covers each (a few more serve the platform's own controls, such
  as edit mode and the trash):
  - `client.js`, `storage.js`: the store client a page imports
    ([Frontend Data](../store/SKILL.md)), and the `localStorage` replacement
    injected into a sandboxed page.
  - `apply`, `query`, `ws`: write bundles, read rows, and subscribe to a query
    ([Frontend Data](../store/SKILL.md)). `graph`, `vocab` and `vocab.json` give
    a page its local graph and the components it uses.
  - `me`: who is looking, their role, and where to sign in
    ([Frontend Data](../store/SKILL.md)).
  - `commands`, `command`: list the app's declared commands and call one
    ([App Commands](../tools/SKILL.md)).
  - `blob`, `blob/<id>`, `files/<path>`: keep and read an uploaded file, and a
    member's write of one of the app's own files
    ([Files and Uploads](../files/SKILL.md),
    [Access, Publishing and Installing](../sharing/SKILL.md)). `public`,
    `public/<path>`: publish a file at an address of the app
    ([Files and Uploads](../files/SKILL.md)).
  - `documents/search`, `documents/ask`: find passages in the app's uploaded
    documents, and answer a question from them
    ([Files and Uploads](../files/SKILL.md)).
  - `pdf?page=<n>`: a writer posts a PDF and gets `{pages, text}` for that page,
    from 1; `&render=1` adds the page drawn as a base64 PNG in `image`. A worker
    calls it through `env.APP`.
  - `form/<name>`: a form's public page and the answers posted to it
    ([Forms and Sign-ups](../forms/SKILL.md)).
  - `notices/subscribe`: a visitor asking for an app's email notices
    ([Email](../mail/SKILL.md)).
  - `who`, `join`, `allow`: who the app's people are, a signed-in person asking
    to join, and opening a connection to the person's agent
    ([Frontend Data](../store/SKILL.md),
    [Access, Publishing and Installing](../sharing/SKILL.md),
    [App Commands](../tools/SKILL.md)).
  - `copy`: the app's words in a language
    ([Copy and On-Page Editing](../copy/SKILL.md)).
  - `line`: the number the app texts from, and the texting campaign registered
    for it, or `null` for either it lacks. Anyone who reads the app may ask.
    `line?sent` lists the texts its phone account sent in the last 24 hours, for
    owners and editors ([Texts](../texts/SKILL.md)).
  - `drafts`: where the client's `drafts` keeps what a person is typing.
  - `service`, `service/connect`: another app's service operations, called as
    the signed-in person (App services, below).
  - `env`, `fetch`, `connections/<integration>`: a page's sentinels, the
    outgoing call that replaces a sentinel with its key, and the page where a
    person connects their own account (API keys and connections, below).
  - `ai/run`: one call to a model, answered in the response
    ([AI Models](../models/SKILL.md)). `ai/recover` takes `{call}` and asks the
    store to recover that model call. `choose` takes `{output}` and picks a
    retained build output, as `store_builder_choose` does.
  - `speech/speak`, `speech/hear`, `speech/listen`: text spoken as an MP3, a
    recording's words, and a microphone heard live over a WebSocket, a turn and
    its speaker at a time ([AI Models](../models/SKILL.md)).
  - `rtc/*`: voice calls between the people in the app
    ([Voice Calls](../voice/SKILL.md)).
  - `operator/send`: words from a page to the space's Operator, in its signed-in
    reader's own conversation with it, read as the app's words and never acted
    on with the reader's permissions ([Frontend Data](../store/SKILL.md)
    `operatorSend`).
  - `operator/record`, `operator/record/retry`: a writer's private conversation
    with the Operator about one row of the app, which the client's
    `operatorRecord(item, say, context)` starts and `operatorRecords(items)`
    reads back (up to 100 rows), and `retryOperatorRecord(request)` retries.
  - `operator/tell`: the app's own worker telling its space's Operator
    something, once a key ([Scheduling](../wakes/SKILL.md)).
  - `stats`: page-view counts, for the app's members
    ([Visitor Analytics](../stats/SKILL.md)).
  - `pay/checkout`: a cart posted to take a payment
    ([Payments](../selling/SKILL.md)).
  - `storage`: a signed-in person's saved `localStorage` keys for a sandboxed
    app.
  - `release`: whether a given release (`?version=`) is live.
  - `feedback`: the corner pill sends a signed-in visitor's comment and any
    attachments they choose to share, then reads and replies in the same thread
    ([Feedback from a page](../errors/feedback-from-a-page.md#feedback-from-a-page)).
  - `report`: where a page reports an error
    ([Errors and Rollback](../errors/SKILL.md)).

These files are never served to the web, whether or not the app has a worker:
`worker.js`, `vocab.json`, `wrangler.jsonc` and `wrangler.json`. They are the
app's private source and configuration. `GET /<app>/worker.js` serves the
platform's 404 page (the check uses the decoded path, so `/%77orker.js` is the
same file and gets the same 404), and a member reads these files back through
`app_files` read. Nothing you write in `worker.js` is visible to a visitor.
