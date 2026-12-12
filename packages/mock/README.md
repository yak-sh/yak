# @yaks/mock

A model provider that costs nothing and answers at once. A text model says a
fixed reply (`Mock reply.`, or the `text` it is given) and answers each typed
question with its first option. An image model (a name with `image`, `banana`,
`imagen`, `dall-e` or `flux` in it, or a request asking for image output) draws
a plain light grey PNG at the request's `input.size`, 1024×1024 where it names
none. Every reply reports a cost of $0.

Tests never reach a paid provider: the test runner refuses outside hosts and
drops provider keys (@yaks/testing/offline). A test of code that calls a model
hands it `mock()`.

A whole book, a store's studio or a builder runs end to end for free when it is
pointed at provider `mock` and keeps its model names. yaks.app serves `mock` to
every app's store beside the paid providers, so a builder row's
`using{provider: "mock", model}` draws placeholders. Only judging the quality of
real output uses a paid model, a few images at a time.

```ts
import { mock } from '@yaks/mock'

let reply = await mock()({
  model: 'gpt-image-2.6-sunburst',
  input: { size: '640x480' },
  items: [{ kind: 'user', text: 'A puddle' }],
  tools: [],
})
reply.cost // 0
```

`./provider` is the `ProviderFacet` a host's config names (`@yaks/mock`),
serving `mock` with its pictures in the host's artifact store.
