import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { relative } from '@yaks/store/request'
import { site } from './site.ts'
import { type Ports, sending } from './sending.ts'
import seed from './seed.json' with { type: 'json' }

// The app's files as its FILES binding hands them over.
let env = {
  FILES: {
    fetch: async (path: string) =>
      new Response(
        await Deno.readTextFile(new URL('.' + path, import.meta.url)),
      ),
  },
}
let BASE = 'https://printbound.net/'
let opened = async () => {
  let answer = await site(
    relative(
      new Request(BASE + 'send-your-book', {
        headers: { 'x-yak-app': 'printbound', 'x-yak-mount': '/' },
      }),
    ),
    env,
  )
  equal(answer?.status, 200)
  return parseHTML(await answer!.text()).document
}

// The form the app is seeded with, and its questions by what they ask.
let form = seed.find((row) => row.form)!
let asked = Object.fromEntries(
  seed.filter((row) => row.question).map((row) => [
    row.question!.label,
    row.entity.eid,
  ]),
)
let NAME = asked['Your name'], EMAIL = asked['Your email']
let PDF = asked['Your book’s PDF']
let DOOR = BASE + 'api/form/send-your-book'

/** The page, filled in, and wired to a door that answers `said`: what it was
 * sent, and the send a press of the button runs. */
let filled = async (
  said: { upload?: string; door?: Response } = {},
) => {
  let document = await opened()
  let sheet = document.querySelector('form')!
  let field = (eid: string) =>
    sheet.querySelector<HTMLInputElement>(`[name="${eid}"]`)!
  field(NAME).value = 'Neal Olson'
  field(EMAIL).value = 'neal@example.com'
  let book = new File(['%PDF-1.7'], 'book.pdf', { type: 'application/pdf' })
  Object.defineProperty(field(PDF), 'files', { value: [book] })
  let uploads: [string, string, string][] = [], posts: RequestInit[] = []
  let ports: Ports = {
    upload: (at, question, file, { progress }) => {
      uploads.push([at, question, file.name])
      progress(.5)
      return Promise.resolve(said.upload ?? { eid: 'f'.repeat(64) })
    },
    fetch: (at, init) => {
      equal(at, DOOR)
      posts.push(init!)
      return Promise.resolve(said.door ?? new Response(null, { status: 204 }))
    },
    now: () => 5000,
  }
  return { document, sheet, uploads, posts, send: sending(sheet, ports) }
}
let answers = (init: RequestInit) => JSON.parse(String(init.body)).answers

test('the page draws a control for each of the form’s questions, sent to its door', async () => {
  let sheet = (await opened()).querySelector('form')!
  equal(sheet.getAttribute('action'), DOOR)
  equal(
    [...sheet.querySelectorAll('[name]:not([name=yak-trap])')]
      .map((c) => c.getAttribute('name')),
    seed.filter((row) => row.question).map((row) => row.entity.eid),
  )
  equal(sheet.querySelector(`[name="${PDF}"]`)!.getAttribute('type'), 'file')
  ok(sheet.querySelector(`[name="${PDF}"]`)!.hasAttribute('required'))
})

test('a sent book uploads its file, then gives the door the answers and says thanks', async () => {
  let { document, uploads, posts, send } = await filled()
  await send()
  equal(uploads, [[DOOR, PDF, 'book.pdf']])
  equal(answers(posts[0]), {
    [NAME]: 'Neal Olson',
    [EMAIL]: 'neal@example.com',
    [PDF]: 'f'.repeat(64),
  })
  ok(!document.querySelector('form'))
  equal(
    document.querySelector('[role=status]')!.textContent,
    form.form!.thanks,
  )
})

test('a refused upload says why and sends no answers', async () => {
  let { sheet, posts, send } = await filled({
    upload: 'this app takes files of at most 1 GB',
  })
  await send()
  equal(posts.length, 0)
  equal(
    sheet.querySelector('[data-status]')!.textContent,
    'this app takes files of at most 1 GB',
  )
})

test('a refused send says why, and sending again keeps the file already sent', async () => {
  let { sheet, uploads, posts, send } = await filled({
    door: new Response('Answer every required question.', { status: 400 }),
  })
  await send()
  equal(
    sheet.querySelector('[data-status]')!.textContent,
    'Answer every required question.',
  )
  await send()
  equal([uploads.length, posts.length], [1, 2])
})
