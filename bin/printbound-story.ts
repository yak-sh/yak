import {
  accountHome,
  type Item,
  type Model,
  type Reply,
  type Request,
} from '@yaks/model'
import { subscription } from '@yaks/openai/provider'
import { script } from '@yaks/print/illustration'
import { brainstormGuide, type Spark, sparkInput } from '@yaks/print/spark'
import { plan } from './printbound-redraw.ts'

let direction =
  'Write a picture book a child will ask to hear again. Tell one story, each page giving us a reason to turn to the next, with words that feel good to read aloud.'
let layout = [
  script,
  'The cover is one continuous scene. Describe the action on the front and a quiet, wordless motif from that scene extending onto the back.',
  'Return only JSON in this shape. Each acting key is a cast name.',
  '{"world":"recurring places and objects","cast":{"name":"distinctive features and outfit"},"front":{"words":"title","scene":"…","acting":{"name":["pose","expression"]}},"back":"wordless decorative motif continuing the front scene with matching object designs","pages":[{"scene":"…","words":"exact passage","acting":{"name":["pose","expression"]}}]}',
].join('\n\n')

export type Calls<I = Item> = (
  input: Omit<Request, 'items'> & { items: (I | Item)[] },
) => Promise<Reply>

let ask = async <I>(
  write: Calls<I>,
  idea: string,
  photos: (Item | I)[],
  instructions: string,
) => {
  let { items, cut } = await write({
    model: 'gpt-6.3-astra',
    items: [
      { kind: 'instruction', text: instructions },
      ...photos,
      { kind: 'user', text: idea },
    ],
    tools: [],
  })
  let text = items.filter((i) => i.kind == 'assistant').map((i) => i.text).join(
    '\n\n',
  )
  if (cut || !text.trim()) {
    throw Error('The writer returned no complete story.')
  }
  return text
}

let invent = `${brainstormGuide}

Return only JSON {"premises":["…", "…"]}. If the author has already settled on a plot or supplied a story, preserve it and return only {"chosen":"…"}.`

export let brainstorm = async <I = Item>(
  write: Calls<I>,
  spark: Spark,
  idea: string,
  photos: (Item | I)[] = [],
) => {
  if (!idea.trim()) throw Error('Give the writer a book idea.')
  let avoid: string[] = []
  for (let attempt = 0; attempt < 3; attempt++) {
    let fresh = await spark({})
    if (!('cues' in fresh)) throw Error('Missing story cues.')
    let prompt = [
      invent,
      fresh.cues,
      ...avoid.length
        ? ['Try a different direction. These repeat earlier books:', ...avoid]
        : [],
    ].join('\n\n')
    let ideas: unknown = JSON.parse(await ask(write, idea, photos, prompt))
    if (!sparkInput(ideas) || !(ideas.chosen || ideas.premises)) {
      throw Error('The writer did not supply usable story ideas.')
    }
    let pick = await spark(ideas)
    if ('premise' in pick) return pick.premise
    if (ideas.premises) avoid.push(...ideas.premises)
  }
  throw Error(
    'The proposed plots still repeat earlier books. Try a new direction.',
  )
}

export let story = async <I = Item>(
  write: Calls<I>,
  spark: Spark,
  idea: string,
  brief = 'Aim for 32 interior pages unless asked otherwise.',
  photos: (Item | I)[] = [],
) => {
  let premise = await brainstorm(write, spark, idea, photos)
  let text = await ask(
    write,
    idea,
    photos,
    [
      direction,
      `Develop this plot in the author's language, restoring their details. Their own words and latest choices take precedence.\n${premise}`,
      layout,
      brief,
    ].join('\n\n'),
  )
  return plan.parse(JSON.parse(text))
}

export let writer = (): Model => {
  let account = accountHome('codex', Deno.env.get)
  let write = subscription({
    accountFile: (dir, file) => Deno.readTextFile(`${dir}/${file}`),
    fetch,
    env: Deno.env.get,
  }, { web: false })
  return (req) => write({ ...req, account })
}

if (import.meta.main) {
  let { localSpark } = await import('./local-spark.ts')
  let book = await story(writer(), await localSpark(), Deno.args.join(' '))
  console.log(JSON.stringify(book, null, 2))
}
