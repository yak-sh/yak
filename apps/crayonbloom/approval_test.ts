// The print approval step on the platform in memory, from the app's own
// vocab.json and seed.json: a prepared document is asked of the book's owner
// as a decision, the answer is what lets it be quoted, and a new document is
// asked anew.
import { cleanup, equal, test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { parseTools } from '@yaks/tools/declared'
import type { Bundle, Comp } from '@yaks/graph'
import type { Dispatch } from '@yaks/platform/door'
import { appStore, storeName } from '../../workers/yak/directory.ts'
import { hosting } from '../../workers/yak/directory-rows-probe.ts'
import {
  ADA,
  ADA_OWNS,
  platform,
  seeded,
} from '../../workers/yak/serving-probe.ts'
import { alertsRow, pushRow } from '@yaks/notify/alerts'
import { vapidKey } from '@yaks/push'
import { browser } from '@yaks/push/testing'
import { root } from '@yaks/store/request'
import { endpoints } from '../../workers/yak/endpoints.ts'
import { SPACE } from '../../workers/yak/build-door.ts'
import { updatesFound, updatesRead } from '@yaks/platform/updates-read'
import { actedOf, updateAct } from '@yaks/platform/updates-act'
import { answer, approval, approved, ask } from './approval.ts'
import { APPROVE, CHANGE } from './approve.ts'
import { store as storeOf } from '@yaks/store'
import type { Book } from './model.ts'

let read = (path: string) =>
  JSON.parse(Deno.readTextFileSync(new URL(`./${path}`, import.meta.url)))
let { $defs } = read('vocab.json') as { $defs: Record<string, Comp> }
let components = Object.fromEntries(
  Object.entries($defs).filter(([, d]) => !d.tool && !d.rule)
    .map(([name, d]) => [name, { ...d, component: true }]),
)
let tools = { ask_print_approval: $defs.ask_print_approval }

test('a prepared document is approved by its owner before it is quoted, and a new one is asked again', async () => {
  await using p = hosting(platform())
  let { env } = p
  let { space, app } = await seeded(env, 'private', p.dir)
  let received: Request[] = []
  let push = endpoints(globalThis).open((request) => {
    received.push(request)
    return new Response(null, { status: 201 })
  })
  cleanup(push.stop)
  let phone = await browser(push.url)
  env.PUSH_VAPID_KEY = JSON.stringify(await vapidKey())
  await p.dir.apply({
    entities: [alertsRow(ADA, 'push'), pushRow(ADA, phone.subscription)],
  }, ADA_OWNS)
  let operator = async (door: string, said: unknown): Promise<Bundle[]> => {
    let response = await p.builder(space.eid).fetch(
      new Request(`https://builder/api/${door}`, {
        method: 'POST',
        headers: { ...ADA_OWNS, [SPACE]: space.eid },
        body: JSON.stringify(said),
      }),
    )
    let body = await response.text()
    assertEquals(response.status, 200, body)
    return JSON.parse(body)
  }
  let updates = async () =>
    updatesFound(
      await operator('query', { q: updatesRead({ space: space.eid }) }),
    )!.updates!.filter((u) => u.needs)
  let asked: string[] = []
  env.DISPATCH = {
    get: () => ({
      fetch: async (req: Request) => {
        assertEquals(new URL(req.url).pathname.endsWith('/approval'), true)
        let { binding } = await req.json()
        asked.push(binding.vars.revision)
        return Response.json(ask(binding, root(req)))
      },
    }),
  } as Dispatch
  let at = appStore(env.STORE, space, app)
  let send = async (path: string, body: unknown) => {
    let res = await at(
      path,
      { method: 'POST', body: JSON.stringify(body) },
      ADA_OWNS,
    )
    assertEquals(res.status, 200, await res.text())
  }
  // The worker's env.APP, which takes a write as {entities}.
  let db = storeOf({
    fetch: async (path, init) => {
      await p.object(storeName(space, app)).alarm()
      await p.settled()
      if (path != '/apply') return at(path, init ?? {}, ADA_OWNS)
      let { entities } = JSON.parse(String(init!.body))
      return at(
        path,
        { method: 'POST', body: JSON.stringify(entities) },
        ADA_OWNS,
      )
    },
  })
  await send('/vocab', { $defs: components })
  await send('/tools', parseTools({ $defs: tools }, ['doc']))
  await send(
    '/apply',
    (read('seed.json') as Bundle[]).filter((b) => b.builder),
  )
  let book = crypto.randomUUID()
  let review = (revision: string) =>
    send('/apply', [{
      entity: { eid: book },
      doc: { title: 'The bridge' },
      coloring_book: { owner: ADA, prompt: 'Crossing the bridge' },
      book_print_review: { document: { id: revision }, revision },
    }])
  let current = async () =>
    (await db.query(
      `.entity.eid=${book}&?doc&?coloring_book&?book_print_review`,
    ))[
      0
    ] as Book
  let question = (revision: string) =>
    until(async () => {
      let b = await current()
      let a = await approval(db, b)
      return a && b.book_print_review?.revision == revision ? { b, a } : null
    }, { label: `approval of ${revision}` })

  let first = crypto.randomUUID()
  await review(first)
  let { b, a } = await question(first)
  let [decision] = await db.query(`.entity.eid=${a.decision}&?decision&?filed`)
  equal((decision.filed as Comp).assignee, ADA)
  equal(
    ((decision.decision as Comp).choices as Comp[]).map((c) => c.label),
    [APPROVE, CHANGE],
  )
  assertEquals(await approved(db, b), false)

  await p.settled()
  let [waiting] = await updates()
  assertStringIncludes(waiting.words, 'The bridge')
  assertStringIncludes(
    waiting.words,
    'https://ada.yaks.app/cookbook/studio/book/' + book,
  )
  equal(received.length, 1)
  let notice = JSON.parse((await phone.opened(received[0])).payload)
  equal(new URL(notice.url).hash, '#u-' + waiting.eid)
  await answer(db, b, CHANGE, a.decision)
  assertEquals(await approved(db, await current()), false)
  await p.settled()
  equal(await updates(), [])
  await assertRejects(() => answer(db, b, APPROVE, a.decision))

  // Prepared again: the new document is asked of its owner anew, and only
  // approving it lets it be quoted.
  let second = crypto.randomUUID()
  await review(second)
  let again = await question(second)
  assertEquals(again.a.choice, undefined)
  await assertRejects(() => answer(db, again.b, APPROVE, a.decision))
  await p.settled()
  let [next] = await updates()
  let acted = await operator('apply', [
    updateAct({ update: next.eid, act: 'choose', choice: APPROVE }),
  ])
  assertEquals(actedOf(acted).refused, undefined)
  await p.settled()
  assertEquals(await approved(db, await current()), true)
  equal(asked, [first, second])
})
