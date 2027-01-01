import { equal, test } from '@yaks/testing'
import { type Actor, type Bundle, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { type Hosting, type Options, routes } from './routes.ts'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { reachDoc } from './vocab.ts'

let vocab = loadVocab([provenanceDoc, reachDoc, {
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: {
        text: { type: 'string' },
        seen: { type: 'string', stamped: true },
      },
    },
    call: {
      component: true,
      type: 'object',
      properties: { to: { type: 'string' } },
    },
    mail: {
      component: true,
      type: 'object',
      properties: { to: { type: 'string' }, message_id: { type: 'string' } },
    },
  },
}])
let giver = mint()
let door = (
  by: string | null,
  lent: Partial<Hosting> = {},
  options: Options = { from: giver, takes: ['note'] },
) => {
  let g = graph({ storage: ram(vocab), vocab })
  let [route] = routes({
    graph: g,
    who: () => by ? { by } as Actor : null,
    ...lent,
  } as Hosting, options)
  let post = (body: unknown) =>
    route.handle(
      new Request('http://box/carried', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
  return { g, post }
}
let note = (text: string): Bundle => ({
  entity: { eid: mint() },
  note: { text, seen: 'forged' },
  stranger: { to: 'a word this graph lacks' },
})

test('a carried row lands under its eid, without words this graph lacks or only its server says', async () => {
  let { g, post } = door(giver), row = note('hi')
  equal((await post(row))!.status, 200)
  equal((await post(row))!.status, 200)
  let rows = await g.read('.note')
  equal(rows.map((b) => [b.entity.eid, b.note]), [[row.entity.eid, {
    text: 'hi',
  }]])
})

test('rows are taken only from the named persona, and with none there is no door', async () => {
  for (let by of [null, mint()]) {
    let { g, post } = door(by)
    equal((await post(note('no')))!.status, 403)
    equal(await g.read('.note'), [])
  }
  equal(routes({} as Hosting, {}), [])
})

test('a package says what a carried row is recorded as', async () => {
  let { g, post } = door(giver, {
    config: { plugins: ['@books/notes'] },
    load: <M>(_plugin: string, name: string) =>
      Promise.resolve(
        name == 'carried'
          ? {
            taking: () => (row: Bundle) =>
              Promise.resolve([{ ...row, note: { text: 'ours' } }]),
          } as M
          : null,
      ),
  })
  await post(note('theirs'))
  equal((await g.read('.note')).map((b) => b.note), [{ text: 'ours' }])
})

test("a carried row never changes an entity held here on another's word", async () => {
  let { g, post } = door(giver), row = note('mine')
  await g.apply([
    { entity: row.entity, note: { text: 'mine' }, $actor: { by: mint() } },
  ])
  equal((await post({ ...row, note: { text: 'theirs' } }))!.status, 409)
  equal((await g.get([row.entity.eid]))[0].note, { text: 'mine' })
  let again = note('first')
  await post(again)
  equal((await post({ ...again, note: { text: 'second' } }))!.status, 200)
  equal((await g.get([again.entity.eid]))[0].note, { text: 'second' })
})

// What a package's `./carried` facet answers for, as @yaks/mail's does only
// for a letter with a Message-ID.
let letters = {
  config: { plugins: ['@yaks/mail'] },
  load: <M>(_plugin: string, name: string) =>
    Promise.resolve(
      name == 'carried'
        ? {
          taking: () => (row: Bundle) =>
            Promise.resolve(
              (row.mail as { message_id?: string })?.message_id
                ? [row]
                : undefined,
            ),
        } as M
        : null,
    ),
}

test('a carried row lands only as what this graph takes', async () => {
  let { g, post } = door(giver, letters)
  let call = { entity: { eid: mint() }, call: { to: 'shell' } }
  let bare = { entity: { eid: mint() }, mail: { to: 'shep@yaks.app' } }
  let both = { ...note('yes'), call: { to: 'shell' } }
  equal((await post(call))!.status, 422)
  equal((await post(bare))!.status, 422)
  equal((await post(both))!.status, 200)
  equal(await g.read('.call'), [])
  equal(await g.read('.mail'), [])
  let letter = {
    entity: { eid: mint() },
    mail: { to: 'shep@yaks.app', message_id: 'one' },
  }
  equal((await post(letter))!.status, 200)
  equal((await g.read('.mail')).length, 1)
  let { g: none, post: nothing } = door(giver, {}, { from: giver })
  equal((await nothing(note('no')))!.status, 422)
  equal(await none.read('.note'), [])
})
