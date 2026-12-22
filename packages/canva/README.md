# @yaks/canva

Canva for an Operator, through
[Canva's REST API](https://www.canva.dev/docs/apps/rest-apis/) (once called the
Connect API). A person signs in through @yaks/connections' built `canva`
integration, which signs in as yaks.app's own Canva client (the `canva` OAuth
client in its vault). `tools(send)` gives the tools that connection offers, each
sending its request through `send`, which adds the person's credential on the
way ([@yaks/connections](../connections/README.md) `call`), so this package
never holds a token.

```ts
import { tools } from '@yaks/canva'
import { equal } from '@yaks/testing'

let asked: string[] = []
let send = (req: Request) => {
  asked.push(`${req.method} ${new URL(req.url).pathname}`)
  return Promise.resolve(
    Response.json({ items: [{ id: 'D1', title: 'Pitch' }] }),
  )
}
let find = tools(send).find((t) => t.name == 'canva_designs')!
equal(JSON.parse(String(await find.run({ words: 'pitch' }))), {
  designs: [{ id: 'D1', title: 'Pitch' }],
})
equal(asked, ['GET /rest/v1/designs'])
```

| tool              | what it does                                                      |
| ----------------- | ----------------------------------------------------------------- |
| `canva_designs`   | finds designs by words, or the most recently changed              |
| `canva_design`    | reads one design: title, pages, links and its autofill fields     |
| `canva_create`    | makes a blank design of a preset type or a size, with an image    |
| `canva_copy`      | copies a design, whole or some of its pages                       |
| `canva_resize`    | makes a resized copy                                              |
| `canva_templates` | finds brand templates, each with its autofill fields              |
| `canva_fill`      | fills a template's or design's autofill fields, new or in place   |
| `canva_export`    | exports PDF, PNG, JPG, PPTX, GIF or MP4, answering download links |

Resizing, copying, filling and exporting are **Canva jobs**, which Canva runs on
its own time. A tool waits on one up to 40 seconds (the `patience` argument of
`tools`); one still running answers its `job`, and calling the tool again with
that `job` asks after it rather than starting another.

```ts
import { tools } from '@yaks/canva'
import { equal } from '@yaks/testing'

let send = () =>
  Promise.resolve(Response.json({ job: { id: 'J1', status: 'in_progress' } }))
let patience = { wait: () => Promise.resolve(), most: 3000 }
let exporting = tools(send, patience).find((t) => t.name == 'canva_export')!
let args = { design: 'D1', format: 'pdf' }
equal(JSON.parse(String(await exporting.run(args))), {
  status: 'in_progress',
  job: 'J1',
  next: 'Canva is still working on it; call again with this job.',
})
```

The other exports are what the tools send and read: `typeOf` (the design type a
call asks for), `dataOf` (what a fill gives each field), `fieldsOf` (the fields
a design marks for autofill), `designOf` and `PRESETS`.

```ts
import { dataOf, fieldsOf, typeOf } from '@yaks/canva'
import { equal, throws } from '@yaks/testing'

equal(typeOf({ width: 1080, height: 1350 }), {
  type: 'custom',
  width: 1080,
  height: 1350,
})
equal(dataOf({ headline: 'Sale' }), {
  headline: { type: 'text', text: 'Sale' },
})
equal(fieldsOf({ headline: { type: 'text' } }), { headline: 'text' })
await throws(() => typeOf({ width: 1080 }), 'both width and height')
```

## What Canva's API cannot do

The REST API cannot change the text, images or layout inside an existing design,
so an Operator cannot edit a slide's words or move an element. Only the fields a
design or brand template marks for autofill take new values (`canva_fill`), and
resizing always makes a copy. Canva's Design Editing API, which does edit a
design's contents, runs only inside Canva's editor as a Canva app. Anything else
is done in Canva, at the design's edit link. Brand templates need a Canva plan
that has them, and resizing a plan with premium features.

## Canva's MCP server

The legacy `mcp.canva.com` sign-in rejects the yaks.app OAuth client. Entering
that server's address on Connections opens the Canva integration, which uses the
same client with Canva's REST API.
