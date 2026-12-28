// Images and documents in the Operator's chat app: put into the box by
// picking, pasting or dropping, each a preview to take back; sent through
// the page to an Operator on Claude, which is shown a picture and a PDF as
// they are; and drawn in the person's message.

import { line } from '@yaks/query'
import { clock, test } from '@yaks/testing'
import { system } from '@yaks/fp'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import {
  type Item,
  type Model,
  ModelError,
  type Request as Ask,
} from '@yaks/model'
import { conversation } from '@yaks/anthropic'
import { READS } from '@yaks/anthropic/reads'
import { addressOf } from '@yaks/blob'
import { inputOf } from '@yaks/session/intake'
import { directoryOf } from './directory.ts'
import { embeds, platform } from './testing.ts'
import { hostedOperatorService } from './testing.ts'
import { calls } from '../../packages/operator/testing-kernel.ts'
import { chatPage, operatorAnswer } from './operator-page.ts'
import { onPage } from '@yaks/operator/operator-view'
import { browserDrafts } from '@yaks/draft/browser'
import { mountAsk } from '@yaks/operator/operator-box-browser'

let operatorService = await hostedOperatorService()

let p = platform('operator-files')
let person = crypto.randomUUID(), eid = crypto.randomUUID()
await directoryOf(p.env.STORE).apply({
  entities: [
    { entity: { eid: person }, person: {} },
    {
      entity: { eid },
      space: { slug: 'clerk', store: 'clerk' },
      doc: { title: 'Township' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      member: { person, space: eid, role: 'owner' },
    },
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
let space = (await directoryOf(p.env.STORE).at(eid))!
let who = { person, role: 'owner' as const, space: eid }

// Claude, faked where the Operator asks it.
let asks: Ask[] = []
let price = { input: 1, output: 0 }
let service = operatorService(p.env, who, {
  name: 'claude-sonnet-5-5',
  price,
  model: Object.assign((req: Ask) => {
    asks.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'The flyer says Thursday.' } as Item],
      usage: { input_tokens: 10, output_tokens: 0 },
    })
  }, {
    info: (name: string) => Promise.resolve({ name, price, context: 200_000 }),
    reads: READS,
  }),
})
p.env.BUILDER = service.binding

let png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)
let pdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF')
let [pngId, pdfId] = await Promise.all([png, pdf].map(addressOf))
let request = crypto.randomUUID()
let form = new FormData()
form.set('request', request)
form.set('say', 'When is the meeting?')
form.append('file', new Blob([png], { type: 'image/png' }), 'flyer.png')
// A browser can name a PDF's type as nothing at all.
form.append('file', new Blob([pdf]), 'agenda.pdf')
let at = 'https://yaks.app/manage/clerk/operator'
let sent = (await operatorAnswer(
  new Request(at, { method: 'POST', body: form }),
  p.env,
  space,
  who,
))!
await service.drain()
let [ask] = asks
let media = ask.items.filter((i) => 'bytes' in i) as Extract<
  Item,
  { bytes: Uint8Array }
>[]

test('a picture and a PDF sent from the page reach Claude as they are', () => {
  assertEquals(sent.status, 303)
  assertEquals(
    media.map((i) => [i.kind, i.mediaType, i.label]),
    [
      [
        'image',
        'image/png',
        `From the attached document:\nAttached: flyer.png (attachment ${pngId})`,
      ],
      [
        'document',
        'application/pdf',
        `From the attached document:\nAttached: agenda.pdf (attachment ${pdfId})`,
      ],
    ],
  )
  assertEquals(media.map((i) => i.bytes.length), [png.length, pdf.length])
  // Neither is read through extraction first: its words are the person's.
  assertEquals(JSON.stringify(ask.items).includes('Attached documents'), false)
  // The words say the page they were written on: the chat, where a box
  // drawn before it named its page sent them.
  assertEquals(
    JSON.stringify(ask.items).includes(
      onPage('https://yaks.app/clerk/operator') + 'When is the meeting?',
    ),
    true,
  )
  let source = (type: string) =>
    conversation(ask).flatMap((m) => m.content).flatMap((b) =>
      b.type == type && 'source' in b ? [b.source] : []
    )[0]
  assertEquals(source('image'), {
    type: 'base64',
    media_type: 'image/png',
    data: btoa(String.fromCharCode(...png)),
  })
  assertEquals(source('document')?.media_type, 'application/pdf')
})

test('the entry keeps only the words, with no separate source for the model to read', async () => {
  let [entry] = await service.store.g.get([inputOf(request)])
  let text = 'When is the meeting?'
  assertEquals(entry.content, { body: text })
  assertEquals(entry.intake, { item: request, source: '' })
  // The words name their speaker before the page they were written on.
  let framing = 'From someone (verified: signed in; owner of clerk). ' +
    onPage('https://yaks.app/clerk/operator')
  assertEquals(entry.channel, { name: 'chat', framing })
  let prose = ask.items.find((item) =>
    item.kind == 'user' &&
    item.text.includes(text)
  )
  assertStringIncludes(
    prose?.kind == 'user' ? prose.text : '',
    framing + text,
  )
  assertEquals(prose?.kind == 'user' && prose.text.endsWith(text), true)
})

let transcript = await (await chatPage(p.env, space, who, request)).text()
test('the files show in the message they were sent with, a picture as itself', () => {
  let { document } = parseHTML(transcript)
  let message = document.querySelector(
    '.Transcript_Lines > div:has(.Transcript_Bubble)',
  )!
  assertEquals(
    message.querySelector('.Transcript_Bubble')?.textContent,
    'When is the meeting?',
  )
  let picture = message.querySelector('.Attachments_Picture img')!
  assertEquals(picture.getAttribute('alt'), 'flyer.png')
  assertEquals(
    picture.getAttribute('src'),
    `?attachment=${request}&file=0`,
  )
  assertEquals(
    [...message.querySelectorAll('.Attachments_File')].map((a) =>
      a.textContent
    ),
    ['PDFagenda.pdf'],
  )
  // Not listed a second time under the conversation.
  assertEquals(document.querySelector('.Transcript > .Attachments'), null)
})

let opened = (await operatorAnswer(
  new Request(`${at}/${request}?attachment=${request}&file=0`),
  p.env,
  space,
  who,
))!
let saved = (await operatorAnswer(
  new Request(`${at}?attachment=${request}&file=1`),
  p.env,
  space,
  who,
))!
test('a sent picture opens in place, and a document is saved', async () => {
  assertEquals(opened.headers.get('content-type'), 'image/png')
  assertStringIncludes(opened.headers.get('content-disposition')!, 'inline')
  assertEquals(new Uint8Array(await opened.arrayBuffer()), png)
  assertEquals(
    saved.headers.get('content-type'),
    'application/octet-stream',
  )
  assertStringIncludes(saved.headers.get('content-disposition')!, 'attachment')
  await saved.body?.cancel()
})

// The box on a new conversation, mounted over what the server drew as the
// page's script mounts it (with what the page tells it, `given`), with no
// other script on the page: what it holds is its own.
let fresh = await (await chatPage(p.env, space, who, 'new')).text()
let chatScript = parseHTML(fresh).document
  .querySelector('script[data-operator-chat]')!.textContent!
let given = JSON.parse(/^let given = (.+)$/m.exec(chatScript)![1])
// What a browser's DataTransfer holds of it: files in, a list out.
class Held {
  list: File[] = []
  items = { add: (f: File) => this.list.push(f) }
  get files() {
    return this.list
  }
}
let box = ({ document, window }: ReturnType<typeof parseHTML>) => {
  let input = document.querySelector('#ask .Drop_File') as HTMLInputElement
  let files: File[] = []
  Object.defineProperties(input, {
    files: { get: () => files, set: (v) => files = v },
    multiple: { get: () => input.hasAttribute('multiple') },
  })
  let asked = mountAsk({
    root: document.querySelector('[data-ask]')!,
    ...given,
    drafts: browserDrafts(null, 'files', { stash: false }),
  })

  let field = document.querySelector('#ask textarea')!
  let event = (type: string, extra: Record<string, unknown>) => {
    let e = new window.Event(type, { bubbles: true, cancelable: true })
    Object.assign(e, extra)
    return e
  }
  return {
    pick: (...list: File[]) => {
      files = list
      input.dispatchEvent(event('change', {}))
    },
    paste: (...list: File[]) =>
      field.dispatchEvent(event('paste', { clipboardData: { files: list } })),
    drop: (...list: File[]) =>
      field.dispatchEvent(
        event('drop', { dataTransfer: { types: ['Files'], files: list } }),
      ),
    sent: () => asked.hold([]),
    remove: (i: number) =>
      (document.querySelectorAll('#ask .Attachments_Remove')[i] as HTMLElement)
        .click(),
    sending: () => files.map((f) => f.name),
    shown: () =>
      [...document.querySelectorAll('#ask .Attachments-held > *')].map((a) =>
        [
          a.querySelector('img') ? 'picture' : '',
          a.querySelector('img')?.getAttribute('alt') ??
            a.querySelector('.Attachments_Kind')?.textContent,
          a.querySelector('.Attachments_Name')?.textContent,
          a.querySelector('.Attachments_Note') ? 'unread' : '',
        ].filter(Boolean).join(' ')
      ),
    said: () => document.querySelector('#ask .Drop_Said')?.textContent,
  }
}
// Preact creates nodes through the global document during synchronous renders.
let boxTest = (name: string, run: (b: ReturnType<typeof box>) => void) =>
  test(name, () => {
    let page = parseHTML(fresh)
    let globals = { document: page.document, DataTransfer: Held }
    let prior = Object.entries(globals).map(([key, value]) => ({
      key,
      value,
      descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
    }))
    try {
      for (let { key, value } of prior) {
        Object.defineProperty(globalThis, key, { value, configurable: true })
      }
      run(box(page))
    } finally {
      for (let { key, descriptor } of prior) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    }
  })
let file = (name: string, type: string, size = 3) =>
  Object.defineProperty(new File(['abc'], name, { type }), 'size', {
    value: size,
  })

boxTest(
  'files picked, pasted and dropped join the box, each drawn as a sent one is, to take back',
  (b) => {
    b.pick(file('flyer.png', 'image/png'))
    b.paste(file('image.png', 'image/png'))
    b.drop(
      file('agenda.pdf', 'application/pdf'),
      file('site.zip', 'application/zip'),
    )
    assertEquals(b.shown(), [
      'picture flyer.png',
      'picture image.png',
      'PDF agenda.pdf',
      'ZIP site.zip unread',
    ])
    assertEquals(b.sending(), [
      'flyer.png',
      'image.png',
      'agenda.pdf',
      'site.zip',
    ])
    b.remove(1)
    assertEquals(b.sending(), ['flyer.png', 'agenda.pdf', 'site.zip'])
    assertEquals(b.shown(), [
      'picture flyer.png',
      'PDF agenda.pdf',
      'ZIP site.zip unread',
    ])
    // A choice cancelled keeps what is held; sent, the box lets go of them.
    b.pick()
    assertEquals(b.sending(), ['flyer.png', 'agenda.pdf', 'site.zip'])
    b.sent()
    assertEquals([b.shown(), b.sending()], [[], []])
  },
)

test('the box posts its words and files as a form where no script runs', () => {
  let form = parseHTML(fresh).document.querySelector('#ask')!
  assertEquals(
    ['method', 'enctype', 'action'].map((a) => form.getAttribute(a)),
    ['post', 'multipart/form-data', '/manage/clerk/operator'],
  )
  assertEquals(
    [...form.querySelectorAll('[name]')].map((f) => f.getAttribute('name'))
      .sort(),
    ['file', 'page', 'request', 'say'],
  )
  assertEquals(form.querySelector('[type=submit]')?.textContent, 'Send')
})

test('a form holding only an empty file is refused by the name of the file', async () => {
  let body = new FormData()
  body.set('request', crypto.randomUUID())
  body.set('say', '')
  body.append('file', new Blob([]), 'notes.txt')
  await assertRejects(
    () =>
      operatorAnswer(
        new Request(at, { method: 'POST', body }),
        p.env,
        space,
        who,
      ),
    Error,
    'notes.txt is empty, so it was left out.',
  )
})

boxTest(
  'a large file can be attached to a message',
  (b) => {
    b.pick(
      file('scan.tiff', 'image/tiff', 16_000_001),
      file('note.txt', 'text/plain'),
    )
    assertEquals([b.sending(), b.said()], [['scan.tiff', 'note.txt'], ''])
  },
)

boxTest(
  'past the most files the box takes, the rest are left out, and it says so',
  (b) => {
    let many = Array.from(
      { length: given.asking.count + 2 },
      (_, i) => file(`page-${i}.txt`, 'text/plain'),
    )
    b.drop(...many)
    assertEquals(b.sending().length, given.asking.count)
    assertEquals(
      b.said(),
      `Up to ${given.asking.count} files go at a time, so the rest were left out.`,
    )
  },
)

// A model choice applies to file admission as well as the generated answer.
let { operating } = await import('./operator-lent.ts')
let { askOperator, chatted } = await import(
  '@yaks/operator/testing-conversations'
)
let { operatorMemory } = await import('@yaks/operator/testing')
let { keepFile } = await import('./channels-host.ts')
let { drain } = await import('@yaks/operator/operator-drain')
let store = operatorMemory()
let nativeAsks: Ask[] = []
let docxType =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
let nativeModel = Object.assign((req: Ask) => {
  nativeAsks.push(req)
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: [{ kind: 'assistant', text: 'Read the file.' } as Item],
    usage: { input_tokens: 10, output_tokens: 0 },
  })
}, {
  info: (name: string) =>
    Promise.resolve(
      ['files', 'text-only'].includes(name)
        ? { name, price, context: 200_000, output: 2048 }
        : undefined,
    ),
  reads: (name: string): Record<string, number> =>
    name == 'files'
      ? { [docxType]: 1024, 'text/plain': 1024, 'image/png': 1024 }
      : {},
})
let operator = operating(store, p.env, {
  directory: () => directoryOf(p.env.STORE),
  name: 'files',
  model: nativeModel,
  providers: { openai: nativeModel },
  price,
})
// No inference but the store's own embedding, which the binding answers.
p.env.AI = embeds({
  run: () => Promise.reject(new Error('No inference expected')),
  toMarkdown: async ({ blob }: { blob: Blob }) => ({
    data: await blob.text(),
    format: 'markdown',
  }),
})
let docxBytes = new TextEncoder().encode(
  'A document handled natively does not need conversion.',
)
let docx = await keepFile(p.env, space, 'minutes.docx', docxType, docxBytes)
let textBytes = new TextEncoder().encode(
  'Project selection follows the current model.',
)
let note = await keepFile(p.env, space, 'note.txt', 'text/plain', textBytes)
let retryClock = clock(Date.now())
let retrying = Promise.withResolvers<void>()
let retryDocx = false
let readsOfDocx = 0
let getFile = p.env.BLOBS.get.bind(p.env.BLOBS)
p.env.BLOBS.get = (key, options) => {
  if (key == docx.key && ++readsOfDocx == 1) {
    retryDocx = true
    return Promise.reject(
      Error('get: We encountered an internal error. Please try again. (10001)'),
    )
  }
  return getFile(key, options)
}
let priorClock = p.env.CLOCK
p.env.CLOCK = {
  ...priorClock ?? system,
  after: (ms, wake) => {
    if (!retryDocx) return (priorClock ?? system).after(ms, wake)
    retryDocx = false
    let cancel = retryClock.after(ms, wake)
    retrying.resolve()
    return cancel
  },
}
await askOperator(operator, who, space, { say: 'Keep these files.' }, {
  files: [docx, note],
})
let keepingFiles = drain(store)
await Promise.race([retrying.promise, keepingFiles])
await retryClock.advance(150)
await keepingFiles
p.env.BLOBS.get = getFile
p.env.CLOCK = priorClock
let fileRun = await chatted(operator, who, space, {
  provider: 'openai',
  model: 'files',
  say: 'Read the document.',
  attachments: [docx.key.split('/').at(-1)],
})
let fileAsk = nativeAsks.at(-1)!
let noteRun = await chatted(operator, who, space, {
  provider: 'openai',
  model: 'files',
  say: 'Keep this note.',
  attachments: [note.key.split('/').at(-1)],
})
let textRun = await chatted(operator, who, space, {
  task: noteRun.task,
  provider: 'openai',
  model: 'text-only',
  say: 'Read the earlier note.',
})
let textAsk = nativeAsks.at(-1)!
// The picture a panel's page takes of itself, sent beside a person's words.
let shot = await keepFile(p.env, space, 'Page snapshot.jpg', 'image/png', png)
await askOperator(operator, who, space, { say: 'Is the meeting on?' }, {
  files: [{ ...shot, captured: 'Dues' }],
})
await drain(store)
let shotAsk = nativeAsks.at(-1)!

test('a run retries a transient attachment read and sends the original DOCX to its provider', async () => {
  assertEquals(fileRun.status, 'settled', fileRun.text)
  assertEquals(readsOfDocx, 2)
  let document = fileAsk.items.find((i) => i.kind == 'document')!
  assertEquals(document, {
    kind: 'document',
    filename: 'minutes.docx',
    mediaType: docxType,
    label: `From the attached document:\nAttached: minutes.docx (attachment ${
      docx.key.split('/').at(-1)
    })`,
    bytes: docxBytes,
  })
  assertEquals(fileRun.model, 'files')
  let [input] = await store.g.read(
    line`.entry.session=${fileRun.session}&.using&.order=entry.seq&.limit=1`,
  )
  let [provider] = await store.g.get([
    String((input.using as { provider: string }).provider),
  ])
  assertEquals(provider.provider, { name: 'openai' })
})

test('a later turn whose selected model cannot read an earlier file receives its extracted text', () => {
  assertEquals(textRun.status, 'settled', textRun.text)
  assertEquals(textRun.model, 'text-only')
  assertEquals(
    textAsk.items.some((i) => i.kind == 'document' || i.kind == 'image'),
    false,
  )
  assertStringIncludes(
    JSON.stringify(textAsk.items),
    new TextDecoder().decode(textBytes),
  )
})

test("the page's own picture reaches the model as context beside the words, not something they sent", () => {
  let picture = shotAsk.items.find((i) => i.kind == 'image')
  let label = picture && 'label' in picture ? picture.label : ''
  for (
    let said of [
      `From the page they had open:\nThe page they had open as they wrote, Dues (attachment ${
        shot.key.split('/').at(-1)
      })`,
      'context, not part of their message',
      'only when their words point at the page',
    ]
  ) assertStringIncludes(label, said)
})

test('a run refuses unavailable providers, unlisted models and another persons attachment', async () => {
  await assertRejects(
    () =>
      chatted(operator, who, space, {
        provider: 'missing',
        model: 'files',
        say: 'Read it.',
      }),
    Error,
    'no available missing provider',
  )
  await assertRejects(
    () =>
      chatted(operator, who, space, {
        provider: 'openai',
        model: 'missing',
        say: 'Read it.',
      }),
    Error,
    'does not list model missing',
  )
  await assertRejects(
    () =>
      chatted(operator, { person: crypto.randomUUID() }, space, {
        provider: 'openai',
        model: 'files',
        say: 'Read it.',
        attachments: [docx.key.split('/').at(-1)],
      }),
    Error,
    'attachment is missing',
  )
})

let permission = new ModelError(
  'auth',
  '401 Missing permissions: api.model.read',
  undefined,
  {
    body: JSON.stringify({
      error: { message: 'Missing permissions: api.model.read' },
    }),
  },
)
let catalogueAsks = 0
let catalogueService = (metadata: Pick<Model, 'info' | 'list'>) =>
  operatorService(p.env, who, {
    directory: () => directoryOf(p.env.STORE),
    name: 'files',
    model: nativeModel,
    providers: {
      openai: Object.assign((request: Ask) => {
        catalogueAsks++
        return nativeModel(request)
      }, metadata),
    },
    price,
  })
let catalogueRun = (
  service: ReturnType<typeof catalogueService>,
  model = 'files',
) =>
  calls(service.binding, space, { person, role: 'owner' }, 'operator_chat', {
    provider: 'openai',
    model,
    say: 'Read it.',
  })
let unavailable = catalogueService({ info: () => Promise.reject(permission) })
let unavailableList = catalogueService({
  info: () => Promise.resolve(undefined),
  list: () => Promise.reject(permission),
})
let choices = ['text-model', 'document-model']
let missing = catalogueService({
  info: () => Promise.resolve(undefined),
  list: () => Promise.resolve(choices.map((name) => ({ name }))),
})

for (
  let [source, service] of [['metadata', unavailable], [
    'listing',
    unavailableList,
  ]] as const
) {
  test(`a provider catalogue ${source} permission failure reaches the run HTTP caller with its diagnosis`, async () => {
    let response = await catalogueRun(service)
    assertEquals(response.status, 503)
    assertEquals(await response.json(), {
      error: 'Refused',
      message:
        'openai model catalogue failed (auth): 401 Missing permissions: api.model.read',
    })
  })
}

test('an unknown run model names the providers available models without asking for inference', async () => {
  let response = await catalogueRun(missing, 'unlisted')
  assertEquals(response.status, 400)
  let body = await response.json()
  assertStringIncludes(body.message, 'openai does not list model unlisted.')
  for (let name of choices) assertStringIncludes(body.message, name)
  assertEquals(catalogueAsks, 0)
})

test('a file of words opens as its words, never run as a page', async () => {
  let words = crypto.randomUUID()
  let form = new FormData()
  form.set('request', words)
  form.set('say', 'The notes')
  form.append(
    'file',
    new Blob(['<b>Bring chairs.</b>'], { type: 'text/html' }),
    'notes.html',
  )
  await operatorAnswer(
    new Request(at, { method: 'POST', body: form }),
    p.env,
    space,
    who,
  )
  await service.drain()
  let read = (await operatorAnswer(
    new Request(`${at}?attachment=${words}&file=0`),
    p.env,
    space,
    who,
  ))!
  assertEquals(read.headers.get('content-type'), 'text/plain; charset=utf-8')
  assertStringIncludes(read.headers.get('content-disposition')!, 'inline')
  assertEquals(await read.text(), '<b>Bring chairs.</b>')
  let shown = (await operatorAnswer(
    new Request(`${at}?attachment=${words}&file=0&shown`),
    p.env,
    space,
    who,
  ))!
  assertEquals(shown.headers.get('content-type'), 'text/html; charset=utf-8')
  let page = await shown.text()
  assertStringIncludes(page, 'content="light dark"')
  assertStringIncludes(page, '<pre>&lt;b&gt;Bring chairs.&lt;/b&gt;</pre>')
})
