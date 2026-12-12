// Shared history for PrintBound and CrayonBloom's own sample books.
// Customer books use their app's private spark command.
import { remote } from '@yaks/embedding'
import { type Bundle, graph } from '@yaks/graph'
import { type Spark, spark, sparkInput } from '@yaks/print/spark'
import { printDoc } from '@yaks/print/vocab'
import { whole } from '@yaks/query'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import pages from '../apps/crayonbloom/pages/samples.json' with { type: 'json' }

let examples = [
  'A child follows a firefly through a silver gate, waters moonflowers and dances in a glowing moon garden.',
  'A dog and robin track a golden bell’s missing sound through the garden and return it to a wind chime.',
  'A cat follows moonlit leaves into a greenhouse, grows a glowing plant from a tiny seed and curls up under it.',
  'A shy child uses a lost mitten as a puppet to meet friends at a snow castle.',
  'A child and a talking mitten retrace sledding steps to find its mate at a snow angel’s wing.',
  'A child follows waves through town to find a lost mitten on a snowman.',
  'A child finds a mitten rolled into a snowgirl in time to wave at a passing train.',
  ...pages.map((page) => page.prompt),
]

let vocab = loadVocab({
  $defs: { story_premise: printDoc.$defs!.story_premise },
})
let model = remote({
  api: 'ollama',
  model: 'qwen3-embedding:0.6b',
  base: 'https://ollama.yak.sh',
})

let history = (path: string) => {
  let sql = open(path)
  let g = graph({ storage: storage(sql, vocab), vocab })
  g.install()
  let db = {
    query: async <T>(line: string) => await g.read(whole(line)) as T[],
    apply: async (rows: unknown[]) => ({
      bundles: await g.apply(rows as Bundle[]),
    }),
  }
  let plots = async () =>
    (await db.query<{ story_premise: { text: string } }>(
      '.story_premise&.fields=story_premise.text',
    )).map((row) => row.story_premise.text)
  return { db, plots, close: sql.close }
}

export let localSpark = async (
  path = Deno.env.get('HOME') + '/.yak/samples/books.db',
): Promise<Spark> => {
  let embed = (texts: string[]) =>
    Promise.all(texts.map(async (text) => Array.from(await model.embed(text))))
  let { db, plots, close } = history(path)
  try {
    let known = new Set(await plots())
    let remember = spark(db, embed, fetch)
    await Promise.all(
      examples.filter((text) => !known.has(text)).map(
        (chosen) => remember({ chosen }),
      ),
    )
  } finally {
    close()
  }
  return async (args) => {
    let { db, plots, close } = history(path)
    try {
      return await spark(db, embed, fetch, plots)(args)
    } finally {
      close()
    }
  }
}

if (import.meta.main) {
  let args = JSON.parse(Deno.args[0] ?? '{}')
  if (!sparkInput(args)) {
    throw Error('Give a batch of plots or one chosen sample.')
  }
  let draw = await localSpark()
  console.log(JSON.stringify(await draw(args)))
}
