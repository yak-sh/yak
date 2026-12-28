// Which of the rows a device shows notifications of its person has dealt with
// (@yaks/operator/operator-updates `handledIn`), asked through the Operator
// store's `/query` under workerd's SQLite, whether or not the store's owners
// are all written yet.
import { equal, test } from '@yaks/testing'
import { driver } from '@yaks/durable-object/sql'
import { markAttention } from '@yaks/notify/attention'
import { handledIn } from '@yaks/operator/operator-updates'
import { HUNG_OWNERS, OWNERS } from '@yaks/operator/operator-owner'
import { reclassify } from '@yaks/sqlite'
import { unit } from '@yaks/sqlite/unit'
import { durable } from '../../packages/durable-object/testing.ts'
import { asking } from '@yaks/operator/testing-conversations'
import { operatorStore } from './operator-store.ts'

let id = () => crypto.randomUUID()

for (let state of ['finished', 'unfinished']) {
  test(`what a person read, dismissed or answered, or was withdrawn, is handled where owners are ${state}`, async () => {
    using disk = durable()
    let store = await operatorStore(disk)
    let [space, ada, bea] = [id(), id(), id()]
    let [unread, read, dismissed, theirs] = Array.from({ length: 4 }, id)
    let [open, answered, withdrawn] = Array.from({ length: 3 }, id)
    let told = (eid: string, to: string) => ({
      entity: { eid },
      notification: { to },
      doc: { title: 'Told', body: 'Your report is ready.' },
    })
    let asked = (eid: string, rest = {}) => ({
      entity: { eid },
      task: {},
      decision: {
        question: 'Send it?',
        choices: [{ label: 'Yes' }, { label: 'No' }],
      },
      filed: { assignee: ada },
      doc: { title: 'Send it?' },
      ...rest,
    })
    let rows = [
      { entity: { eid: id() }, operator_session: { space, person: ada } },
      ...[unread, read, dismissed].map((eid) => told(eid, ada)),
      told(theirs, bea),
      asked(open),
      asked(answered, { decided: { choice: 'Yes' } }),
      asked(withdrawn, { cancelled: { reason: 'Sent already.' } }),
    ]
    await store.g.apply(rows, { trusted: true })
    for (
      let [person, eid, mark] of [
        [ada, read, 'opened'],
        [ada, dismissed, 'archived'],
        [bea, theirs, 'opened'],
        // Another's reading of it is not the person's.
        [bea, unread, 'opened'],
      ] as const
    ) {
      await store.g.apply(await markAttention(store.g, person, eid, mark), {
        trusted: true,
      })
    }
    if (state == 'unfinished') {
      let sql = driver(disk)
      unit(sql, () => {
        sql.query({ t: 'delete', from: 'owner' })
        reclassify(sql, rows.map((b) => b.entity.eid))
        store.marks!.del(OWNERS)
        store.marks!.del(HUNG_OWNERS)
      })
    }
    let handled = async (person: string) =>
      (await handledIn(asking(store, { person, space }), person, [
        unread,
        read,
        dismissed,
        theirs,
        open,
        answered,
        withdrawn,
        'not an id',
        7,
      ])).sort()
    equal(await handled(ada), [read, dismissed, answered, withdrawn].sort())
    equal(await handled(bea), [theirs])
    equal(await handledIn(asking(store, { person: ada, space }), ada, []), [])
  })
}
