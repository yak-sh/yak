import { selected } from '@yaks/builders'
import { filled, parseTools } from '@yaks/tools/declared'
import seed from './seed.json' with { type: 'json' }
import { equal, test } from '@yaks/testing'
import { uploading } from '@yaks/blob/browser'
import { referenceProbe } from '@yaks/platform/reference-probe'
import { clearPhotos, readPhoto } from '@yaks/print/photos'
import { encode } from 'fast-png'
import { parseHTML } from 'linkedom'
import { memory } from '../printbound/storefront_fixture.ts'
import { APPROVE } from './approve.ts'
import manifest from './vocab.json' with { type: 'json' }
import { coverPhotos } from './photos.ts'
import type { Book } from './model.ts'
import { fetchApp } from './worker.ts'

let fixture = (ready = true) => {
  let { g, db, binding } = memory({
    $defs: {
      ...manifest.$defs,
      decided: {
        component: true,
        type: 'object',
        properties: { choice: { type: 'string' } },
      },
    },
  })
  let files = referenceProbe('studio', ready)
  let app = {
    fetch: (path: string, init?: RequestInit) =>
      path.startsWith('/pay/references/')
        ? files.fetch(path, init)
        : binding.fetch(path, init),
  }
  let person = crypto.randomUUID(), draft = crypto.randomUUID()
  let request = (path: string, init: RequestInit = {}, as = person) => {
    let headers = new Headers(init.headers)
    headers.set('x-yak-person', as)
    headers.set('origin', 'https://studio.test')
    if (init.body instanceof Blob) {
      headers.set('content-length', String(init.body.size))
    }
    return fetchApp(
      new Request('https://studio.test/' + path, { ...init, headers }),
      { APP: app, STORE: binding, FILES: binding },
    )
  }
  let post = (name: string, value: unknown, as = person) =>
    request(
      'studio/' + name,
      { method: 'POST', body: JSON.stringify(value) },
      as,
    )
  let upload = async (draft = crypto.randomUUID(), tone = 0) => {
    let root = 'photos/' + draft + '/'
    let { group } = await (await request(root + 'scope')).json()
    let { photoScope } = await (await request('studio/settings')).json()
    let send = uploading(async (path, init) => {
      let headers = new Headers(init.headers)
      headers.set('x-photo-scope', photoScope)
      headers.set('x-photo-consent', 'yes')
      let response = await request(root + path, { ...init, headers })
      equal(response.status, 200)
      return response.json()
    })
    let png = encode({
      data: new Uint8Array([tone, 255, 0]),
      width: 1,
      height: 1,
      channels: 3,
      depth: 8,
    })
    let { attachment } = await send(
      new Blob([new Uint8Array(png)], { type: 'image/png' }),
      { parts: true },
    )
    let references = { draft, photos: [attachment], consent: true }
    return { group, attachment, references }
  }
  return { db, g, app, request, post, draft, upload }
}

test('a photo can start a coloring book from home without typing an idea', async () => {
  for (let ready of [true, false]) {
    let { request } = fixture(ready)
    let { document } = parseHTML(await (await request('')).text())
    let form = document.querySelector('#start')!
    equal(form.getAttribute('action'), ready ? '/studio/new' : '/studio')
    equal(form.querySelector('textarea')!.hasAttribute('required'), !ready)
    equal(/photo/i.test(form.textContent!), ready)
  }
})

test('without a private image connection the studio offers no photo uploads', async () => {
  let { request, draft } = fixture(false)
  equal((await (await request('studio/settings')).json()).photos, false)
  equal((await request('photos/' + draft + '/scope')).status, 503)
})

test('a saved book claims only approved uploads and deletes the originals on approval', async () => {
  let { request, app, db, draft, post, upload } = fixture()
  let id = (await (await post('save', {
    style: crypto.randomUUID(),
    prompt: 'A cat catches a kite.',
  })).json()).entity.eid
  let { group, attachment, references } = await upload(draft)
  equal(
    (await post('photos', {
      id,
      references: { ...references, consent: false },
    })).status,
    422,
  )
  equal(
    (await post('photos', { id, references }, crypto.randomUUID())).status,
    403,
  )
  for (let _ of [1, 2]) {
    let book = await (await post('photos', { id, references })).json()
    equal(book.photos, { count: 1 })
    equal(book.book_photos, undefined)
  }
  equal((await readPhoto(app, group, attachment)).status, 200)
  let revision = crypto.randomUUID(), decision = crypto.randomUUID()
  await db.apply([{
    entity: { eid: id },
    book_print_review: { revision, document: { id: revision } },
  }, {
    entity: { eid: decision },
    print_approval: { book: id, revision },
    built: { current: true },
  }])
  equal((await post('approve', { id, decision, choice: APPROVE })).status, 200)
  equal((await readPhoto(app, group, attachment)).status, 404)
  let data = await (await request('studio/book?id=' + id)).json()
  equal(data.book.photos, { count: 0 })
  equal(data.book.approval.choice, APPROVE)
})

test('deleting a book deletes the photos it was drawn from', async () => {
  let { request, app, draft, post, upload } = fixture()
  let id = (await (await post('save', {
    style: crypto.randomUUID(),
    prompt: 'A cat catches a kite.',
  })).json()).entity.eid
  let { group, attachment, references } = await upload(draft)
  equal((await post('photos', { id, references })).status, 200)
  equal((await post('delete', { id })).status, 200)
  equal((await readPhoto(app, group, attachment)).status, 404)
  equal((await request('studio/book?id=' + id)).status, 403)
})

let chatFixture = async () => {
  let f = fixture()
  let { db, g, post, request } = f
  let style = crypto.randomUUID()
  await db.apply([
    {
      entity: { eid: style },
      doc: { title: 'Storybook' },
      coloring_style: { prompt_modifier: 'Bold' },
    },
    {
      entity: { eid: crypto.randomUUID() },
      coloring_runtime: { preview: false },
    },
  ])
  let idea = { style, prompt: 'A cat rides the bus.' }
  let id = (await (await post('save', idea)).json()).entity.eid
  let read = async () => await (await request('studio/book?id=' + id)).json()
  let speak = async (message: string, references?: unknown) =>
    await (await post('chat', { id, message, references })).json()
  let reply = async (character: string, caption = '') => {
    let [turn] = await db.query('.story_turn')
    let build = crypto.randomUUID()
    await db.apply([
      { entity: { eid: build }, build: { for: turn.entity.eid } },
      {
        entity: { eid: crypto.randomUUID() },
        built: { build, current: true },
        story_suggestion: {
          reply: 'How about this?',
          character,
          pages: caption ? [{ prompt: 'Bus stop', caption }] : [],
        },
      },
    ])
    return await read()
  }
  let turns = async () =>
    (await Promise.all(
      seed.filter((b) => b.builder?.query.includes('story_turn.prompt')).map(
        async (builder) => {
          let rows = await g.storage.tx((tx) => selected(tx, builder, g.vocab))
          return rows.map((row) => ({
            zdr: !!builder.using?.zdr,
            tools: builder.sending?.tools,
            photos: row.binding.vars.photos,
            prompt: String(row.binding.vars.prompt),
          }))
        },
      ),
    )).flat()
  return { ...f, id, read, speak, reply, turns, idea }
}

test('Astra avoids repeating a plot another family chose through their own assistant', async () => {
  let { app, upload, speak, turns } = await chatFixture()
  await speak('Write a story about this cat.', (await upload()).references)
  let [turn] = await turns()
  let commands = parseTools(manifest)
  let tool = turn.tools?.find((name) => commands[name]?.model)
  if (!tool) throw Error('No story tool available for the photo conversation')
  let APP = {
    fetch(path: string, init?: RequestInit) {
      if (path !== '/ai/run') return app.fetch(path, init)
      let { input } = JSON.parse(String(init?.body))
      let data = input.text.map((text: string) =>
        text.includes('bus') ? [1, 0] : [0, 1]
      )
      return Promise.resolve(Response.json({ data }))
    },
  }
  let call = async (
    name: string,
    args: Record<string, unknown>,
    header: string,
  ) => {
    let command = filled(commands[name], args)
    let response = await fetchApp(
      new Request('https://checks.yaks.app/crayonbloom' + command.worker, {
        method: 'POST',
        headers: {
          'x-yak-app': 'crayonbloom',
          [header]: crypto.randomUUID(),
        },
        body: JSON.stringify(command.args),
      }),
      { APP, STORE: app, FILES: app },
    )
    equal(response.status, 200)
    return await response.json()
  }
  let chosen = 'A cat rides a bus for the first time.'
  equal(await call('spark', { chosen }, 'x-yak-person'), { premise: chosen })
  equal(
    await call(tool, {
      premises: [
        'A cat boards a bus.',
        'A cat takes the bus to school.',
        'A kitten learns to ride a bus.',
        'A cat rings the bell on a bus.',
      ],
    }, 'x-yak-command-call'),
    { retry: true },
  )
})

test('a conversation keeps each private photo across visits and revises the sheet before drawing pages', async () => {
  let { app, db, id, request, post, upload, read, speak, reply, turns } =
    await chatFixture()
  let first = await upload()
  let started = await speak('Draw my cat.', first.references)
  equal(started.chat.pending, true)
  equal((await speak('Draw my cat.', first.references)).chat, started.chat)
  let path = started.chat.lines[0].photos[0].slice(1)
  equal((await request(path, {}, crypto.randomUUID())).status, 403)
  equal((await request(path)).status, 200)
  equal((await turns()).map(({ zdr, photos }) => ({ zdr, photos })), [{
    zdr: true,
    photos: [first.attachment],
  }])
  let { book } = await reply('A tabby.', 'She waits.')
  equal(book.chat.pending, false)
  equal(book.page_drawing, true)
  equal((await db.query('.coloring_page&.drawing')).length, 0)
  let [row] = await db.query('.drawing&?drawing')
  let blob = 'b'.repeat(64)
  await db.apply([{
    entity: row.entity,
    character_art: { blob, input: (row.drawing as { input: string }).input },
  }])
  equal((await read()).book.sheet, blob)
  let second = await upload(undefined, 10)
  await speak('Add this hat.', second.references)
  let [next] = await turns()
  equal(next.prompt.includes('Draw my cat.'), true)
  equal(next.prompt.includes('How about this?'), true)
  equal(next.photos, [first.attachment, second.attachment])
  let revised = await reply('A tabby in a hat.')
  equal(revised.book.sheet, undefined)
  equal(revised.book.page_drawing, true)
  equal(revised.book.chat.lines.length, 4)
  equal(revised.pages[0].coloring_page.caption, 'She waits.')
  let [sheet] = await db.query('.drawing&?drawing&?photo_drawing')
  equal(
    (sheet.drawing as { prompt: string }).prompt.includes('in a hat.'),
    true,
  )
  equal(sheet.photo_drawing, { photos: next.photos })
  await post('photos', { id, references: null })
  equal((await request(path)).status, 404)
  for (let { group, attachment } of [first, second]) {
    equal((await readPhoto(app, group, attachment)).status, 404)
  }
  equal((await read()).book.chat.lines[0].photos, [])
  equal((await post('story', { id })).status, 200)
  equal((await turns()).map(({ zdr, photos }) => ({ zdr, photos })), [{
    zdr: true,
    photos: [],
  }])
  let edited = await reply('', 'The bus is here.')
  equal(edited.pages[0].coloring_page.caption, 'The bus is here.')
})

test('a reply cannot overwrite an edit made while the author was away', async () => {
  let { post, speak, reply, id, idea, turns } = await chatFixture()
  await speak('Write a surprise ending.')
  equal((await turns()).map((t) => t.zdr), [false])
  await post('save', { id, ...idea, body: 'I changed my mind.' })
  let { book, pages } = await reply('A dragon.', 'She flies.')
  equal(book.doc.body, 'I changed my mind.')
  equal(pages, [])
  equal(book.chat.pending, false)
  equal(!!book.chat.error, true)
})

test('an expired original stops a new turn before the model runs and keeps the conversation', async () => {
  let { app, db, id, post, upload, read, speak, reply, turns } =
    await chatFixture()
  let { group, references } = await upload()
  await speak('Can you put my cat on the bus?', references)
  let { book } = await reply('A tabby.')
  let [saved] = await db.query<Book>(`.entity.eid=${id}&?book_photos`)
  equal(await coverPhotos(app, saved), references.photos)
  await clearPhotos(app, group)
  equal(await coverPhotos(app, saved), [])
  equal((await post('chat', { id, message: 'Try a new pose.' })).status, 422)
  equal((await read()).book.chat, book.chat)
  equal(await turns(), [])
})
