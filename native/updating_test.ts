import { cleanup, equal, test } from '@yaks/testing'
import { type Client, client } from '@yaks/client'
import type { Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { actionWords } from '@yaks/inbox/actions-browser'
import { offerWords } from '@yaks/dashboard/offer-rows'
import { sideWords } from '@yaks/dashboard/side-rows'
import { type Update, updateRows } from '@yaks/dashboard/update-rows'
import { updateWords } from '@yaks/dashboard/vocab'
import type { Node, Run } from '@yaks/native/paint'
import { chatPath } from '@yaks/platform/routes'
import { updating } from './updating.ts'

let ADA = 'person-ada'
let home = {
  eid: 'space-home',
  slug: 'home',
  title: 'Home',
  operator: 'Elihu',
}
let club = { eid: 'space-club', slug: 'club', title: 'Club', operator: 'Iris' }

let update = (eid: string, day: string, more: Partial<Update> = {}) => ({
  eid,
  at: `2026-11-${day}T00:00:00Z`,
  needs: false,
  unread: false,
  dismissed: false,
  words: `Said ${eid}`,
  subject: eid,
  ...more,
})

let settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r))
}

let kids = (n: Node | Run): (Node | Run)[] =>
  typeof n == 'string'
    ? []
    : n.kind == 'box' || n.kind == 'dialog'
    ? n.children
    : n.kind == 'text'
    ? n.runs
    : []
let words = (n: Node | Run): string =>
  typeof n == 'string' ? n : kids(n).map(words).join(' ')
let all = (n: Node | Run | null): Exclude<Node | Run, string>[] =>
  n && typeof n != 'string' ? [n, ...kids(n).flatMap(all)] : []
let press = (n: Node | null, label: string) => {
  let found = all(n).findLast((k) =>
    'press' in k && k.press && words(k).trim() == label
  ) as { press: () => void } | undefined
  if (!found) throw new Error(`Nothing to press says ${label}`)
  found.press()
}

// What two spaces hold, as the phone lists it: a question in the club and a
// notice at home.
let listed = async () => {
  let graph = client(
    loadVocab([updateWords, offerWords, sideWords, ...actionWords]),
  )
  let sent: Bundle[] = []
  let took = graph.mutate.bind(graph)
  graph.mutate = ((bundles: Bundle[]) => {
    sent.push(...bundles.filter((b) => b.inboxAction))
    return took(bundles)
  }) as Client['mutate']
  took([
    ...updateRows(ADA, home.eid, [
      update('notice', '05', { unread: true, from: { chat: 'c1' } }),
    ]),
    ...updateRows(ADA, club.eid, [
      update('question', '01', {
        needs: true,
        choices: [{ label: 'Friday' }, { label: 'Sunday' }],
      }),
    ]),
  ])
  let went: unknown[] = []
  let held = updating({
    person: ADA,
    spaces: [home, club],
    apex: 'yaks.app',
    graph,
    look: { tags: {}, classes: {} },
    open: (href, space) => went.push([href, space.slug]),
    pressed: () => {},
    fell: (e) => {
      throw e
    },
  })
  cleanup(held.close)
  for (let r of held.now().rows) r.node()
  await settle()
  return { graph, took, sent, went, held, rows: () => held.now().rows }
}

test('every space’s updates are one list, what needs the person first, each naming its space', async () => {
  let { rows } = await listed()
  equal(rows().map((r) => r.eid), ['question', 'notice'])
  let said = rows().map((r) => words(r.node()!))
  equal(
    said.map((s) => [s.includes('Club · Iris'), s.includes('Home · Elihu')]),
    [
      [true, false],
      [false, true],
    ],
  )
})

test('an answer pressed goes to the update’s own space and shows at once, repainting no other card', async () => {
  let { rows, sent } = await listed()
  let [question, notice] = rows()
  let painted = 0
  notice.on(() => painted++)
  press(question.node(), 'Friday')
  await settle()
  equal(sent.map((b) => b.inboxAction), [{
    kind: 'choose',
    space: club.eid,
    target: 'question',
    answer: 'Friday',
  }])
  equal(words(question.node()!).includes('Answer sent'), true)
  equal(painted, 0)
})

test('a link in a card opens in that card’s space', async () => {
  let { rows, went } = await listed()
  press(rows()[1].node(), 'See the chat')
  equal(went, [[chatPath('home', 'c1'), 'home']])
})

test('a card keeps its row and what was typed in it as other updates come', async () => {
  let { rows, took } = await listed()
  let [, notice] = rows()
  let box = () => {
    let found = all(notice.node()).find((n) => n.kind == 'field')
    if (found?.kind != 'field') throw new Error('No box to write in')
    return found
  }
  box().type('Which day?')
  took(updateRows(ADA, club.eid, [
    update('question', '01', { needs: true }),
    update('newer', '09'),
  ]))
  await settle()
  equal(rows().map((r) => r.eid), ['question', 'newer', 'notice'])
  equal(rows()[2] == notice, true)
  equal(box().value, 'Which day?')
})

test('reading the list reads each space with something new, which stays marked', async () => {
  let { held, sent, rows, took } = await listed()
  held.read()
  equal(sent.map((b) => (b.inboxAction as { kind: string; space: string })), [
    { kind: 'seen', space: home.eid, target: home.eid, answer: '' },
  ])
  took(updateRows(ADA, home.eid, [update('notice', '05')]))
  await settle()
  equal(words(rows()[1].node()!).includes('New'), true)
})

test('a notification finds its card by the update or by what the update is about', async () => {
  let { rows, took } = await listed()
  took(updateRows(ADA, home.eid, [update('notice', '05', { about: 'app-1' })]))
  await settle()
  let found = (eid: string) => rows().find((r) => r.is(eid))?.eid
  equal(['question', 'app-1', 'gone'].map(found), [
    'question',
    'notice',
    undefined,
  ])
})
