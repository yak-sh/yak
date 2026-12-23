# @yaks/store

What a yaks app's Worker uses to reach yaks.app: reads, writes and guarded
writes on the app's Store through its binding, the caller yaks.app vouched for,
and the app's path below its mount.

A **Store** is an app's graph on yaks.app. yaks.app gives the app's Worker a
**binding** to it (`env.APP`) and calls the Worker with the caller it vouched
for in the request headers. A **refusal** is an error to show the caller, at an
HTTP status (`Refusal`).

## A Worker

```ts
import { store, was } from '@yaks/store'
import { allowed, principal, who } from '@yaks/store/caller'
import { relative } from '@yaks/store/request'

export default {
  async fetch(request: Request, env: { APP: { fetch: typeof fetch } }) {
    request = relative(request) // the path below the app's mount
    let caller = who(request)
    let graph = store(env.APP)
    let [draft] = await graph.query('.draft&.limit=1')
    if (!draft) {
      await graph.apply([{ draft: { text: '', ...principal(caller) } }])
    } else if (allowed(draft.draft as { owner?: string }, caller)) {
      let saved = await graph.guarded([{
        entity: draft.entity,
        draft: { text: 'hello' },
        $was: was(draft, ['draft']),
      }])
      if (!saved) return new Response('Changed meanwhile', { status: 409 })
    }
    return new Response('ok')
  },
}
```

## Reading and writing

`store(binding)` returns a client with three calls:

| Call               | What it does                                               |
| ------------------ | ---------------------------------------------------------- |
| `query(line)`      | the rows a [query](../query/README.md) line matches        |
| `apply(bundles)`   | writes [bundles](../graph/README.md#data-model)            |
| `guarded(bundles)` | writes bundles that carry `$was`; false when one was stale |

`was(row, components)` makes that `$was` from a row as read, so of two requests
racing on one row, one write applies and the other answers false.

```ts
import { store, was } from '@yaks/store'
import { equal } from '@yaks/testing'

let row = { entity: { eid: 'n1' }, note: { text: 'first' } }
let graph = store({
  fetch: (path) =>
    Promise.resolve(
      path.startsWith('/query')
        ? Response.json([row])
        : Response.json({ error: 'Stale' }, { status: 409 }),
    ),
})

equal(await graph.query('.note'), [row])
let saved = await graph.guarded([{
  entity: row.entity,
  note: { text: 'second' },
  $was: was(row, ['note']),
}])
equal(saved, false)
```

## Errors

A Store's refusal of a write or a query is thrown as a `Refusal` with the
Store's text and status. A status of 500 or above throws an `Error` named for
what failed (`Store read failed (503)`), so failures group by it, with the
status, request id and body in its `cause`. `answered(response, message?)` and
`json(response, message?)` read any other yaks.app response the same way.
`identifier(id)` returns an entity id a caller sent, or throws a `Refusal` (403)
when it is not a UUID or a SHA.

```ts
import { identifier, json, Refusal } from '@yaks/store'
import { equal, throws } from '@yaks/testing'

equal(await json(Response.json({ n: 1 })), { n: 1 })
let no = await throws(
  () => json(new Response('Choose a name', { status: 422 })),
  'Choose a name',
)
equal([no instanceof Refusal, (no as Refusal).status], [true, 422])
await throws(
  () => json(new Response('', { status: 503 }), 'Store read failed'),
  'Store read failed (503)',
)
await throws(() => identifier('drafts'), 'not available')
```

## The caller

`@yaks/store/caller` reads who is calling. `who(request)` returns the signed-in
`person`, the browser (`via`) a visitor uses, and, for a person, the `browsers`
they signed in from. `allowed({owner, via}, caller)` says whether they may read
a row kept for that owner: its person, or the visitor whose browser started it,
who keeps it after signing in ([@yaks/member](../member) `owns`).
`principal(caller)` is who a new private row is kept for, and throws a `Refusal`
(401) when the request names neither.

```ts
import { allowed, principal, who } from '@yaks/store/caller'
import { equal } from '@yaks/testing'

let visitor = who(
  new Request('https://ada.yaks.app/', { headers: { 'x-yak-via': 'b1' } }),
)
equal(principal(visitor), { via: 'b1' })
equal(allowed({ via: 'b1' }, visitor), true)
equal(allowed({ owner: 'someone' }, visitor), false)
```

## The mount

The **mount** is the path yaks.app serves an app under: its slug, or what
`x-yak-mount` says. `@yaks/store/request` reads it. `relative(request)` is the
request with its path below the mount, keeping its body, and `address(request)`
the public URL the person asked for. `root(request)` is the app's public root,
for links and payment returns. `signIn(request)` is the app's own sign-in page,
which returns to the address asked, or to the page named second.

```ts
import { address, relative, root, signIn } from '@yaks/store/request'
import { equal } from '@yaks/testing'

let request = relative(
  new Request('https://ada.yaks.app/recipes/list', {
    headers: { 'x-yak-app': 'recipes' },
  }),
)
equal(new URL(request.url).pathname, '/list')
equal(address(request).href, 'https://ada.yaks.app/recipes/list')
equal(root(request).href, 'https://ada.yaks.app/recipes/')
equal(
  signIn(request),
  'https://ada.yaks.app/recipes/_yaks/signin?return=https%3A%2F%2Fada.yaks.app%2Frecipes%2Flist',
)
```
