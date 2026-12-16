import { type Bundle, mint } from '@yaks/graph'
import { draftEid } from '@yaks/draft'
import { idOf } from '@yaks/platform/listing'
import { appRolesOf } from '@yaks/platform/people-rows'
import { managePath } from '@yaks/platform/routes'
import { equal, test, throws } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import {
  accepted,
  connector,
  kernel,
  type Person,
  pressPeople,
  reviewed,
  txt,
  unique,
  vocabFile,
} from './probe.ts'

let k = await kernel()
let owner = await k.account()
let first = await k.account()
let second = await k.account()
let editor = await k.account()
let op = connector(k, owner.cookie)
let app = 'coaching'
let publication = unique(app)
let made = await op.answer('app_new', {
  slug: app,
  title: 'Coaching',
  access: 'private',
})
let host = new URL(String(made.value?.url)).host
let ref = (target: string) => ({ type: 'string', ref: target, death: 'keep' })
await op.tool('app_files', {
  app,
  files: [
    { path: 'index.html', content: '<h1>Coaching</h1>' },
    {
      path: 'vocab.json',
      content: vocabFile({
        team: { coach: ref('entity') },
        player: { team: ref('team'), name: txt },
        practice: { team: ref('team'), name: txt },
        role: { name: txt },
      }),
    },
  ],
})
await op.tool('app_deploy', { app })
let roles = [
  {
    name: 'coach',
    title: 'Coach',
    level: 'editor',
    abilities: [
      ...['team.coach', 'player.team.team.coach', 'practice.team.team.coach']
        .flatMap((path) =>
          ['read', 'write'].map((act) => ({ act, query: `.${path}=me` }))
        ),
      { act: 'read', query: '.entity.eid=me' },
    ],
  },
  {
    name: 'scheduler',
    title: 'Scheduler',
    level: 'editor',
    reviewer: 'operator',
    abilities: ['read', 'write'].map((act) => ({ act, query: '.practice' })),
  },
]
for (let role of roles) await op.tool('role_set', { app, ...role })
let [teamA, teamB, playerA, playerB, practiceB] = Array.from(
  { length: 5 },
  mint,
)
let row = (
  eid: string,
  name: string,
  value: Record<string, string>,
): Bundle => ({
  entity: { eid },
  [name]: value,
})
await op.tool('graph_apply', {
  app,
  entities: [
    row(teamA, 'team', { coach: first.person }),
    row(teamB, 'team', { coach: second.person }),
    row(playerA, 'player', { team: teamA, name: 'A player' }),
    row(playerB, 'player', { team: teamB, name: 'B player' }),
    row(practiceB, 'practice', { team: teamB, name: 'B practice' }),
  ],
})
let space = owner.email.split('@')[0]
await op.tool('member_add', {
  app,
  email: first.email,
  roles: ['coach', 'scheduler'],
})
await accepted(k, first.email, first.cookie)
await op.tool('member_add', { email: second.email, role: 'editor' })
await accepted(k, second.email, second.cookie)
await op.tool('member_roles', { app, email: second.email, roles: ['coach'] })
await op.tool('member_add', { app, email: editor.email, role: 'editor' })
await accepted(k, editor.email, editor.cookie)
type Reader = Pick<Person, 'cookie'>
let at = (person: Reader, path: string, init?: RequestInit) =>
  k.at(host, `/${app}/api/${path}`, {
    ...init,
    headers: { cookie: person.cookie, ...init?.headers },
  })
let read = async (person: Reader, query: string, live = false) => {
  let res = await at(
    person,
    `query?live=${Number(live)}&q=${encodeURIComponent(query)}`,
  )
  if (!res.ok) throw new Error(await res.text())
  return (await res.json() as Bundle[]).map((b) => b.entity.eid).sort()
}
let apply = async (person: Reader, ...rows: Bundle[]) => {
  let res = await at(person, 'apply', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rows),
  })
  await res.body?.cancel()
  return res.status
}
let line = '.player|.practice'
test('the coaching app reads the union and retains built-in app editor access', async () => {
  equal(await read(first, line), [playerA, practiceB].sort())
  equal(await read(first, line, true), [playerA, practiceB].sort())
  equal(await read(second, line), [playerB, practiceB].sort())
  equal(await read(editor, line), [playerA, playerB, practiceB].sort())
  equal(await read(first, '.team.coach=me'), [teamA])
  let who = await (await at(first, 'who')).json()
  equal(who.role, 'editor')
  equal(who.roles.sort(), ['coach', 'scheduler'])
  let scopedTrash = await at(first, 'trash')
  equal(scopedTrash.status, 404)
  await scopedTrash.body?.cancel()
  let editorTrash = await at(editor, 'trash')
  equal(editorTrash.status, 200)
  await editorTrash.body?.cancel()
})

test('coaching writes match any write ability both before and after the batch', async () => {
  equal(
    await apply(
      first,
      row(playerA, 'player', { name: 'Coached' }),
      row(practiceB, 'practice', { name: 'Scheduled' }),
    ),
    200,
  )
  equal(await apply(first, row(playerA, 'player', { team: teamB })), 403)
  equal(await apply(first, row(playerB, 'player', { team: teamA })), 403)
  equal(await read(first, line), [playerA, practiceB].sort())
  equal(await apply(editor, row(playerB, 'player', { name: 'Edited' })), 200)
})

test('scoped app editors keep their drafts and app edits still need the app ability', async () => {
  let place = 'copy:coaching.title'
  let eid = draftEid(first.person, place)
  let writer = mint()
  let drafted = (text: string, order: number): Bundle => ({
    entity: { eid },
    draft: { by: first.person, place, text },
    typed: { over: order == 1 ? '' : 'Coaching notes', writer, order },
  })
  equal(await apply(first, drafted('Coaching notes', 1)), 200)
  let contents = async (person: Reader) => {
    let response = await at(
      person,
      `query?live=1&q=${encodeURIComponent('.draft')}`,
    )
    equal(response.status, 200)
    let rows = await response.json() as {
      draft: {
        by: Parameters<typeof idOf>[0]
        place: string
        text: string
        rev: number
      }
    }[]
    return rows.map(({ draft }) => ({ ...draft, by: idOf(draft.by) }))
  }
  equal(await contents(first), [{
    by: first.person,
    place,
    text: 'Coaching notes',
    rev: 1,
  }])
  equal(await contents(second), [])
  equal(await apply(second, drafted('Another editor’s notes', 2)), 403)
  equal(
    await apply(first, {
      ...drafted('Private notes', 2),
      player: { team: teamB, name: 'Outside coaching scope' },
    }),
    403,
  )
  equal(await contents(first), [{
    by: first.person,
    place,
    text: 'Coaching notes',
    rev: 1,
  }])
})

test('composed graph tools use the same app role as the app page', async () => {
  let guests = connector(k, first.cookie), members = connector(k, second.cookie)
  let listed = async (agent: typeof guests) =>
    (await agent.answer('graph_query', { query: line })).rows.map((row) =>
      row.entity.eid
    ).sort()
  equal(await listed(guests), [playerA, practiceB].sort())
  equal(await listed(members), [playerB, practiceB].sort())
  let change = (person: typeof guests, eid: string, name: string) =>
    person.tool('graph_apply', { entities: [row(eid, 'player', { name })] })
  await change(guests, playerA, 'Plays for A')
  await throws(() => change(guests, playerB, 'Plays for A'), 'may not write')
  let [player] = (await op.answer('graph_query', {
    app,
    query: `.entity.eid=${playerA}`,
  })).rows
  equal((player.player as { name: string }).name, 'Plays for A')
})

test('installing the coaching app copies its role definitions without the source grants', async () => {
  await op.tool('app_publish', { app, name: publication, demo: false })
  await reviewed(k, publication)
  await op.tool('app_install', { name: publication, as: 'coaching-copy' })
  let copy = JSON.parse(await op.tool('app_roles', { app: 'coaching-copy' }))
  equal(
    copy.definitions.filter((b: Bundle) => b.app_role).map((b: Bundle) =>
      b.app_role
    )
      .sort((a: { name: string }, b: { name: string }) =>
        a.name.localeCompare(b.name)
      ),
    [
      { name: 'coach', level: 'editor' },
      { name: 'scheduler', level: 'editor' },
    ],
  )
  equal(copy.definitions.filter((b: Bundle) => b.app_ability).length, 9)
  equal(copy.holders, [])
})

test('the People page saves roles and can restore a removed assignment', async () => {
  let pick = (roles: string) =>
    pressPeople(k, owner, space, 'memberRoles', {
      app,
      email: first.email,
      roles,
    })
  equal(await pick('coach'), { status: 200, said: 'Saved roles.' })
  equal(await read(first, line), [playerA])
  equal(await pick('coach,scheduler'), { status: 200, said: 'Saved roles.' })
  equal(await read(first, line), [playerA, practiceB].sort())
})

test('People renders the app roles that are available on first paint', async () => {
  let page = await k.at('yaks.app', managePath('people', space), {
    headers: { cookie: owner.cookie },
  })
  equal(page.status, 200)
  let { document } = parseHTML(await page.text())
  let data = document.querySelector('script[data-page-graph]')?.textContent
  let { rows } = JSON.parse(data!) as { rows: Bundle[] }
  let roles = appRolesOf(rows).filter((role) => role.app == made.value?.eid)
  equal(roles.map((role) => role.title).sort(), ['Coach', 'Scheduler'])
  equal(
    roles.find((role) => role.name == 'scheduler')?.reviewer,
    'The space’s Operator',
  )
})

test('retiring a role takes away its abilities while keeping other grants', async () => {
  let changed = await op.answer('role_set', { app, ...roles[1] })
  let holders = changed.value?.holders as { person: string; counts: unknown }[]
  equal(holders.map(({ person }) => person), [first.person])
  let listed = await op.answer('app_roles', { app })
  let definition = (listed.value?.definitions as Bundle[]).find((b) =>
    (b.app_role as { name: string } | undefined)?.name == 'scheduler'
  )!
  equal(await apply(editor, { entity: definition.entity, $delete: true }), 403)
  let removed = await op.answer('role_remove', { app, name: 'scheduler' })
  equal(
    (removed.value?.holders as { role: string }[]).map(({ role }) => role),
    ['scheduler'],
  )
  let standing = await op.answer('app_roles', { app })
  equal(standing.value?.removed, ['scheduler'])
  equal(await read(first, line), [playerA])
  equal(await read(editor, line), [playerA, playerB, practiceB].sort())
})
