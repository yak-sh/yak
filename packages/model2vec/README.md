# @yaks/model2vec

Embeds text in-process with a
[Model2Vec](https://github.com/MinishLab/model2vec) static model. A **static
model** is a table with one vector per token; a text's vector is the mean of its
tokens' rows, at length 1. That is a tokenizer pass and a sum: about a
millisecond for a 500-token text on one core, with no native code, no thread
pool, and no network once the model is loaded. The same code runs on a server,
in a Worker and in a browser tab, and answers the same vector in each; it
matches Model2Vec's own `encode` exactly.

What a static model gives up against a transformer is context: a token means the
same thing wherever it stands, and a long text's mean says less than a short
one's.

## Use

`model2vec()` names a model on the Hugging Face hub. Its `model` is the name of
the space the vectors live in: the pinned repo, then `#` and the width when
`dim` cuts it.

```ts
import { model2vec } from '@yaks/model2vec'
import { equal } from '@yaks/testing'

let potion = model2vec({
  model: 'minishlab/potion-retrieval-32M@6fc8051',
  dim: 256,
})
equal(potion.model, 'minishlab/potion-retrieval-32M@6fc8051#256')
// `await potion.embed(text)` fetches the model the first time it is called.
```

The `fetch` and `hub` options say where the two files come from. Here a stand-in
hub serves a model of three tokens, so the download runs without the network:

```ts
import { model2vec } from '@yaks/model2vec'
import { equal } from '@yaks/testing'

let tokenizer = JSON.stringify({
  added_tokens: [],
  normalizer: null,
  pre_tokenizer: { type: 'Whitespace' },
  post_processor: null,
  decoder: null,
  model: {
    type: 'WordLevel',
    unk_token: '[UNK]',
    vocab: { '[UNK]': 0, red: 1, dragon: 2 },
  },
})

// A safetensors file: the header's length, the header, then the rows.
let rows = new Float32Array([0, 0, 1, 0, 0, 1])
let head = JSON.stringify({
  embeddings: { dtype: 'F32', shape: [3, 2], data_offsets: [0, 24] },
}).padEnd(128)
let safetensors = new Uint8Array(8 + head.length + rows.byteLength)
new DataView(safetensors.buffer).setBigUint64(0, BigInt(head.length), true)
safetensors.set(new TextEncoder().encode(head), 8)
safetensors.set(new Uint8Array(rows.buffer), 8 + head.length)

let asked: string[] = []
let small = model2vec({
  model: 'owner/tiny@abc',
  hub: `https://hub.test/${crypto.randomUUID()}`,
  fetch: async (url) => {
    let file = String(url).split('/').at(-1)!
    asked.push(file)
    return new Response(file == 'tokenizer.json' ? tokenizer : safetensors)
  },
})
equal([...await small.embed('red')], [1, 0])
equal(asked.sort(), ['model.safetensors', 'tokenizer.json'])
equal([...await small.embed('dragon')], [0, 1])
equal(asked.length, 2) // loaded once
```

The arithmetic runs without a download over a **token table** already in hand
(`Table`: the rows, their width `dim` and their `count`) and any function that
turns text into token ids:

```ts
import { embedder } from '@yaks/model2vec'
import { equal } from '@yaks/testing'

let words = ['red', 'dragon', 'whale']
let tiny = embedder(
  'tiny',
  (text) => text.split(' ').map((w) => words.indexOf(w)),
  { rows: new Float32Array([1, 0, 1, 0, 0, 1]), dim: 2, count: 3 },
)
equal([...tiny.embed('red dragon') as Float32Array], [1, 0])
equal([...tiny.embed('whale') as Float32Array], [0, 1])
```

`model2vec()` answers an
[embedder](../embedding/README.md#the-embedder-is-yours) in the shape
@yaks/embedding takes, `{ model, embed }`. Nothing is fetched until the first
embed, which waits for the model; every embed after it is synchronous. The
model's `tokenizer.json` and `model.safetensors` come from the Hugging Face hub
and are kept in the platform's `caches`, so a later process reads them from
disk. The same model named twice in one process is loaded once. A load that
fails rejects the embeds waiting on it and is tried again on the next.

| Option  | Meaning                                                                |
| ------- | ---------------------------------------------------------------------- |
| `model` | the hub repo, pinned to a revision: `owner/name@rev`                   |
| `dim`   | keep this many leading columns of the table (default: all)             |
| `max`   | read at most this many tokens of a text (default 512, Model2Vec's own) |
| `hub`   | the hub's root (default `https://huggingface.co`)                      |
| `fetch` | the fetch to call through (default: the global one)                    |

Pin the revision. An unpinned `model` fetches `main` once and keeps what it got,
so two machines can hold two different models under one name. The embedder's
`model`, the name every stored vector carries, is the pinned repo and its width:
`minishlab/potion-retrieval-32M@6fc8051#256`.

`dim` works because a Model2Vec table's columns come out of a PCA, most variance
first: its leading columns are the model at a smaller width, the way Model2Vec's
own `dimensionality` loads one. The narrower table is what is kept in memory.

## As @yaks/embedding's embedder

`@yaks/model2vec/graph` lends its host the embedder `model2vec`
([@yaks/host](../host/README.md#embedders) `embedders`). Compose the plugin
beside @yaks/embedding and name it there:

```json
[
  "@yaks/model2vec",
  {
    "use": "@yaks/embedding",
    "with": {
      "embedder": {
        "provider": "model2vec",
        "model": "minishlab/potion-retrieval-32M@6fc8051",
        "dim": 256
      }
    }
  }
]
```

```ts
import { embedders } from '@yaks/model2vec/graph'
import { equal } from '@yaks/testing'

equal(Object.keys(embedders()), ['model2vec'])
```

## Lower-level functions

- `load(model, files, { dim?, max? })` builds the embedder from the two files
  already in hand.
- `embedder(model, encode, table, { max?, chars?, unk? })` is the arithmetic
  over any tokenizer's ids and a token table.
- `table(bytes, dim?)` reads the `embeddings` tensor of a safetensors file. A
  file in a newer layout (per-token weights, a vocabulary mapping) or of another
  dtype than F32 is refused rather than read wrong.
- `space(said)` is the name a config's vectors live under.

Tokenizing is
[@huggingface/tokenizers](https://www.npmjs.com/package/@huggingface/tokenizers),
loaded with the first model.

## Exports

| export    | what it has                                        |
| --------- | -------------------------------------------------- |
| `.`       | `model2vec`, `load`, `embedder`, `table`, `space`  |
| `./graph` | `embedders`, the embedder this plugin lends a host |
