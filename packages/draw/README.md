# @yaks/draw

The `image_draw` tool (`yak image draw`): an agent draws a picture for its own
work with a paid image model, such as a sample page or a style trial. It is
small unless it is a proof, held to its session's budget, and recorded with its
cost. yaks.app's stores don't load it; they draw through
[builders](../builders/README.md).

A **drawing** is one picture the tool drew, kept as a
`drawing{prompt, model,
quality, size, file, mock}` component beside
`cost{dollars, reported}` ([@yaks/model](../model/README.md)) and written by the
[session](../session/README.md) that drew it (`created.via`). A **proof** is a
drawing at full quality and the requested size. A session's **budget** is the
most dollars its drawings may cost. A drawing is:

- **small** by default: low quality, at most 1024 pixels on its longer side,
  whatever `size` the picture is meant for, and grown to the model's minimum of
  655,360 pixels when it falls below it, keeping its shape;
- **full quality** only with `proof`, at most three a session on the default
  budget;
- **free** with `mock`: a grey placeholder at the size, from
  [@yaks/mock](../mock/README.md), to check a flow end to end;
- **within the budget**: $5 unless the call names `budget`. A session past its
  budget is refused before it pays.

```ts
import { look, spentBy, tiny, unproofed } from '@yaks/draw'
import { equal, ok } from '@yaks/testing'

equal(look('2400x3040', false), { quality: 'low', size: '816x1024' })
equal(look('2400x3040', true), { quality: 'max', size: '2400x3040' })
equal(tiny('512x512'), '816x816')

// What a session has spent, read from its drawings.
equal(
  spentBy([
    { 'cost.dollars': 1.5, 'drawing.quality': 'max' },
    { 'cost.dollars': 0.25, 'drawing.quality': 'low' },
  ]),
  { dollars: 1.75, proofs: 1 },
)
ok(unproofed(3, false)) // why a fourth proof is refused
equal(unproofed(3, true), undefined) // a named budget allows it
```

## The tool

List `@yaks/draw` in a host's plugins beside @yaks/model. Each answer says what
the drawing cost and what the session has spent. `out` is an absolute path that
doesn't exist yet, and `references` are pictures the model draws from.

```sh
yak image draw --prompt 'a lighthouse keeper at dawn' \
  --out /tmp/book/tiny/10.png --size 2400x3040
yak image draw --prompt 'a lighthouse keeper at dawn' \
  --out /tmp/book/10.png --size 2400x3040 --proof \
  --references /tmp/book/swatch.png
yak image draw --prompt 'a lighthouse' --out /tmp/10.png --mock
```

It draws with GPT Image 2.6 Sunburst on the key named `OPENAI_DRAW_KEY` in the
host's [vault](../secrets/README.md). To compare models, a call names a `model`
(another GPT Image release, or `gemini-nano-banana-3` on the key
`GOOGLE_VERTEX_SERVICE_ACCOUNT`) and a `quality`, drawn at the full size, shrunk
for Nano Banana to the most it draws, about 4.2 megapixels (2048x2048). The
query `.drawing .cost` reads every drawing's spend.

`draw(call, graph, artist)` from `./tools` is the tool, with the image model
passed in. Here a stand-in artist draws one byte for $1.50 instead of calling
the paid model:

```ts
import { draw } from '@yaks/draw/tools'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([])
let g = graph({ vocab, storage: ram(vocab) })
let dir = await Deno.makeTempDir()
try {
  let call: Bundle = {
    entity: { eid: 'c' },
    call: { args: { prompt: 'a lighthouse', out: `${dir}/10.png` } },
  }
  let [said, drawn] = await draw(call, g, async (store) => async (req) => {
    await store(new Uint8Array([1]), 'image/png')
    return { id: 'r', model: req.model, items: [], cost: 1.5 }
  })
  equal(
    String(said.content?.body).replace(dir, ''),
    'Drew /10.png (1024x1024, low): $1.50. This session has spent $1.50 of its $5.00 drawing budget.',
  )
  equal(drawn.cost, { dollars: 1.5, reported: true })
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

## Exports

| export    | what it has                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.`       | the sizes and budget rules: `look`, `tiny`, `atLeast`, `atMost`, `spentBy`, `unproofed`, `MODEL`, `KEY`, `GOOGLE_KEY`, `BUDGET`, `PROOF`, `MIN_PIXELS` |
| `./vocab` | the `drawing` component and the `image_draw` declaration                                                                                               |
| `./tools` | `runs`, which a host with a vault gives the tool, and `draw`                                                                                           |
