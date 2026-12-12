import { derivedEid, token } from '@yaks/graph'
import { stored } from '@yaks/print/render'
import { runtime } from '@yaks/print/runtime'
import { caller, type Who } from '@yaks/print/service'
import { identifier, Refusal, type Store, store } from '@yaks/store'
import { allowed, principal } from '@yaks/store/caller'
import { root } from '@yaks/store/request'
import { begin, custom } from './custom.ts'
import { form, photosOf } from './intake.ts'
import { seller } from './request.ts'
import { samples } from './samples.ts'
import { COUNT, limit } from './site/intake.ts'
import type { Environment } from './worker.ts'

export type AuthorLine = {
  id: string
  role: 'user' | 'assistant'
  body: string
  photos: string[]
}

export type Author = {
  book: string
  lines: AuthorLine[]
  pending: boolean
  ready: boolean
  checkout?: string
  error?: string
}

type Book = {
  entity: { eid: string }
  author_book: { owner?: string; via?: string; at: string }
  session: { status?: string }
}

type Entry = {
  entity: { eid: string }
  content: { body: string }
  output?: { source: string }
  attachment?: { artifact: string; audience: string }
  using?: object
}

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'no-referrer',
}

let instructions =
  `You’re Astra, PrintBound’s picture book writer. Make a story with the person, in their language. Pick up where they left off. Keep replies short and warm.

Find out who the book is for, what happens, and a detail or two they’ll recognize. Ask one useful question at a time, drawing on their photos and words. Keep their own story unless they want changes. If they’d like you to invent it, go ahead. Once you have enough, offer a draft they can react to and sample pages together. Give the main character something to want and something to try. Read the words aloud in your head. Invite changes and work them into the next draft. Before using someone's likeness, check permission, including a parent or guardian's for a child.

Their ${custom.pages}-page 9×7 hardcover is $${
    custom.subtotal / 100
  } plus shipping and tax. After checkout we make the illustrated book with AI. They see a preview with one round of small fixes, and a person checks the book before printing. Never promise a delivery date. Leave email, payment and ordering to the checkout controls.

${samples}`

let blank = (): Author => ({
  book: '',
  lines: [],
  pending: false,
  ready: false,
})

// The app is private. Its Worker reads only the customer's own transcripts,
// including books started in a browser they later claimed by signing in.
let find = async (db: Store, who: Who, id: string) => {
  if (id === 'new') return
  let browsers = who.person ? who.browsers : [who.via]
  let via = (browsers ?? []).filter(Boolean).map(identifier)
  let filters = id ? [`.entity.eid=${identifier(id)}`] : [
    who.person && `.author_book.owner=${identifier(who.person)}`,
    via.length && `.author_book.via=${via.join(',')}&!author_book.owner`,
  ].filter(Boolean)
  let rows = (await Promise.all(
    filters.map((filter) =>
      db.query<Book>(
        `${filter}&.author_book&.session&.order=-author_book.at&.limit=1`,
      )
    ),
  )).flat()
  let row = rows.filter((row) => allowed(row.author_book, who))
    .sort((a, b) => b.author_book.at.localeCompare(a.author_book.at))[0]
  if (id && !row) {
    throw new Refusal(
      'We couldn’t find this book in your saved conversations.',
      404,
    )
  }
  return row
}

let linesOf = async (db: Store, row: Book): Promise<Author> => {
  let book = row.entity.eid
  let entries = await db.query<Entry>(
    `.entry.session=${book}&.content&!refusal&!exception&?using&?attachment&?output&.order=entry.seq`,
  )
  let lines: AuthorLine[] = [], photos: string[] = []
  for (let { entity, content, attachment, using, output } of entries) {
    if (attachment?.audience === 'model') {
      photos.push(attachment.artifact)
    } else if (using || output) {
      lines.push({
        id: entity.eid,
        role: output ? 'assistant' : 'user',
        body: content.body,
        photos: output ? [] : photos.splice(0),
      })
    }
  }
  let status = row.session.status
  let failed = status === 'failed' || status === 'stopped'
  let pending = !failed && (lines.at(-1)?.role === 'user' ||
    status === 'pending' || status === 'running' || status === 'queued')
  let ready = !failed && !pending && lines.at(-1)?.role === 'assistant'
  return {
    book,
    lines,
    pending,
    ready,
    ...failed && {
      error:
        'Astra couldn’t reply. Your conversation is saved. Try sending another message.',
    },
  }
}

// App-authored turns spend the space's budget. Apply the platform's standard
// daily visitor allowance across books, in the same transaction as the turn.
let allowance = async (db: Store, who: Who, at: string) => {
  let eid = derivedEid(
    JSON.stringify(['author', who.person || who.via, at.slice(0, 10)]),
  )
  let [row] = await db.query<{ author_usage: { turns: number } }>(
    `.entity.eid=${eid}&.author_usage`,
  )
  let turns = row?.author_usage.turns
  if (turns && turns >= 50) {
    throw new Refusal(
      'Your book is saved. You can write with Astra again tomorrow.',
      429,
    )
  }
  return {
    entity: { eid },
    author_usage: { turns: (turns ?? 0) + 1 },
    $was: { author_usage: { turns: token(turns) } },
  }
}

let send = async (
  db: Store,
  env: Environment,
  who: Who,
  data: FormData,
  row: Book | undefined,
  chat: Author,
): Promise<Author> => {
  let files = await photosOf(data)
  let prior = chat.lines.flatMap((line) => line.photos).length
  if (files.length + prior > COUNT) {
    throw new Refusal(`Choose up to ${COUNT} photos for this book.`)
  }
  let message = String(data.get('message') ?? '').trim()
  if (!message && !files.length) {
    throw new Refusal('Write a message or add a photo.')
  }
  if (message.length > limit.idea) {
    throw new Refusal(`Keep each message to ${limit.idea} characters or fewer.`)
  }
  let book = chat.book || crypto.randomUUID(), id = crypto.randomUUID()
  let at = new Date().toISOString()
  let usage = await allowance(db, who, at)
  let label = (i: number) => 'Reference photo ' + (prior + i + 1)
  let photos = await Promise.all(
    files.map(({ bytes, mime }, i) =>
      stored(env.APP, who, bytes, mime, label(i))
    ),
  )
  let body = message || 'Here are my photos for the story.'
  let saved = await db.guarded([
    usage,
    {
      entity: { eid: book },
      ...!row && { session: {} },
      author_book: { ...principal(who), at },
      $was: { author_book: { at: token(row?.author_book.at) } },
    },
    ...photos.map((artifact, i) => ({
      entity: { eid: crypto.randomUUID() },
      entry: { session: book },
      content: { body: label(i) },
      attachment: { artifact, audience: 'model' },
    })),
    {
      entity: { eid: id },
      entry: { session: book },
      content: { body },
      using: { model: 'astra' },
      sending: { instructions },
    },
  ])
  if (!saved) {
    throw new Refusal(
      'This conversation changed. Reopen your book to keep writing.',
      409,
    )
  }
  return {
    book,
    lines: [...chat.lines, { id, role: 'user', body, photos }],
    pending: true,
    ready: false,
  }
}

let order = async (
  request: Request,
  env: Environment,
  who: Who,
  data: FormData,
  chat: Author,
) => {
  if (!chat.ready) {
    throw new Refusal('Write with Astra before ordering.')
  }
  let email = String(data.get('email') ?? '').trim()
  if (
    email.length > limit.email ||
    !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
  ) {
    throw new Refusal('Enter the email address for your preview.')
  }
  let ports = await runtime(env, seller(request))
  let id = await begin(ports, who, {
    email,
    photos: chat.lines.flatMap((line) => line.photos),
    conversation: chat.lines.map(({ role, body }) => ({ role, body })),
  })
  return {
    ...chat,
    checkout: new URL('checkout?book=' + id, root(request)).href,
  }
}

export let authorDoor = async (request: Request, env: Environment) => {
  let base = root(request), who = caller(request)
  let url = new URL(request.url), db = store(env.APP)
  try {
    let post = request.method === 'POST'
    if (!post && request.method !== 'GET') {
      throw new Refusal('Method not allowed.', 405)
    }
    if (post && request.headers.get('origin') !== base.origin) {
      throw new Refusal('Reopen this book to continue.', 403)
    }
    if (post) principal(who)
    let data = post ? await form(request) : null
    let id = String((data ?? url.searchParams).get('book') ?? '')
    let row = post && !id ? undefined : await find(db, who, id)
    let chat = row ? await linesOf(db, row) : blank()
    if (data) {
      if (chat.pending) {
        throw new Refusal('Astra is still working on your reply.', 409)
      }
      chat = data.get('action') === 'checkout'
        ? await order(request, env, who, data, chat)
        : await send(db, env, who, data, row, chat)
    }
    return Response.json({
      ...chat,
      lines: chat.lines.map((line) => ({
        ...line,
        photos: line.photos.map((id) =>
          new URL('api/pay/artifacts/' + id, base).href
        ),
      })),
    }, { headers })
  } catch (error) {
    if (!(error instanceof Refusal)) throw error
    return Response.json({ error: error.message }, {
      status: error.status,
      headers,
    })
  }
}
