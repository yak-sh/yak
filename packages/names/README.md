# @yaks/names

Resolve a typed name, such as `le guin`, to the entity it means, using the
[vocabulary](../vocab/README.md#vocabulary) to say which entities have names.

A **name** is the string a person types to mean one entity. A **name property**
is the property that holds it, `doc.title` unless a
[component](../graph/README.md#data-model) says otherwise. A **candidate** is an
entity offered for a typed name: any object with its components under `comps`.
The **threshold** is the lowest score, from 0 to 1, at which a candidate's name
counts as the typed one.

## Install

```sh
deno add jsr:@yaks/names
# or: npx jsr add @yaks/names
```

## The `by_name` keyword

This package owns one keyword. A component that declares `"by_name": true` makes
its entities addressable by name, read from the default name property
(`doc.title`); a string names a different one, with its component. Only those
components have names: a review's title stays text, however well it matches.

```json
{
  "$vocabulary": {
    "https://yak.sh/vocab/core": true,
    "https://yak.sh/vocab/names": true
  },
  "$defs": {
    "author": {
      "type": "object",
      "component": true,
      "kind": true,
      "by_name": true
    },
    "shelf": {
      "type": "object",
      "component": true,
      "kind": true,
      "by_name": "shelf.label",
      "properties": { "label": { "type": "string" } }
    }
  }
}
```

Load that document, here `catalog`, with the `doc` schema for its `title` field,
and register the keyword vocabulary:

```ts
import { loadVocab } from '@yaks/vocab'
import { named, nameKeywords, nameOf, resolve } from '@yaks/names'
import { docDoc } from '@yaks/doc'
import { equal } from '@yaks/testing'

let catalog = {
  $defs: {
    author: { component: true, kind: true, by_name: true },
    review: { component: true, kind: true },
  },
}
let v = loadVocab([docDoc, catalog], [nameKeywords])
let shelf = [
  { comps: { author: {}, doc: { title: 'Ursula Le Guin' } } },
  { comps: { review: {}, doc: { title: 'Ursula at her best' } } },
]

equal(Object.keys(named(v)), ['author'])
equal([named(v).author.comp, named(v).author.prop], ['doc', 'title'])
equal(nameOf(v)(shelf[0]), 'Ursula Le Guin')
equal(nameOf(v)(shelf[1]), undefined) // a review's title is not a name
equal(resolve(v)('le guin', shelf), shelf[0])
```

`resolve` returns the candidate object you passed in.

## Matching

Names are normalized to lowercase ASCII letters and digits, ignoring spaces and
punctuation. The highest score at or above the threshold wins; tied scores
return the first candidate. `CLOSE` defaults to `0.6`. Matching compares the
full name and a discounted first-word abbreviation. Pass `{ close: 1 }` to
require equality after normalization, not byte-for-byte equality.

`score`, `closeness` and `nearest` are the matching on its own, over any list,
for a did-you-mean suggestion for example. A substring counts only where it
covers at least half of the longer name, and a prefix scores higher than one
found further in, because a prefix is how a name usually gets shortened.

```ts
import { CLOSE, closeness, nearest, score } from '@yaks/names'
import { equal, ok } from '@yaks/testing'

equal(score('le-guin', 'Le Guin'), 1)
ok(score('earth', 'Earthsea') > score('thsea', 'Earthsea'))
ok(closeness('ursula', 'Ursula Le Guin') >= CLOSE) // the first word
equal(nearest('harnes', ['harness', 'hearth'], (s) => s), 'harness')
equal(nearest('harnes', ['harness'], (s) => s, 1), undefined)
```

## Exports

| export                                   | is                                                      |
| ---------------------------------------- | ------------------------------------------------------- |
| `nameKeywords`, `NAMES_URI`              | the `by_name` keyword vocabulary, ready to register     |
| `named(v)`                               | every component addressable by name → its name property |
| `nameOf(v)`                              | an entity → its name, or nothing when it has none       |
| `resolve(v)`                             | a typed name + candidates → the entity it refers to     |
| `score`, `closeness`, `nearest`, `CLOSE` | the matching, on its own                                |

## Limits

The caller supplies the candidates: the package reads no storage and does not
keep names unique. The other way a person names an entity, its human id (`B-7`),
is [@yaks/id](../id)'s. [@yaks/vocab](../vocab) carries the `by_name` keyword
without interpreting it.

## Compatibility

Pure TypeScript. Its only dependency is
[@yaks/vocab](https://jsr.io/@yaks/vocab) (types plus a loaded schema). Runs on
**Deno**, **Node**, and in the **browser**.
