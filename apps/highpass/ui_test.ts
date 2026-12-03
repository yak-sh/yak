// The HUD drawn from real rooms in each phase, in linkedom: what a player is
// offered on their turn, and what a friend sees while they wait.
import type { Bundle } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import {
  act,
  type Action,
  replay,
  siteHere,
  type State,
  turnsOf,
} from './rules.ts'
import { route } from './world.ts'
import { type Actions, type Model, paint } from './ui.ts'

let { document, window } = parseHTML(
  '<html><body><div id="hud"></div></body></html>',
)
Object.assign(globalThis, {
  document,
  location: new URL('https://yourname.yaks.app/highpass/'),
})
void window

const ROOM = '0d9b6a52-6f1c-4a51-9c39-2f1d7f0f9a01'
const ME = '00000000-0000-4000-8000-000000000001'
const FRIEND = '00000000-0000-4000-8000-000000000002'
let played = (steps: [string, Action][]): State => {
  let rows: Bundle[] = []
  for (let [seat, action] of steps) {
    rows.push(...act({ room: ROOM, seat }, [ME, FRIEND], rows, action, () => 0))
  }
  return replay(ROOM, turnsOf(rows))
}
let model = (s: State | null, over: Partial<Model> = {}): Model => ({
  screen: s ? 'room' : 'landing',
  canHost: true,
  problem: '',
  s,
  seat: ME,
  host: true,
  here: new Set([ME]),
  invite: 'https://yourname.yaks.app/highpass/room?room=x#invite=y',
  message: '',
  busy: false,
  target: 0,
  lock: false,
  name: 'Mira',
  friends: null,
  invited: new Set(),
  alerts: 'default',
  ...over,
})
let pressed: string[] = []
let actions = new Proxy({}, {
  get: (_, name) => (...args: unknown[]) =>
    pressed.push(`${String(name)} ${JSON.stringify(args)}`),
}) as Actions
let shown = (m: Model) => {
  let root = document.querySelector('#hud') as unknown as HTMLElement
  paint(root, m, actions)
  return root
}
let buttons = (root: HTMLElement) =>
  [...root.querySelectorAll('button')].map((b) => b.textContent!.trim())
let lobby = played([[ME, { kind: 'pick', cls: 'guide', name: 'Mira' }]])
let travel = played([[ME, { kind: 'pick', cls: 'runner', name: 'Jun' }], [ME, {
  kind: 'start',
}]])

test('a host with no room is offered a journey', () => {
  ok(buttons(shown(model(null))).includes('Start a journey'))
  ok(
    !buttons(shown(model(null, { canHost: false }))).includes(
      'Start a journey',
    ),
  )
})

test('the lobby offers the classes nobody holds, the link and setting out', () => {
  let root = shown(model(lobby))
  let all = buttons(root)
  ok(all.some((b) => b.startsWith('Runner')))
  ok(all.some((b) => b.startsWith('GuideMira has it')))
  ok(all.includes('Set out from Lowvale'))
  equal(
    root.querySelector<HTMLInputElement>('.link input')!.value,
    model(lobby).invite,
  )
  root.querySelector<HTMLButtonElement>('.class:not([disabled])')!.click()
  ok(pressed.at(-1)!.startsWith('pick'))
})

test('on my turn I see my Pace roll and can camp or end; a friend waits', () => {
  let root = shown(model(travel))
  equal(root.querySelectorAll('.roll .pip.hit').length, 4)
  ok(root.textContent!.includes('Your turn, Jun'))
  ok(buttons(root).includes('End turn'))
  let theirs = shown(model(travel, { seat: FRIEND, host: false }))
  ok(theirs.textContent!.includes('Jun’s turn'))
  ok(!buttons(theirs).includes('End turn'))
})

test('a fight shows the foes, my skills with their odds, and the last roll', () => {
  let s = travel
  let den = s.world.sites.find((x) =>
    x.kind === 'wolves' &&
    route(s.world, s.heroes[0].at, x.at, 1)!.slice(1, -1).every((p) =>
      !siteHere(s, p)
    )
  )!
  let steps: [string, Action][] = [[ME, {
    kind: 'pick',
    cls: 'runner',
    name: 'Jun',
  }], [ME, { kind: 'start' }]]
  for (let i = 0; i < 20; i++) {
    let now = played(steps)
    if (now.phase === 'fight') break
    let full = route(now.world, now.heroes[0].at, den.at, now.day)!
    steps.push([ME, {
      kind: 'move',
      path: full.slice(0, Math.min(full.length, now.steps + 1)),
    }])
    if (played(steps).phase === 'travel') steps.push([ME, { kind: 'end' }])
  }
  steps.push([ME, { kind: 'skill', skill: 'quick', target: 0 }])
  let fight = played(steps)
  equal(fight.phase, 'fight')
  let root = shown(model(fight))
  equal(root.querySelectorAll('button.foe').length, 2)
  ok(buttons(root).some((b) => b.startsWith('Quick strike') && b.includes('%')))
  ok(root.querySelector('.last-roll .pips'))
})
