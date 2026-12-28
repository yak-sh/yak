// What yak-upkeep has the kernel do for the directory's letters, trials, push
// receipts and replays, each through the worker, the store's door and the
// kernel's entrypoint. Every provider here is stood in for.
import { stub } from '@std/testing/mock'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { r2RawObjects } from '@yaks/platform/bucket'
import { targetEid } from '@yaks/push'
import { line } from '@yaks/query'
import { type Chunk, keyOf, rowsOf } from '@yaks/replay'
import { KERNEL } from '@yaks/store/meta'
import { equal, ok, test } from '@yaks/testing'
import { seed, unique } from '../probe.ts'
import { letters } from '../../../packages/cloudflare-mail/testing.ts'
import { meta } from '../speaks.ts'
import { staffed } from '../staff-probe.ts'

let DAY = 86_400_000
let ago = (ms: number) => new Date(Date.now() - ms).toISOString()

let heard: string[] = []
let k = await staffed(
  { ANTHROPIC_API_KEY: 'a-key' },
  undefined,
  (effect) => void heard.push(effect),
)
let at = meta(k.env)
let read = (q: Parameters<typeof at.query>[0]) =>
  at.query(q, { trusted: true, live: true })
let write = async (...rows: Bundle[]) => {
  await at.apply(rows, KERNEL)
  await k.settled()
}
// Answers what is asked of `host`; all else goes where it went.
let standing = (host: string, answer: (r: Request) => Promise<Response>) => {
  let real = globalThis.fetch
  return stub(globalThis, 'fetch', (input, init) => {
    let r = new Request(input, init)
    return new URL(r.url).host == host ? answer(r) : real(r)
  })
}
let slug = unique('upkept')
let ann = await seed(k, [{ slug, apps: [] }])
let space = ann.eids[slug]
let bo = await k.account(), cy = await k.account()

test('yak-upkeep has a member letter proved to one address, then sent once to each member', async () => {
  let eid = mint(), subject = unique('News')
  await write(
    { entity: { eid: cy.person }, unsubscribed: { at: ago(0) } },
    {
      entity: { eid },
      member_letter: { preview: 'What is new' },
      doc: { title: subject, body: 'Hi {name}' },
    },
  )
  let got = () =>
    [ann, bo, cy].map(({ email }) =>
      letters(k, email).filter((l) => l.subject == subject).length
    )
  equal(got(), [0, 0, 0])
  await write({
    entity: { eid },
    member_letter_proof: { to: ann.email, at: ago(0) },
  })
  ok(heard.includes('member_letter_prove'))
  equal(got(), [1, 0, 0])
  await write({ entity: { eid }, member_letter_sent: { at: ago(0) } })
  ok(heard.includes('member_letter_send'))
  equal(got(), [2, 1, 0])
})

test("yak-upkeep has an outreach trial's batch sent once, and its letters read back", async () => {
  let sent: { custom_id: string }[][] = []
  using _ = standing('api.anthropic.com', async (r) => {
    let { pathname } = new URL(r.url)
    if (r.method == 'POST') {
      sent.push((await r.json()).requests)
      return Response.json({ id: 'b1' })
    }
    if (!pathname.endsWith('/results')) {
      return Response.json({ id: 'b1', processing_status: 'ended' })
    }
    return new Response(
      sent[0].map(({ custom_id }) =>
        JSON.stringify({
          custom_id,
          result: {
            type: 'succeeded',
            message: {
              content: [{ type: 'text', text: 'Subject: Hello\n\nA draft.' }],
              usage: { input_tokens: 1000, output_tokens: 1000 },
            },
          },
        })
      ).join('\n'),
    )
  })
  let trial = mint()
  await write({
    entity: { eid: trial },
    outreach_trial: {
      changelog: 'I can text you now.',
      provider: 'anthropic',
      model: 'claude-opus-5-6',
    },
  })
  ok(heard.includes('outreach_write'))
  equal(sent.length, 1)
  ok(sent[0].some((one) => one.custom_id == space))
  let row = async () => (await read(line`.entity.eid=${trial}&*`))[0]
  let made = await row()
  equal((made.outreach_batch as Comp).id, 'b1')
  ok((made.wake as Comp).at)
  equal(made.outreach_written ?? null, null)
  await write({ entity: { eid: trial }, fired: { at: ago(0) } })
  ok(heard.includes('outreach_read'))
  equal(((await row()).outreach_written as Comp).letters, sent[0].length)
  let [letter] = await read(
    line`.outreach_letter.trial=${trial}&.outreach_letter.space=${space}&*`,
  )
  equal(letter.doc, { title: 'Hello', body: 'A draft.' })
  equal(sent.length, 1)
})

test("yak-upkeep has a phone's receipt read, and its loss kept and told", async () => {
  let asked: string[][] = []
  using _ = standing('exp.host', async (r) => {
    let { ids } = await r.json()
    asked.push(ids)
    return Response.json({
      data: Object.fromEntries(ids.map((id: string) => [id, {
        status: 'error',
        message: 'gone',
        details: { error: 'DeviceNotRegistered' },
      }])),
    })
  })
  let token = `ExponentPushToken[${mint()}]`
  let phone = targetEid({ token }), ticket = mint(), early = mint()
  let owed = (eid: string, id: string, when: string) => ({
    entity: { eid },
    push_ticket: { person: ann.person, sender: space, token, id, at: when },
  })
  await write(
    { entity: { eid: phone }, push_device: { person: ann.person, token } },
    owed(ticket, 'r1', ago(DAY / 24)),
    owed(early, 'r2', ago(0)),
  )
  ok(heard.includes('push_receipts'))
  // One Expo took a moment ago is not asked about yet.
  equal(asked, [['r1']])
  let left = await read(line`.push_ticket&.push_ticket.person=${ann.person}`)
  equal(left.map((b) => b.entity.eid), [early])
  let [lost] = await read(line`.entity.eid=${phone}&*`)
  equal(lost.push_device ?? null, null)
  equal((lost.push_loss as Comp).status, 410)
  equal(
    letters(k, ann.email).filter((l) =>
      l.subject == 'Notifications stopped on one phone'
    ).length,
    1,
  )
})

test('yak-upkeep has page views forgotten 90 days on, with their clicks and events', async () => {
  let blobs = r2RawObjects(k.env.BLOBS)
  let view = async (days: number) => {
    let when = Date.now() - days * DAY
    let chunk: Chunk = {
      session: mint(),
      view: mint(),
      seq: 0,
      path: '/pricing',
      at: when,
      width: 1280,
      height: 800,
      page: 2400,
      depth: 0.5,
      clicks: [{ n: 0, x: 640, y: 300 }],
      events: [{ timestamp: when }],
    }
    await blobs.put(keyOf(chunk), new Uint8Array([1]))
    let rows = rowsOf(chunk)
    await at.apply(rows, KERNEL)
    let eids = rows.map((r) => r.entity.eid)
    return async () => [
      (await read(line`.entity.eid=${eids}`)).length,
      await blobs.has(keyOf(chunk)),
    ]
  }
  let old = await view(91), recent = await view(89)
  equal([await old(), await recent()], [[2, true], [2, true]])
  let [sweep] = await read(line`.sweep.kind=${'replays'}&.wake`)
  await write({
    entity: { eid: sweep.entity.eid },
    fired: { at: new Date().toISOString() },
  })
  ok(heard.includes('forget_replays'))
  equal([await old(), await recent()], [[0, false], [2, true]])
})
