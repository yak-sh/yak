// A worker's read as a person, such as the parts a letter shows its recipient
// (@yaks/mail/parts), judged by what that person holds on the store's app.
import { PATHS, readDoors } from '@yaks/effects'
import { remote } from '@yaks/effects/work'
import { graph } from '@yaks/graph'
import { memberDoc, memberKeywords } from '@yaks/member'
import type { Directory } from '@yaks/platform/directory-client'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { callerStanding, sighted } from './caller-standing.ts'

let vocab = loadVocab([memberDoc, {
  $defs: {
    note: { component: true, properties: { text: { type: 'string' } } },
  },
}], [memberKeywords])

// A store holding one note of an app in `mode`, where only ana has a seat,
// and what a worker reading as `person` is answered.
let shown = async (mode: string, person: string) => {
  let g = graph({ vocab, storage: ram(vocab) })
  await g.apply([
    { entity: { eid: 'app' }, access: { mode } },
    { entity: { eid: 'n' }, note: { text: 'Pack the tent' } },
  ], { trusted: true })
  let callers = callerStanding({
    graph: () => g,
    fork: () => undefined,
    app: () => 'app',
    now: () => 0,
    directory: () =>
      ({
        appAt: () =>
          Promise.resolve({ space: { eid: 'space' }, app: { eid: 'app' } }),
        role: (_: unknown, who: string) =>
          Promise.resolve(who == 'ana' ? 'viewer' : null),
        appGrants: () => Promise.resolve([]),
      }) as unknown as Directory,
    admin: () => Promise.resolve(false),
    authority: () => undefined,
    runsAs: () => null,
  })
  let door = sighted(readDoors[PATHS.scoped], callers.sight)
  let worker = remote((path, init) =>
    door(new Request(`http://store${path}`, init), g)
  )
  let rows = await worker.read('.note' as never, { person })
  return rows.map((b) => b.entity.eid)
}

test("a worker's read as a person answers what that person may read of the app", async () => {
  equal(await shown('private', 'ana'), ['n'])
  equal(await shown('private', 'kim'), [])
  equal(await shown('public', 'kim'), ['n'])
})
