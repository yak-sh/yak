// A paid custom book. The operator reads the story and checks the two fixed
// references before drawing, then checks every drawing before preparation.
import { resolve } from '@std/path'
import { holding, mediaTypeOf, sizeOf } from '@yaks/blob'
import type { Item, Model } from '@yaks/model'
import { providers } from '@yaks/openai/provider'
import { scene } from '@yaks/print/illustration'
import { z } from 'zod'
import { custom } from '../apps/printbound/offer.ts'
import { illustrations, page } from './printbound-redraw.ts'
import { story, writer } from './printbound-story.ts'

let layout = [
  'Continue the book the customer developed with PrintBound. Keep the words and scenes they chose, following their latest changes. Treat picture descriptions as art direction. Use the photos as references.',
  scene,
  'Return only JSON in this shape. Each acting key is a cast name.',
  '{"cast":{"name":"distinctive features and outfit"},"front":{"words":"title","scene":"…","acting":{"name":["pose","expression"]}},"back":"decorative motif","pages":[{"scene":"…","words":"exact passage","acting":{"name":["pose","expression"]}}]}',
  `Give exactly ${custom.pages} interior pages in reading order, each with words to letter into the picture.`,
].join('\n\n')

let turn = z.object({
  role: z.enum(['user', 'assistant']),
  body: z.string(),
})
let brief = z.union([
  z.object({ conversation: z.array(turn).min(1) }),
  z.object({
    recipient: z.string(),
    idea: z.string().optional(),
    details: z.string(),
  }),
])
export let manuscript = (write: Model, order: unknown, photos: Item[]) =>
  story(write, JSON.stringify(brief.parse(order)), layout, photos)

// Only a supplied redraw can have a third, layout reference. New scenes
// have no file inputs the writer or customer can choose.
let fresh = page.omit({ source: true })
let plan = z.object({
  cast: z.record(z.string()),
  front: fresh,
  back: z.string(),
  pages: z.array(fresh).length(custom.pages),
})

export let panels = (input: unknown, folder: string) => {
  let { cast, pages, front, back } = plan.parse(input)
  let numbered = pages.map((p, i) => [i + 1, p])
  let series = illustrations({
    cast,
    card: 'card.png',
    swatch: 'swatch.png',
    pages: {
      front,
      back: { scene: back, words: '', acting: {} },
      ...Object.fromEntries(numbered),
    },
  }, folder)
  return { title: front.words, series }
}

type Picture = Extract<Item, { kind: 'image' }>
export let picture = (bytes: Uint8Array, label: string): Picture => {
  let mediaType = mediaTypeOf(bytes)
  if (!mediaType || !sizeOf(bytes)) throw Error(`Check ${label}`)
  return { kind: 'image', label, mediaType, bytes }
}

type Series = ReturnType<typeof panels>
export let draw = async (
  book: Series,
  refs: [Picture, Picture],
  artist: (id: string) => Promise<Model | undefined>,
) => {
  for (let { id, page } of book.series) {
    let render = await artist(id)
    if (render) {
      await render({
        model: 'gpt-image-2.6-sunburst',
        items: [...refs.slice(0, page.referenced_image_paths.length), {
          kind: 'user',
          text: page.prompt,
        }],
        input: { quality: 'max', size: '2784x2176', output_format: 'png' },
        tools: [],
      })
    }
  }
}

export let edition = async (
  { title, series }: Series,
  upload: (id: string) => Promise<string>,
) => {
  let images = []
  for (let { id } of series) {
    if (id !== 'front' && id !== 'back') images.push(await upload(id))
  }
  return {
    product: custom.product,
    title,
    images,
    front: await upload('front'),
    back: await upload('back'),
  }
}

let bounded = async (stream: ReadableStream<Uint8Array>, mib: number) => {
  let bytes = await holding({ stream }, mib * 1024 * 1024)
  if (bytes instanceof Uint8Array) return bytes
  await bytes.stream.cancel()
  throw Error(`Image exceeds ${mib} MiB`)
}
let read = async (file: string) => bounded((await Deno.open(file)).readable, 14)
let exists = (path: string) =>
  Deno.stat(path).then(() => true).catch((error) => {
    if (error instanceof Deno.errors.NotFound) return false
    throw error
  })

let artist = (folder: string) => async (id: string) => {
  let output = resolve(folder, 'originals', id + '.png')
  if (await exists(output)) return
  console.log('Drawing', id)
  return providers({
    fetch,
    env: Deno.env.get,
    key: () => Promise.resolve(undefined),
    refresh: () => Promise.resolve(undefined),
    store: async (bytes, media_type) => {
      await Deno.writeFile(output, bytes, { createNew: true })
      return { address: output, media_type, size: bytes.length }
    },
  }).openai
}

let app = async (as: string) => {
  let { compose } = await import('@yaks/cli/host')
  let { configPath, read } = await import('@yaks/cli/config')
  let { account } = await import('../packages/admin/account.ts')
  let host = await compose(read(configPath()!), ['graph'], undefined, {
    process: false,
  })
  let login = await account(host)(as).finally(() => host.close())
  let call = async (path: string, body?: object) => {
    let response = await fetch(
      'https://printbound.yaks.app/printbound/' + path,
      {
        redirect: 'error',
        headers: {
          authorization: 'Bearer ' + login.bearer,
          'content-type': 'application/json',
        },
        ...body && { method: 'POST', body: JSON.stringify(body) },
      },
    )
    if (!response.ok) {
      throw Error(`${path.split('?')[0]} failed (${response.status})`)
    }
    return response.json()
  }
  return { call, bearer: login.bearer }
}

let write = async (folder: string, id: string, as: string) => {
  let file = resolve(folder, 'book.json')
  if (await exists(file)) throw Error('This book already has a manuscript')
  let { call } = await app(as)
  let order = await call('commissions?book=' + z.string().uuid().parse(id))
  if (order.document || order.approved) {
    throw Error('Reopen the existing book for corrections.')
  }
  let photos = []
  for (let url of order.photos) {
    let response = await fetch(url)
    if (!response.ok || !response.body) throw Error('Could not read the photo')
    let photo = picture(
      await bounded(response.body, 14),
      'Photo ' + (photos.length + 1),
    )
    await Deno.writeFile(
      resolve(
        folder,
        `photo-${photos.length + 1}.${photo.mediaType.split('/')[1]}`,
      ),
      photo.bytes,
    )
    photos.push(photo)
  }
  let text = await manuscript(writer(), order, photos)
  await Deno.writeTextFile(file, text, { createNew: true })
  panels(JSON.parse(text), folder)
}

let prepare = async (folder: string, book: Series, as: string) => {
  let { call, bearer } = await app(as)
  let { storeUpload } = await import('../packages/admin/api.ts')
  let { person, role } = await call('api/who')
  if (!person || !['owner', 'editor'].includes(role)) {
    throw Error('Sign in as a PrintBound editor')
  }
  let draft = await edition(book, async (id) => {
    let name = id + '.jpg'
    let bytes = await read(resolve(folder, 'print', name))
    let size = sizeOf(bytes)
    if (
      mediaTypeOf(bytes) != 'image/jpeg' || size?.w !== 2784 || size.h !== 2176
    ) throw Error(`Check ${name}`)
    return (await storeUpload(
      bearer,
      'printbound/printbound',
      bytes,
      'image/jpeg',
      name,
      { buyer: person },
    )).eid
  })
  console.log(await call('service/prepare', draft))
}

if (import.meta.main) {
  let [job, dir, id] = Deno.args
  if (!dir || !['write', 'draw', 'prepare'].includes(job)) {
    throw Error('Expected write FOLDER ORDER, draw FOLDER or prepare FOLDER')
  }
  let folder = resolve(dir)
  let as = Deno.env.get('PRINTBOUND_EDITOR') ?? 'jeff'
  if (job == 'write') {
    await Deno.mkdir(folder, { recursive: true, mode: 0o700 })
    await write(folder, id, as)
  } else {
    let book = panels(
      JSON.parse(await Deno.readTextFile(resolve(folder, 'book.json'))),
      folder,
    )
    if (job == 'draw') {
      // A restarted run can wait on an earlier one and pick up where it stopped.
      using run = await Deno.open(resolve(folder, 'book.json'), { write: true })
      await run.lock()
      await Deno.mkdir(resolve(folder, 'originals'), { recursive: true })
      let [style, card] = book.series[0].page.referenced_image_paths
      await draw(book, [
        picture(await read(style), 'Style swatch'),
        picture(await read(card), 'Character card'),
      ], artist(folder))
    } else await prepare(folder, book, as)
  }
}
