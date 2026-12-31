## Shared work queue

Use `WorkQueue` from `@yaks/workflow/queue` when several people or agents work
from the same set of tasks. The component reads the app’s live graph and writes
to the same task history agents see. It includes task creation, claims,
attempts, evidence, questions and handoffs. Read
[Shared work queues](../store/shared-work-queues.md#shared-work-queues) for what
to store.

Add `"@yaks/workflow": "platform"` to the dependencies above. Point the page’s
module at this code. The host page supplies the styles, the client and its
drafts. Use a stable `place` for each queue page.

```ts ignore
import { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkQueue } from '@yaks/workflow/queue'

let { default: app, apply, drafts, me } = await import(
  new URL('api/client.js', document.baseURI).href
)
let root = createRoot(document.querySelector('#app')!)
let desk = drafts()
let identity = me()

let draw = (actor?: string) => {
  root.render(h(WorkQueue, { app, apply, drafts: desk, place: 'work', actor }))
}
draw()
let who = await identity
if (who.writes && who.person) draw(who.person)
```

If the app already has pages for its sources, pass
`sourceLink: (eid) => ({ label, href })` so a reader can open the source from
the task history. The stored evidence always points at the source’s eid.
