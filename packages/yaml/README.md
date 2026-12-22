# @yaks/yaml

Parses YAML and JSON declarations and extracts Markdown frontmatter as graph
bundles. It takes strings: the caller reads the files and decides how to
validate or apply the data. It has no platform API dependency.

**Frontmatter** is a YAML block at the start of a Markdown text, between two
`---` lines. It is read as a partial [bundle](../graph/README.md#data-model),
and the **body** is the text after it.

```ts
import { front, read } from '@yaks/yaml'
import { equal } from '@yaks/testing'

equal(read('port: 8080', 'config.yml'), { port: 8080 })

let page = front('---\ndoc:\n  title: Hello\n---\nBody', 'page.md')
equal(page, { meta: { doc: { title: 'Hello' } }, body: 'Body' })
```

## Reading YAML and JSON

`read(text, file?)` returns the value of a YAML or JSON text. The `file` label
appears in the error; it does not cause a filesystem read.

`parse(text)` uses the YAML parser only and throws its `YamlSyntaxError`, which
carries the position of the mistake. A tag it can't resolve is an error too.
`stringify(value)` writes a value as YAML.

```ts
import { parse, read, stringify, YamlSyntaxError } from '@yaks/yaml'
import { equal, ok, throws } from '@yaks/testing'

equal(read('[{"doc": {"title": "Hi"}}]'), [{ doc: { title: 'Hi' } }])
equal(stringify({ port: 8080 }), 'port: 8080\n')
await throws(() => read('a: [', 'config.yml'), 'config.yml is not YAML')
let error = await throws(() => parse('a: !unknown b'), 'Unresolved tag')
ok(error instanceof YamlSyntaxError)
```

## Frontmatter

`front(text, file?)` returns `{ meta, body }`, the `Front` type. A block counts
only at the very start of the text. Without a complete block, `meta` is `{}` and
`body` is the whole text. An empty block is `{}`, an array or a scalar is an
error, and the body keeps its blank lines.

```ts
import { front } from '@yaks/yaml'
import { equal, throws } from '@yaks/testing'

equal(front('no block'), { meta: {}, body: 'no block' })
await throws(() => front('---\n- a\n---\n', 'page.md'), 'not a bundle')
```

`meta` is checked to be an object, not that its components or properties match a
[vocabulary](../vocab). References are not resolved, and nothing is written to a
graph.

## Placeholders

A **placeholder** is `{{name}}` in a string. `fill(text, values)` replaces each
with `values.name`. A name may contain letters, digits, underscores and hyphens.
A placeholder with no value stays as written. Values are inserted as they are,
without escaping, so `fill` is not an HTML or SQL escaping function.

```ts
import { fill } from '@yaks/yaml'
import { equal } from '@yaks/testing'

equal(
  fill('Hello, {{name}}. {{unknown}}', { name: 'Ada' }),
  'Hello, Ada. {{unknown}}',
)
```
