import { accountHome, type Model } from '@yaks/model'
import { subscription } from '@yaks/openai/provider'

let direction = [
  'Write a picture book a child will ask to hear again. Tell one story, each page giving us a reason to turn to the next, with words that feel good to read aloud.',
  'Return only the title and the words of the book, divided into numbered pages. Aim for 32 pages unless asked otherwise.',
].join('\n\n')

export let story = async (write: Model, idea: string) => {
  if (!idea.trim()) throw Error('Give the writer a book idea.')
  let { items, cut } = await write({
    model: 'gpt-6.3-astra',
    items: [
      { kind: 'instruction', text: direction },
      { kind: 'user', text: idea },
    ],
    tools: [],
  })
  let text = items.filter((i) => i.kind == 'assistant').map((i) => i.text).join(
    '\n\n',
  )
  if (cut || !text.trim()) throw Error('The writer returned no complete story.')
  return text
}

if (import.meta.main) {
  let account = accountHome('codex', Deno.env.get)
  let write = subscription({
    accountFile: (dir, file) => Deno.readTextFile(`${dir}/${file}`),
    fetch,
    env: Deno.env.get,
  }, { web: false })
  console.log(
    await story((req) => write({ ...req, account }), Deno.args.join(' ')),
  )
}
