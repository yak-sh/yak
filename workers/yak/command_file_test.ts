// A declared command's file argument takes a file the space's Operator holds
// (a conversation's attachment, a browser download) and hands the app its own
// upload of it.
import { equal, test } from '@yaks/testing'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { parseTools } from '@yaks/tools/declared'
import { platform } from './directory-rows-probe.ts'
import { declared } from './directory-fixture.ts'
import { call, type Ctx } from './tools.ts'
import { staged } from '@yaks/platform/release-files'
import { r2RawObjects } from '@yaks/platform/bucket'
import { keepFile } from './operator-channels.ts'
import { attachmentId } from '@yaks/platform/operator-files'
import { operatorModel, operatorService } from './operator-testing.ts'
import { resultDoor } from './build-door.ts'
import { lifecycleStores } from './app-lifecycle-probe.ts'

let { env, dir } = platform('command-file')
lifecycleStores(env)
let person = crypto.randomUUID()
let who = { 'x-yak-person': person, 'x-yak-role': 'owner' }
let id = await dir.mint(person, 'house', 'House', who)
let space = (await dir.at(id))!
let words = {
  $defs: {
    receipt_keep: {
      tool: true,
      description: 'Keep a receipt',
      input: { file: { type: 'string', format: 'file' } },
      required: ['file'],
      apply: {
        entity: { eid: '$r' },
        doc: { title: 'Receipt', body: '$file' },
      },
    },
    receipts: {
      tool: true,
      description: 'Receipts',
      query: '.doc.title=Receipt',
    },
    uploads: { tool: true, description: 'Uploads', query: '.attachment' },
  },
}
let eid = crypto.randomUUID()
let source = `house/.releases/${eid}/${crypto.randomUUID()}`
let staging = staged(r2RawObjects(env.BLOBS), {}, source)
await staging.finish()
await dir.apply({
  entities: [{
    entity: { eid },
    app: { space: id, slug: 'ledger', version: 1, access: 'private' },
    doc: { title: 'Ledger' },
  }],
}, who)
await dir.stamp({ entities: [{ entity: { eid }, app: { source } }] })
let app = (await dir.app(space, 'ledger'))!
await declared(env, space, app, {
  vocab: { $defs: {} },
  tools: parseTools(words, ['doc']),
})
let ctx: Ctx = { env, dir, person }
let pdf = new TextEncoder().encode('%PDF-1.7 receipt 7')
let service = operatorService(
  env,
  { person, space: id, role: 'owner' },
  operatorModel(() => Promise.reject(new Error('No model runs here'))),
)
env.BUILDER = service.binding
// The store is the space's: its sessions name it (operator-root `spaceOf`).
await service.store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  operator_session: { space: id, person },
}], { trusted: true })
let attach = async (person: string, bytes: Uint8Array<ArrayBuffer>) => {
  let file = await keepFile(
    env,
    space,
    'receipt-7.pdf',
    'application/pdf',
    bytes,
  )
  await resultDoor(env, space, person, 'file', { file })
  return attachmentId(file)
}
let sha = await attach(person, pdf)
let foreign = await attach(
  crypto.randomUUID(),
  new TextEncoder().encode('%PDF-1.7 private'),
)

test('a command keeps an Operator attachment among the app’s uploads and writes its address', async () => {
  let kept = await call(ctx, 'command', {
    app: 'ledger',
    name: 'receipt_keep',
    args: {
      file: { attachment: `attachment ${sha}`, name: 'receipt-7.pdf' },
    },
  })
  assertStringIncludes(kept.text, 'wrote')
  let read = (name: string) =>
    call(ctx, 'command', { app: 'ledger', name }).then((r) =>
      r.value!.rows as Record<string, Record<string, unknown>>[]
    )
  let [receipt] = await read('receipts')
  equal(String(receipt.doc.body).startsWith(`./api/blob/${sha}/`), true)
  equal(
    (await read('uploads')).map((r) => r.attachment.name),
    ['receipt-7.pdf'],
  )
})

test('a file argument cannot name another person’s attachment', async () => {
  let refused = await assertRejects(
    () =>
      call(ctx, 'command', {
        app: 'ledger',
        name: 'receipt_keep',
        args: { file: foreign },
      }),
    Error,
  )
  assertStringIncludes(refused.message, 'keeps no attachment')
})

test('a file argument names an attachment the caller has', async () => {
  let missing = await assertRejects(
    () =>
      call(ctx, 'command', {
        app: 'ledger',
        name: 'receipt_keep',
        args: { file: 'c'.repeat(64) },
      }),
    Error,
  )
  assertStringIncludes(missing.message, 'keeps no attachment')
  let malformed = await assertRejects(
    () =>
      call(ctx, 'command', {
        app: 'ledger',
        name: 'receipt_keep',
        args: { file: 'receipt.pdf' },
      }),
    Error,
  )
  assertStringIncludes(malformed.message, 'file is a file')
})
