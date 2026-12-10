import { assertEquals, assertRejects, assertThrows } from '@std/assert'
import type { Refusal } from '@yaks/store'
import { test } from '@yaks/testing'
import type { Quote } from '@yaks/host/payments'
import { runtime } from './runtime.ts'

// A live seller whose platform refuses the checkout: the refusal's own
// sentence reaches the error the app reports, not a bare status.
test('a refused checkout carries the platform’s reason', async () => {
  let APP = {
    fetch: (path: string) =>
      Promise.resolve(
        path.startsWith('/query')
          ? Response.json([{
            print_service: {
              preview: false,
              product: 'text',
              margin: 0,
              contact: 'a@b.c',
            },
          }])
          : Response.json({
            error: {
              code: 'arguments',
              message: 'success and cancel stay inside this app',
            },
          }, { status: 400 }),
      ),
  }
  let ports = await runtime(
    { APP, LULU_KEY: 'k', LULU_SECRET: 's' },
    {
      name: 'PrintBound',
      base: new URL('https://print.example/'),
      success: (order) => `receipt?order=${order}`,
      cancel: 'studio',
    },
  )
  await assertRejects(
    () => ports.checkout({ id: 'q' } as Quote, { seller: 's' }),
    Error,
    '/pay/checkout failed (400): success and cancel stay inside this app',
  )
})

// A seller missing part of its print setup: the tracker hears what is
// missing, and the buyer is told plainly that printing is down. Preparing
// needs no Lulu connection, so only a call to Lulu finds that one missing.
let unready = async (
  settings: Record<string, unknown> | undefined,
  lulu: boolean,
  call: (ports: Awaited<ReturnType<typeof runtime>>) => Promise<unknown>,
) => {
  let reported: string[] = []
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (path == '/report') {
        reported.push(JSON.parse(String(init?.body)).message)
        return Promise.resolve(new Response(null, { status: 204 }))
      }
      return Promise.resolve(
        Response.json(settings ? [{ print_service: settings }] : []),
      )
    },
  }
  let seller = {
    name: 'CrayonBloom',
    base: new URL('https://cb.example/'),
    success: () => 'studio',
    cancel: 'studio',
  }
  let error = await assertRejects(async () =>
    call(
      await runtime(
        lulu ? { APP, LULU_KEY: 'k', LULU_SECRET: 's' } : { APP },
        seller,
      ),
    )
  ) as Refusal
  assertEquals(error.status, 503)
  assertEquals(
    error.message,
    "CrayonBloom can't print books right now. We've been told and are fixing it.",
  )
  return reported
}
let live = { preview: false, product: 'coloring', margin: 0, contact: 'a@b.c' }
let none = () => Promise.resolve()

test('a seller with no print settings reports it and says printing is down', async () =>
  assertEquals(await unready(undefined, true, none), [
    'CrayonBloom has no print_service row',
  ]))

test('a seller with no contact reports incomplete settings', async () =>
  assertEquals(await unready({ ...live, contact: '' }, true, none), [
    'CrayonBloom has incomplete print_service settings',
  ]))

// The cover package locked on 2026-07-08 (M-12527): a picture book's cover
// is drawn, its front with the title in the art and its back a wordless
// motif, and the seller's colophon is set at the back's bottom-right.
test('a picture book is begun only with a drawn front and a wordless back, 2026-07-08', async () => {
  let APP = {
    fetch: () =>
      Promise.resolve(Response.json([{
        print_service: {
          ...live,
          product: 'hardcover',
          font: 'f',
          colophon: 'PrintBound',
        },
      }])),
  }
  let ports = await runtime({ APP, LULU_KEY: 'k', LULU_SECRET: 's' }, {
    name: 'PrintBound',
    base: new URL('https://print.example/'),
    success: () => 'studio',
    cancel: 'studio',
  })
  let who = {} as Parameters<typeof ports.begin>[1]
  let begin = (draft: Record<string, unknown>) => ports.begin(draft, who)
  let book = { title: 'Pip', images: ['a', 'b'], front: 'f', back: 'm' }
  let begun = await begin(book)
  assertEquals(begun.draft.colophon, 'PrintBound')
  assertEquals(begun.draft.lettered, true)
  for (let without of [{ front: undefined }, { back: undefined }]) {
    assertThrows(() => begin({ ...book, ...without }), Error, 'drawn')
  }
  assertThrows(
    () => begin({ ...book, back_text: 'Once upon a time' }),
    Error,
    'no words',
  )
})

test('a seller with no Lulu connection finds out at its first Lulu call', async () =>
  assertEquals(
    await unready(live, false, (ports) => ports.printer.status('job')),
    ['CrayonBloom has no Lulu connection under LULU'],
  ))
