## Running code when an email arrives

A builder with `immediate: true` calls one of the app's commands once for each
email its query matches, and `worker.js` answers the command. No `wake` has to
look for new email. This example files each attachment under the team its
subject starts with. The command and the component go in `vocab.json`:

    { "$defs": {
        "paper": { "properties": {
          "team": { "type": "string" },
          "file": { "type": "string", "ref": "entity", "death": "detach" } } },
        "on_email": {
          "tool": true,
          "description": "File an email that arrived",
          "worker": "/on-email",
          "input": { "binding": { "type": "object" } },
          "discoverable": false } } }

`worker.js` is posted the email's id, reads the email and its attachments
through `env.APP`, and answers the rows to keep. `paper.file` holds the upload's
own eid (`attachment.blob`), so the bytes are neither copied nor sent anywhere:

    let read = async (env, q) => {
      let r = await env.APP.fetch('/query?q=' + encodeURIComponent(q))
      if (!r.ok) throw new Error(await r.text())
      return await r.json()
    }

    export default {
      async fetch(request, env) {
        let { pathname } = new URL(request.url)
        if (!pathname.endsWith('/on-email')) {
          return new Response('Not found', { status: 404 })
        }
        let { binding } = await request.json()
        let id = binding.entities[0]
        let [letter] = await read(env, `.entity.eid=${id}&.mail&?doc`)
        let links = await read(env, `.edge.from=${id}&.contains&.edge`)
        let ids = links.map(({ edge }) => edge.to)
        let files = ids.length
          ? await read(env, `.entity.eid=${ids.join(',')}&.attachment`)
          : []
        let team = (letter.doc?.title ?? '').split(':')[0].trim().toLowerCase()
        return Response.json({
          outputs: files.map(({ attachment }, i) => ({
            slot: `file-${i}`,
            inputs: [id],
            components: {
              doc: { title: attachment.name },
              paper: { team, file: attachment.blob },
            },
          })),
        })
      },
    }

After the deploy, write the builder once, as an owner or editor. Name every
address the app receives at, so email the app sends does not match:

    let [command] = await query('.tool.name=on_email')
    await apply({
      entity: { eid: '$inbox' },
      doc: { title: 'Each email that arrives' },
      builder: {
        query: '$t .mail.to=ada.hub@yaks.app,hub@ada.yaks.app',
        to: command.entity.eid,
        immediate: true,
      },
    })

Check `mail.from` and `mail.verified` before acting on an email. How a builder
records each run, and what a failed one leaves, is in
[Backend Code](../code/handling-each-text-email-or-webhook-with-the-apps-own-code.md#handling-each-text-email-or-webhook-with-the-apps-own-code).
To show each team only its own papers, give each team an app role
([Teams that read only their own rows and files](../sharing/inviting-to-one-app-or-to-the-whole-space.md#teams-that-read-only-their-own-rows-and-files)).

### Testing incoming email

An [app test](../code/app-tests.md#app-tests) can deliver a made-up email to a
draft before it is released. `mail` stores the email and its attachments on the
test file's branch, runs each `immediate` builder that matches it, has the
draft's `worker.js` answer, and stores the outputs. The live app receives
nothing, and a `deliver` row written by the test is not sent:

    test('an email is filed for its team', async ({ as, mail }) => {
      let owner = await as({ role: 'owner' })
      let { result: [command] } =
        await owner.store.query('.tool.name=on_email')
      await owner.store.apply({
        entity: { eid: '$inbox' },
        doc: { title: 'Each email that arrives' },
        builder: {
          query: '$t .mail.from=ana@example.com',
          to: command.entity.eid,
          immediate: true,
        },
      })
      let { letter, ran } = await mail({
        from: 'ana@example.com',
        subject: 'Finance: the budget',
        text: 'Attached.',
        attachments: [
          { name: 'budget.txt', type: 'text/plain', body: 'Ten dollars' },
        ],
      })
      if (ran[0].failed) throw new Error(ran[0].failed)
    })

`letter` is the email's id. `ran` has one `{builder, command, outputs, failed}`
for each builder that ran, with the ids of the rows it made. A builder whose
tool is not one of the app's worker commands, such as a model, is listed with
`failed` and not run. `to` defaults to the app's address at yaks.app, `html` and
`verified` can be set, and an attachment's `body` is text or bytes. Write the
builder in the test when the live app does not have it yet. Tests in one file
share a branch, so that builder also runs on emails later tests in the file
deliver. Put a test that needs only its own builder in a separate file.

The worker is asked as the app: `x-yak-person` is the app's own id, `x-yak-role`
is `editor`, `x-yak-command-call` is the call's id and `x-yak-command-source` is
the build's id.
