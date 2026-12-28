// A hosted tool's refusals: one occurrence per call, grouped into a report of
// what no report has counted, sent until it leaves.
import { equal, ok, test } from '@yaks/testing'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { toolsDoc } from '@yaks/tools'
import { docDoc } from '@yaks/doc'
import { mailDoc } from '@yaks/mail'
import { platformDoc } from '@yaks/platform/vocab'
import { identityEid } from '@yaks/graph/identity'
import { FROM, INTERNAL, NOREPLY } from '@yaks/mail/platform-letter'
import {
  cause,
  countedIn,
  forgotten,
  letter,
  occurrence,
  reportOf,
} from '@yaks/tracker/refusals'
import { hearing, reported } from './refusals.ts'

let vocab = loadVocab(
  [kernelDoc, toolsDoc, docDoc, mailDoc, platformDoc],
  [kernelKeywords],
)
let store = () => graph({ vocab, storage: ram(vocab) })
// Calls, sessions and spaces are entities elsewhere, named by eid.
let [s1, s2, session, shared] = Array.from({ length: 4 }, () => mint())
// A refusal heard at a boundary, as the platform store is sent it.
let heard = (
  tool: string,
  code: string,
  said: string,
  {
    call = mint(),
    at = '2026-11-10T10:00:00.000Z',
    space = s1,
    release = undefined as string | undefined,
    slug = undefined as string | undefined,
  } = {},
) =>
  occurrence(
    { code, said },
    { entity: { eid: call }, $actor: { by: mint(), via: session } },
    tool,
    { space, release, slug },
    at,
    'test version',
  )
let counted = async (g: ReturnType<typeof store>, report: string) =>
  (await g.read(countedIn(report))).length
let doc = async (g: ReturnType<typeof store>, report: string) =>
  (await g.get([report]))[0].doc as { title: string; body: string }

test('a cause keeps the words and loses the values', () => {
  for (
    let [said, kept] of [
      [
        'note: 342 characters, and a note is at most 200',
        'note: <n> characters, and a note is at most <n>',
      ],
      ['no space ada@example.com here', 'no space <email> here'],
      [
        'App rows not found in space checks-t5207. no app rows in it',
        'App <app> not found in space <space>. no app rows in it',
      ],
      [
        'ada@example.com is not a member of checks-t5207.',
        '<email> is not a member of checks-t5207.',
      ],
      [
        'see https://ada.yaks.app/notes?key=1 for it',
        'see <url> for it',
      ],
      [
        'no entity 0b0f6b4e-6a8e-4f44-9c1c-3a1c3a1c3a1c',
        'no entity <id>',
      ],
      [
        'token a1b2c3d4e5f6g7h8i9j0 refused',
        'token <token> refused',
      ],
      [
        'text "a very long thing somebody typed into it" is too long',
        'text "…" is too long',
      ],
      ['`space` is required', '`space` is required'],
      [
        'media."blobHash" must use 1–40 characters, starting with a lowercase ' +
        'letter. Name it "blob_hash".',
        'media."blobHash" must use <n>–<n> characters, starting with a ' +
        'lowercase letter. Name it "blob_hash".',
      ],
      [
        "the app's draft isn't what it wants",
        "the app's draft isn't what it wants",
      ],
      ['  spread\n over   lines ', 'spread over lines'],
    ]
  ) equal(cause(said), kept)
})

test("a domain tool's cause keeps no hostname", () => {
  for (
    let [said, kept] of [
      [
        'ada has no domain dns-step-check-2.yak.sh — domain_attach it, or ' +
        'domain_status with no hostname for the ones it has',
        '<space> has no domain <hostname> — domain_attach it, or ' +
        'domain_status with no hostname for the ones it has',
      ],
      [
        'www.bücher.example is attached to another space on this platform.',
        '<hostname> is attached to another space on this platform.',
      ],
      [
        'shop.example.xn--p1ai cannot send visitors to itself',
        '<hostname> cannot send visitors to itself',
      ],
    ]
  ) equal(cause(said, 'domain_status'), kept)
  equal(
    cause('vocab.json has no doc.title', 'app_deploy'),
    'vocab.json has no doc.title',
  )
})

test('a call heard at two boundaries is one occurrence', async () => {
  let g = store()
  let once = heard('graph_apply', 'Refused', 'no', { call: shared })
  await g.apply([once], { trusted: true })
  await g.apply([heard('graph_apply', 'Refused', 'no', { call: shared })], {
    trusted: true,
  })
  let rows = await g.read('.tool_refusal *')
  equal(rows.length, 1)
  equal(rows[0].entity.eid, identityEid('tool_refusal', [shared]))
  equal(rows[0].tool_refusal, {
    tool: 'graph_apply',
    source: shared,
    space: s1,
    session,
    release: (once.tool_refusal as { release: string }).release,
    at: '2026-11-10T10:00:00.000Z',
  })
  equal(rows[0].refusal, { code: 'Refused' })
})

test("an app's own error is never kept; a tool's refusal is", async () => {
  let kept: unknown[] = []
  let META = {
    apply: (rows: unknown[]) => Promise.resolve(void kept.push(...rows)),
  }
  let ear = hearing({ META } as unknown as Parameters<typeof hearing>[0])
  let call = { entity: { eid: mint() } }
  ear(
    { code: 'app', said: "the app's own code failed to load" },
    call,
    'app_preview',
  )
  ear({ code: 'arguments', said: '`q` is required' }, call, 'graph_query')
  await new Promise((r) => setTimeout(r, 0))
  equal(kept.map((r) => (r as { refusal: { code: string } }).refusal.code), [
    'arguments',
  ])
})

let grouped = store()
await grouped.apply([
  heard('app_new', 'limit', 'a space holds at most 10 apps', {
    at: '2026-11-10T10:05:00.000Z',
  }),
  heard('app_new', 'limit', 'a space holds at most 12 apps', {
    at: '2026-11-10T10:45:00.000Z',
    space: s2,
  }),
  heard('app_new', 'missing', 'no such space', {
    at: '2026-11-10T10:10:00.000Z',
  }),
  heard('graph_query', 'arguments', '`q` is required', {
    at: '2026-11-10T10:20:00.000Z',
  }),
], { trusted: true })
let first = await reported(grouped, '2026-11-10T11:00:00.000Z')

test('a report groups by tool, code and cause, the most first', async () => {
  equal(first, reportOf('2026-11-10T11:00:00.000Z'))
  let { title, body } = await doc(grouped, first!)
  equal(title, 'yaks.app tool refusals: 4 in 3 groups')
  let [, top, ...rest] = body.split('\n\n')
  equal(top.split('\n').slice(0, 3), [
    '2 × app_new · limit',
    'a space holds at most <n> apps',
    'first 2026-11-10T10:05:00.000Z · last 2026-11-10T10:45:00.000Z · ' +
    `2 spaces · 1 sessions · release ${
      (heard('x', 'y', 'z').tool_refusal as { release: string }).release
    }`,
  ])
  equal(rest.filter((group) => group.includes(' × ')).length, 2)
  ok(body.includes(countedIn(first!)))
  ok(body.includes('<id>, <token>, <n> stand for what the caller sent'))
  equal(await counted(grouped, first!), 4)
})

test('a cause counts once whichever space named it, and the group names them', async () => {
  let g = store()
  await g.apply([
    heard('app_new', 'missing', 'jill has no app x', {
      space: s1,
      slug: 'jill',
      at: '2026-11-10T10:00:00.000Z',
    }),
    heard('app_new', 'missing', 'lovedfirst has no app x', {
      space: s2,
      slug: 'lovedfirst',
      at: '2026-11-10T10:01:00.000Z',
    }),
  ], { trusted: true })
  let report = await reported(g, '2026-11-10T11:00:00.000Z')
  let { title, body } = await doc(g, report!)
  equal(title, 'yaks.app tool refusals: 2 in 1 group')
  ok(body.includes('2 × app_new · missing\n<space> has no app x\n'))
  ok(body.includes('named jill, lovedfirst'))
})

let rows = (...b: ReturnType<typeof heard>[]) =>
  b as Parameters<typeof letter>[1]

test('trashed spaces group together regardless of the shape of their slugs', () => {
  let slugs = [
    'crayon-look',
    'operator131905-test',
    'probe-272437',
    'gt-prod-1',
    'trash',
    'space',
    'owner',
  ]
  let refusal = (slug: string, owner = false) =>
    heard(
      'app_files',
      'conflict',
      `${slug} is in the trash — ${owner ? '' : 'ask an owner to call '}` +
        `space_restore(space: '${slug}')${owner ? ' brings it back' : ''}`,
      { space: mint(), slug },
    )
  let { title, body } = letter(
    'r',
    rows(...slugs.map((slug) => refusal(slug)), refusal(slugs[0], true)),
  )
  equal(title, 'yaks.app tool refusals: 8 in 2 groups')
  ok(body.includes(
    '7 × app_files · conflict\n<space> is in the trash — ask an owner to call ' +
      "space_restore(space: '<space>')\n",
  ))
  ok(body.includes(`named ${slugs.join(', ')}`))
  ok(body.includes("space_restore(space: '<space>') brings it back\n"))
})

test('trashed-space normalization preserves the kind of restore advice', () => {
  for (
    let [said, expected] of [
      [
        'probe-272437 is in the trash — space_restore(space: "probe-272437") brings it back whole',
        '<space> is in the trash — space_restore(space: "<space>") brings it back whole',
      ],
      [
        'probe-272437 is in the trash — ask an owner of the space to restore it',
        '<space> is in the trash — ask an owner of the space to restore it',
      ],
      [
        "first-space is in the trash — space_restore(space: 'other-space') brings it back",
        "first-space is in the trash — space_restore(space: 'other-space') brings it back",
      ],
    ]
  ) equal(cause(said), expected)
})

test('the space yak does not take the name of the yak command', () => {
  let { body } = letter(
    'r',
    rows(
      heard('graph_query', 'arguments', 'Use yak admin query yak .x', {
        slug: 'yak',
      }),
    ),
  )
  ok(body.includes('Use yak admin query <space> .x\n'))
})

test('a report does not treat a different Worker version as older than its Store', () => {
  let { body } = letter(
    'r',
    rows(
      heard('command', 'arguments', 'title is required', {
        release: 'gateway',
      }),
      heard('command', 'arguments', 'title is required', {
        release: 'gateway',
      }),
      heard('graph_query', 'Unknown', 'no component called budget', {
        release: 'store',
      }),
    ),
    'store',
  )
  let [, note, first, second] = body.split('\n\n')
  ok(note.includes('version store'))
  ok(note.includes('Other Workers have their own version IDs'))
  ok(first.startsWith('2 × command') && first.includes('release gateway'))
  ok(second.startsWith('1 × graph_query') && second.includes('release store'))
  ok(!body.includes('Only releases before'))
})

test('the same firing again writes no second report', async () => {
  equal(await reported(grouped, '2026-11-10T11:00:00.000Z'), first)
  equal((await grouped.read('.refusal_report')).length, 1)
})

test('a late arrival goes in the next report and nothing is counted twice', async () => {
  await grouped.apply([
    heard('app_new', 'missing', 'no such space', {
      at: '2026-11-10T10:59:00.000Z',
    }),
  ], { trusted: true })
  let next = await reported(grouped, '2026-11-10T12:00:00.000Z')
  ok(next && next != first)
  equal(await counted(grouped, next!), 1)
  equal(await counted(grouped, first!), 4)
  equal(
    (await doc(grouped, next!)).title,
    'yaks.app tool refusals: 1 in 1 group',
  )
})

test('an hour with nothing to count writes and sends nothing', async () => {
  let g = store()
  equal(await reported(g, '2026-11-10T11:00:00.000Z'), null)
  await g.apply([heard('a', 'b', 'c')], { trusted: true })
  await reported(g, '2026-11-10T11:00:00.000Z')
  equal(await reported(g, '2026-11-10T12:00:00.000Z'), null)
  equal((await g.read('.refusal_report')).length, 1)
})

let crowded = store()
await crowded.apply(
  Array.from({ length: 5 }, () => heard('a', 'b', 'c')),
  { trusted: true },
)

test('a report counts at most its most, and the rest wait', async () => {
  let one = await reported(crowded, '2026-11-10T11:00:00.000Z', 3)
  let two = await reported(crowded, '2026-11-10T12:00:00.000Z', 3)
  equal([await counted(crowded, one!), await counted(crowded, two!)], [3, 2])
})

// Occurrences a month and more old: counted in a letter that left, in one
// still waiting on the mail, and in none yet; and one refused this week.
let kept = store()
let old = { at: '2026-10-01T10:00:00.000Z' }
let aged = heard('a', 'b', 'c', old),
  recent = heard('a', 'b', 'c', {
    at: '2026-11-05T10:00:00.000Z',
  })
await kept.apply([aged, recent], { trusted: true })
let left = await reported(kept, '2026-11-05T11:00:00.000Z')
await kept.apply([{
  entity: { eid: left! },
  delivered: { at: '2026-11-05T11:01:00.000Z' },
}], {
  trusted: true,
})
let waiting = heard('a', 'b', 'c', old), uncounted = heard('a', 'b', 'c', old)
await kept.apply([waiting], { trusted: true })
await reported(kept, '2026-11-05T12:00:00.000Z')
await kept.apply([uncounted], { trusted: true })
let forgot = await forgotten(kept, '2026-11-10T12:00:00.000Z')

test('a month after it was refused, an occurrence a delivered letter counted is trashed', async () => {
  equal(forgot, 1)
  let eids = (b: { entity: { eid: string } }[]) => b.map((r) => r.entity.eid)
  equal((await kept.get([aged.entity.eid]))[0].tombstone, {})
  equal(
    (await kept.storage.trash!([aged.entity.eid]))[0].bundles.some((b) =>
      b.entity.eid == aged.entity.eid
    ),
    true,
  )
  equal(
    eids(await kept.read('.tool_refusal')).sort(),
    eids([recent, waiting, uncounted]).sort(),
  )
  equal((await doc(kept, left!)).title, 'yaks.app tool refusals: 2 in 1 group')
})

test('a report is its own letter to Shep at the internal address, for the pool to send', async () => {
  let [row] = await grouped.get([first!])
  let to = (row.deliver as { to: string }).to
  equal((await grouped.get([to]))[0].email, { address: INTERNAL })
  equal((row.mail as { from: string }).from, FROM)
  equal((row.mail as { reply_address: string }).reply_address, NOREPLY)
  equal(
    (row.doc as { title: string }).title,
    'yaks.app tool refusals: 4 in 3 groups',
  )
  equal(row.delivered, undefined)
})
