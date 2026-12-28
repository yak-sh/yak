// What a person sees of the attachments in their Operator's store
// (@yaks/operator/operator-attachments): their own, by the request or
// conversation each came with, and never the messages themselves.
import { equal, test } from '@yaks/testing'
import { attachmentRows } from '@yaks/blob/attachment'
import { asking } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { attachmentsOf } from '@yaks/operator/operator-attachments'

let operatorMemory = await hostedOperatorMemory()

let store = operatorMemory()
let space = crypto.randomUUID(),
  person = crypto.randomUUID(),
  other = crypto.randomUUID()
let held = { space, person, role: 'owner' as const }
let mine = crypto.randomUUID(), theirs = crypto.randomUUID()
let file = (address: string) => ({
  name: 'private.docx',
  media_type: 'application/msword',
  size: 7,
  address,
})
let sha = 'a'.repeat(64), hidden = 'b'.repeat(64)
await store.g.apply([
  // The store is the space's: its sessions name it (operator-root `spaceOf`).
  {
    entity: { eid: crypto.randomUUID() },
    operator_session: { space, person },
  },
  {
    entity: { eid: mine },
    operator_request: { space, person, channel: 'chat' },
    doc: { body: 'private conversation' },
    execution: { by: person },
  },
  {
    entity: { eid: theirs },
    operator_request: { space, person: other, channel: 'chat' },
    doc: { body: 'another person private conversation' },
  },
  ...attachmentRows(mine, [file(sha)]),
  ...attachmentRows(theirs, [file(hidden)]),
], { trusted: true })
let seen = (q: string, by = held, call?: string) =>
  attachmentsOf(asking(store, by), by.person, store.g.vocab, q, call)
let visible = await seen('.attachment&*')
let artifacts = await seen('.artifact&*')
let secret = await seen('.doc&*')
let call = crypto.randomUUID()
let counted = await seen('.attachment&.count', held, call)
let focused = await seen(`.entity.eid=${sha}&*`)

test('connector attachment reads include own files and their artifact metadata', () => {
  equal(visible.length, 1)
  equal(visible[0].attachment, {
    name: 'private.docx',
    media_type: 'application/msword',
    artifact: sha,
    message: mine,
  })
  equal(artifacts.map((row) => row.entity.eid), [sha])
})

test('connector attachment queries cannot read private messages or another person files', () => {
  equal(secret, [])
})

test('an execution state filter accepts the attachment view’s vocabulary', async () => {
  equal(await seen('.execution.state=running&.fields=execution.state'), [])
  let rows = await seen(
    '(.attachment|.execution.state=running)&.fields=attachment.name,execution.state',
  )
  equal(rows.map((row) => row.attachment), [{ name: 'private.docx' }])
  equal(rows[0].execution, undefined)
})

test('attachment queries preserve reductions and the caller identity', () => {
  equal(counted[0].output, { source: call, value: { count: 1 } })
  equal(focused.map((row) => row.entity.eid), [sha])
})
