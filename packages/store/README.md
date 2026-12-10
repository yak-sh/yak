# @yaks/store

What a yaks app's Worker uses to reach yaks.app. yaks.app gives an app's Worker
a binding to its **Store**, the app's graph (`env.APP`), and calls the Worker
with the caller it vouched for in its request headers.

A **store** is the Store behind a binding (`store(binding)`): `query` reads the
rows a query line matches, `apply` writes bundles, and `guarded` writes bundles
that carry `$was`, answering false when another write moved a guarded property
first, so of two continuations racing on one row, one wins.
`was(row,
components)` makes that `$was` from the row as read.

A **refusal** is a no to say to the caller, at an HTTP status (`Refusal`). The
Store's refusals of a write or a query arrive as one. Any other failure throws
an error named for what failed (`Store read failed (503)`), so failures group by
it, with the status, request id and body in its cause. `json(answer)` reads the
answer of any of the platform's doors the same way.

## Use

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

## The caller

`who(request)` is the caller yaks.app vouched for: the signed-in `person`, the
browser (`via`) a visitor uses, and, for a person, the `browsers` they signed in
from. `allowed(access, caller)` says whether they may read a row kept for
`{owner, via}`: its person, or the visitor whose browser started it, still
theirs after they sign in (@yaks/member `owns`). `principal(caller)` is who a
new private row is kept for.

## The mount

yaks.app serves an app under a path: its slug, or the mount it says in
`x-yak-mount`. `relative(request)` is the request with its path below the mount,
keeping its body, and the public address it came to in `x-yak-address`.
`root(request)` is the app's public root, for links and payment returns.
