# @yaks/mock

A model provider that costs nothing and answers at once, for tests and for
running a whole book, a store's studio or a builder end to end without spending.
A **model**, a **provider**, a request and a reply are
[@yaks/model's](../model/README.md). Every reply reports a cost of $0.

## Text and questions

`mock({ store?, text? })` is a model. A text model says a fixed reply
(`Mock reply.`, or the `text` it is given) and answers each typed question with
its first option.

```ts
import { mock } from '@yaks/mock'
import { equal } from '@yaks/testing'

let reply = await mock({ text: 'Done.' })({
  model: 'gpt-6.3-astra',
  items: [{ kind: 'user', text: 'Is it fine?' }],
  tools: [],
  questions: {
    pick: { type: 'choice', instructions: 'Which?', criteria: { a: 1, b: 2 } },
  },
})
equal(reply.items, [{ kind: 'assistant', text: 'Done.' }])
equal(reply.answers, { pick: { type: 'choice', choice: 'a' } })
equal(reply.cost, 0)
```

## Pictures

An image model (a name with `image`, `banana`, `imagen`, `dall-e` or `flux` in
it, or a request asking for image output) draws a plain light grey PNG at the
request's `input.size`, 1024×1024 where it names none. With a `store` the
picture is kept there and returned in `artifacts`; without one it is an image
item.

```ts
import { dimensions, isImage, mock, placeholder } from '@yaks/mock'
import { equal } from '@yaks/testing'

let request = {
  model: 'gpt-image-2.6-sunburst',
  input: { size: '640x480' },
  items: [{ kind: 'user' as const, text: 'A puddle' }],
  tools: [],
}
let reply = await mock({
  store: (bytes, media_type) =>
    Promise.resolve({ address: 'a1', media_type, size: bytes.length }),
})(request)
equal(reply.artifacts?.[0].media_type, 'image/png')
equal((await mock()(request)).items[0].kind, 'image')

equal(isImage(request), true)
equal(dimensions('auto'), [1024, 1024])
equal([...(await placeholder(1, 1)).slice(1, 4)], [80, 78, 71]) // "PNG"
```

## As a plugin

`@yaks/mock/provider` is the `ProviderFacet` a host's config names
(`@yaks/mock`), serving `mock` with its pictures in the host's artifact store.
yaks.app serves `mock` to every app's store beside the paid providers, so a
builder row's `using{provider: "mock", model}` draws placeholders. A run
switched to `mock` keeps its model names.

```ts
import type { Lent } from '@yaks/model'
import { providers } from '@yaks/mock/provider'
import { equal } from '@yaks/testing'

equal(Object.keys(providers({} as Lent)), ['mock'])
```

## In tests

Tests never reach a paid provider: the test runner refuses outside hosts and
drops provider keys (@yaks/testing/offline). A test of code that calls a model
hands it `mock()`. Only judging the quality of real output uses a paid model, a
few images at a time.
