/** Highpass's HUD over the valley, drawn with Preact from the replayed room
 * and the page's own choices. It holds no state: every press is an action
 * the page sends, and every value comes from the props. */
import { h, render } from 'preact'
import type { Friend, Friends } from '@yaks/game/friends'
import {
  actor,
  CLASS_ORDER,
  CLASSES,
  type Cls,
  current,
  DAYS,
  eventOf,
  type Hero,
  isTown,
  type ItemId,
  ITEMS,
  NERVE,
  pipsFor,
  placeName,
  PRICES,
  type Roll,
  siteHere,
  type SkillId,
  SKILLS,
  type State,
  statOf,
} from './rules.ts'
import { siteAt } from './world.ts'
import { HERO_COLORS } from './look.ts'

export type Model = {
  screen: 'landing' | 'room'
  canHost: boolean
  problem: string
  s: State | null
  seat: string
  host: boolean
  here: Set<string>
  invite: string
  message: string
  busy: boolean
  target: number
  lock: boolean
  name: string
  friends: Friends | null
  invited: Set<string>
  alerts: NotificationPermission | 'unsupported'
}
export type Actions = {
  host(): void
  pick(cls: Cls): void
  name(value: string): void
  start(): void
  camp(): void
  end(): void
  event(): void
  buy(item: ItemId): void
  use(item: ItemId, target?: number): void
  skill(id: SkillId): void
  flee(): void
  skip(): void
  target(i: number): void
  lock(): void
  copy(): void
  friends(): void
  invite(f: Friend): void
  alerts(): void
}

let cx = (...names: (string | false | null | undefined)[]) =>
  names.filter(Boolean).join(' ')
let colorOf = (k: number) => HERO_COLORS[k % HERO_COLORS.length]

let Pips = ({ roll, fresh }: { roll: Roll; fresh: boolean }) =>
  h(
    'span',
    { class: cx('pips', fresh && 'fresh'), key: roll.n },
    roll.pips.map((p, i) =>
      h('i', {
        class: cx(
          'pip',
          p ? 'hit' : 'miss',
          i === 0 && roll.locked && 'lock',
          i === roll.pips.length - 1 && roll.helped && 'help',
        ),
        style: `--i:${i}`,
        title: p ? 'landed' : 'missed',
      })
    ),
  )

let Avatar = (
  { hero, on, turn }: { hero: Hero; on?: boolean; turn?: boolean },
) =>
  h(
    'span',
    {
      class: cx(
        'avatar',
        turn && 'turn',
        hero.out && 'out',
        on === false && 'away',
      ),
      style: `--c:${colorOf(hero.k)}`,
      title: on === false ? `${hero.name} is away` : undefined,
    },
    hero.name.slice(0, 1).toUpperCase(),
  )

let Bar = ({ v, tone = 'hp' }: { v: number; tone?: string }) =>
  h(
    'span',
    { class: `bar ${tone}` },
    h('span', { style: `width:${Math.max(0, Math.min(1, v)) * 100}%` }),
  )

let Nerve = ({ n }: { n: number }) =>
  h(
    'span',
    { class: 'nerve', title: `Nerve ${n} of ${NERVE}` },
    Array.from(
      { length: NERVE },
      (_, i) => h('i', { class: i < n ? 'on' : '' }),
    ),
  )

let Snow = ({ day }: { day: number }) =>
  h(
    'span',
    { class: 'snow', title: `Day ${day} of ${DAYS}` },
    Array.from(
      { length: DAYS },
      (_, i) => h('i', { class: i < day ? 'on' : '' }),
    ),
  )

// ---------- landing ----------

let Landing = (m: Model, a: Actions) =>
  h(
    'main',
    { class: 'landing' },
    h(
      'div',
      { class: 'card' },
      h('h1', null, 'Highpass'),
      h(
        'p',
        { class: 'lede' },
        'Mountain couriers carry the season’s last mail over the passes before the snow shuts them. A journey for one to four friends: about an hour together, or a few minutes a day.',
      ),
      m.problem ? h('p', { class: 'problem' }, m.problem) : null,
      m.canHost
        ? h('button', {
          class: 'primary big',
          onClick: a.host,
          disabled: m.busy,
        }, m.busy ? 'Opening the post office…' : 'Start a journey')
        : h(
          'p',
          { class: 'muted' },
          'To play, open the invitation link a friend sent you.',
        ),
      h(
        'ol',
        { class: 'how' },
        h(
          'li',
          null,
          'Start a journey and send the link to up to three friends.',
        ),
        h(
          'li',
          null,
          'Each picks a courier: Guide, Runner, Medic or Tinkerer.',
        ),
        h(
          'li',
          null,
          'Take turns crossing the valley. Every roll lands pip by pip for everyone to see.',
        ),
        h(
          'li',
          null,
          'Reach Cloudhold before the snow does, and face the Whiteout.',
        ),
      ),
    ),
  )

// ---------- lobby ----------

let Lobby = (m: Model, a: Actions, s: State) => {
  let mine = s.heroes.filter((x) => x.seat === m.seat)
  return h(
    'main',
    { class: 'lobby' },
    h(
      'section',
      { class: 'panel' },
      h('h1', null, 'Highpass', h('small', null, 'The Last Sack')),
      h(
        'p',
        { class: 'lede' },
        'Pick a courier. Up to four heroes share one party: friends each take one, or play two yourself.',
      ),
      h('h2', null, 'The party'),
      h(
        'div',
        { class: 'seats' },
        s.heroes.map((x) =>
          h(
            'div',
            { class: cx('seat', x.seat === m.seat && 'mine') },
            h(Avatar, { hero: x, on: m.here.has(x.seat) }),
            h(
              'span',
              null,
              h('b', null, x.name),
              h(
                'small',
                null,
                `${CLASSES[x.cls].title}${x.seat === m.seat ? ' · you' : ''}`,
              ),
            ),
          )
        ),
        Array.from({ length: 4 - s.heroes.length }, () =>
          h(
            'div',
            { class: 'seat open' },
            h('span', { class: 'avatar empty' }, '+'),
            h(
              'span',
              null,
              h('b', null, 'Open'),
              h('small', null, 'Send the link'),
            ),
          )),
      ),
      s.heroes.length < 4 && [
        h('h2', null, mine.length ? 'Add another hero' : 'Your courier'),
        h(
          'label',
          { class: 'name' },
          'Name ',
          h('input', {
            value: m.name,
            maxLength: 16,
            placeholder: 'A name for your courier',
            onInput: (e: Event) => a.name((e.target as HTMLInputElement).value),
          }),
        ),
        h(
          'div',
          { class: 'classes' },
          CLASS_ORDER.map((cls, i) => {
            let d = CLASSES[cls]
            let taken = s.heroes.find((x) => x.cls === cls)
            return h(
              'button',
              {
                class: cx('class', taken && 'taken'),
                disabled: !!taken || m.busy,
                onClick: () => a.pick(cls),
                style: `--c:${HERO_COLORS[i]}`,
              },
              h('b', null, d.title),
              h('small', null, taken ? `${taken.name} has it` : d.blurb),
              h(
                'span',
                { class: 'stats' },
                `Health ${d.hp} · ${
                  (Object.entries(d.stats) as [string, number][]).sort((x, y) =>
                    y[1] - x[1]
                  )[0][0]
                } ${Math.max(...Object.values(d.stats))}`,
              ),
            )
          }),
        ),
      ],
      h(
        'div',
        { class: 'row' },
        h('button', {
          class: 'primary big',
          disabled: !mine.length || m.busy,
          onClick: a.start,
        }, mine.length ? 'Set out from Lowvale' : 'Pick a courier first'),
      ),
    ),
    h(
      'aside',
      { class: 'panel invite' },
      h('h2', null, 'Invite friends'),
      h(
        'p',
        { class: 'muted' },
        'Anyone with this link takes a seat, signed in or not, and comes back to it from the same browser.',
      ),
      m.invite
        ? h(
          'div',
          { class: 'link' },
          h('input', {
            readOnly: true,
            value: m.invite,
            onFocus: (e: Event) => (e.target as HTMLInputElement).select(),
          }),
          h('button', { onClick: a.copy }, 'Copy'),
        )
        : h('p', { class: 'muted' }, 'Ask the host for the invitation link.'),
      h(FriendsList, { m, a }),
      h(AlertsButton, { m, a }),
    ),
  )
}

let FriendsList = ({ m, a }: { m: Model; a: Actions }) => {
  if (!m.invite) return null
  let f = m.friends
  if (!f) {
    return h(
      'button',
      { class: 'quiet', onClick: a.friends },
      'Invite a yaks.app friend',
    )
  }
  if (f.kind === 'signed-out') {
    return h(
      'p',
      { class: 'muted' },
      'Sign in to yaks.app to invite your friends from here.',
    )
  }
  if (f.kind === 'ask') {
    return h(
      'p',
      { class: 'muted' },
      h(
        'a',
        { href: f.allow, target: '_blank' },
        'Let Highpass see your friends',
      ),
      ', then open the list again.',
    )
  }
  if (!f.friends.length) {
    return h(
      'p',
      { class: 'muted' },
      'No yaks.app friends yet. Send the link instead.',
    )
  }
  return h(
    'ul',
    { class: 'friends' },
    f.friends.map((x) =>
      h(
        'li',
        { key: x.person },
        h('img', { src: x.avatar, alt: '' }),
        h(
          'span',
          null,
          h('b', null, x.name),
          h('small', null, x.presence === 'unknown' ? '' : x.presence),
        ),
        h('button', {
          disabled: m.invited.has(x.person),
          onClick: () => a.invite(x),
        }, m.invited.has(x.person) ? 'Invited' : 'Invite'),
      )
    ),
  )
}

let AlertsButton = ({ m, a }: { m: Model; a: Actions }) =>
  m.alerts === 'default'
    ? h(
      'button',
      { class: 'quiet', onClick: a.alerts },
      'Tell me when it’s my turn',
    )
    : m.alerts === 'granted'
    ? h(
      'p',
      { class: 'muted small' },
      'This browser will tell you when it’s your turn.',
    )
    : null

// ---------- the journey ----------

let TopBar = (s: State) =>
  h(
    'header',
    { class: 'top' },
    h(
      'div',
      { class: 'chip title' },
      h('b', null, 'Highpass'),
      h('small', null, `Day ${s.day} of ${DAYS}`),
      h(Snow, { day: s.day }),
    ),
    h(
      'div',
      { class: 'chip purse' },
      h('span', { class: 'stamp' }),
      h('b', null, s.stamps),
      h('small', null, 'stamps'),
      h(Nerve, { n: s.nerve }),
      h(
        'small',
        { class: 'items' },
        (Object.keys(ITEMS) as ItemId[]).filter((i) => s.items[i]).map((i) =>
          `${ITEMS[i].title} ${s.items[i]}`
        ).join(' · '),
      ),
    ),
  )

let Party = (m: Model, s: State) => {
  let turn = current(s)
  return h(
    'aside',
    { class: 'party' },
    s.heroes.map((x) =>
      h(
        'div',
        {
          class: cx('member', x.k === turn && 'turn', x.out && 'out'),
          key: x.k,
        },
        h(Avatar, { hero: x, on: m.here.has(x.seat), turn: x.k === turn }),
        h(
          'div',
          { class: 'who' },
          h('b', null, x.name),
          h('small', null, `${CLASSES[x.cls].title} · Lv ${x.level}`),
          h(Bar, { v: x.hp / x.max }),
          h('small', { class: 'hp' }, `${x.hp}/${x.max}`),
        ),
      )
    ),
  )
}

let latestRoll = (s: State) => [...s.log].reverse().find((l) => l.roll)

let Story = (s: State) => {
  let lines = s.log.slice(-3)
  return h(
    'div',
    { class: 'story' },
    lines.map((l, i) =>
      h('p', {
        key: l.n * 10 + i,
        class: cx(l.tone, i === lines.length - 1 && 'last'),
      }, l.text)
    ),
  )
}

let Journey = (m: Model, a: Actions, s: State) => {
  let turn = current(s)
  let hero = turn >= 0 ? s.heroes[turn] : undefined
  let mine = hero?.seat === m.seat
  return h(
    'div',
    { class: 'journey' },
    TopBar(s),
    Party(m, s),
    h(
      'section',
      { class: 'panel turn' },
      Story(s),
      s.phase === 'fight'
        ? Fight(m, a, s, hero, mine)
        : Travel(m, a, s, hero, mine),
      m.message ? h('p', { class: 'message' }, m.message) : null,
    ),
    s.phase === 'won' || s.phase === 'lost' ? Ending(s) : null,
  )
}

let Waiting = (m: Model, a: Actions, hero?: Hero) =>
  h(
    'div',
    { class: 'waiting' },
    hero
      ? h(
        'p',
        null,
        h(Avatar, { hero, on: m.here.has(hero.seat), turn: true }),
        ` ${hero.name}’s turn${m.here.has(hero.seat) ? '' : ' (away)'}`,
      )
      : null,
    m.host && hero
      ? h(
        'button',
        { class: 'quiet', onClick: a.skip, disabled: m.busy },
        `Move ${hero.name}’s turn on`,
      )
      : null,
  )

let Travel = (
  m: Model,
  a: Actions,
  s: State,
  hero: Hero | undefined,
  mine: boolean,
) => {
  if (!hero) return null
  let fresh = latestRoll(s)?.roll
  let pace = s.pace
  let site = siteHere(s, hero.at)
  let here = siteAt(s.world, hero.at)
  let ev = eventOf(site?.kind)
  let town = isTown(here?.kind)
  return h(
    'div',
    { class: 'travel' },
    h(
      'div',
      { class: 'head' },
      h(Avatar, { hero, turn: true }),
      h(
        'div',
        null,
        h('h2', null, mine ? `Your turn, ${hero.name}` : `${hero.name}’s turn`),
        h(
          'small',
          null,
          `${CLASSES[hero.cls].title} · Pace ${statOf(hero, 'pace')}${
            here ? ` · ${placeName(here.kind)}` : ''
          }`,
        ),
      ),
      pace
        ? h(
          'div',
          { class: 'roll' },
          h(Pips, { roll: pace, fresh: fresh?.n === pace.n }),
          h('b', { class: 'steps' }, s.moved ? 'moved' : `→ ${s.steps}`),
        )
        : null,
    ),
    !mine ? Waiting(m, a, hero) : h(
      'div',
      { class: 'actions' },
      !s.moved
        ? h(
          'p',
          { class: 'hint' },
          `Tap a lit hex to walk up to ${s.steps} steps. Snow costs two.`,
        )
        : null,
      ev
        ? h('button', {
          class: 'primary',
          disabled: m.busy,
          onClick: a.event,
        }, `${ev.what} · ${ev.pips} pips at ${statOf(hero, ev.stat)}%`)
        : null,
      ev ? LockToggle(m, a, s) : null,
      town || here?.kind === 'camp'
        ? h(
          'div',
          { class: 'shop' },
          (Object.keys(PRICES) as ItemId[]).filter((i) =>
            town || i === 'bandage'
          ).map((i) =>
            h('button', {
              disabled: m.busy || s.stamps < PRICES[i],
              onClick: () => a.buy(i),
              title: ITEMS[i].says,
            }, `${ITEMS[i].title} · ${PRICES[i]}`)
          ),
        )
        : null,
      s.items.bandage && hero.hp < hero.max
        ? h('button', {
          disabled: m.busy,
          onClick: () => a.use('bandage', hero.k),
        }, `Bandage ${hero.name} (+6)`)
        : null,
      s.items.tea && s.nerve < NERVE
        ? h(
          'button',
          { disabled: m.busy, onClick: () => a.use('tea') },
          'Share the tea (+1 Nerve)',
        )
        : null,
      h(
        'div',
        { class: 'row' },
        !s.moved
          ? h(
            'button',
            {
              disabled: m.busy,
              onClick: a.camp,
              title: 'Rest instead of walking',
            },
            town || here?.kind === 'camp'
              ? 'Rest by the fire'
              : 'Make camp (+4)',
          )
          : null,
        h('button', {
          class: s.moved ? 'primary' : '',
          disabled: m.busy,
          onClick: a.end,
        }, 'End turn'),
      ),
    ),
  )
}

let LockToggle = (m: Model, a: Actions, s: State) =>
  h(
    'label',
    { class: cx('lock', !s.nerve && 'off') },
    h('input', {
      type: 'checkbox',
      checked: m.lock && s.nerve > 0,
      disabled: !s.nerve,
      onChange: a.lock,
    }),
    ` Lock a pip with Nerve (${s.nerve} left)`,
  )

let Fight = (
  m: Model,
  a: Actions,
  s: State,
  hero: Hero | undefined,
  mine: boolean,
) => {
  let f = s.fight!
  let now = actor(f, s)
  let roll = latestRoll(s)?.roll
  let order = f.order.filter((x) =>
    x.side === 'hero' ? !s.heroes[x.k].out : f.foes[x.i].hp > 0
  )
  let at = Math.max(0, order.indexOf(now!))
  let ahead = [...order.slice(at), ...order.slice(0, at)]
  return h(
    'div',
    { class: 'fight' },
    h(
      'div',
      { class: 'timeline' },
      h('small', null, `Round ${f.round}`),
      ahead.map((x, i) =>
        x.side === 'hero'
          ? h(Avatar, { hero: s.heroes[x.k], turn: i === 0, key: `h${x.k}` })
          : h(
            'span',
            { class: cx('avatar foe', i === 0 && 'turn'), key: `f${x.i}` },
            f.foes[x.i].title.replace(/^(The |Snow |Rime |Toll )/, '').slice(
              0,
              1,
            ),
          )
      ),
    ),
    h(
      'div',
      { class: 'foes' },
      f.foes.map((x) =>
        h(
          'button',
          {
            class: cx(
              'foe',
              x.hp <= 0 && 'down',
              m.target === x.i && 'target',
              x.stun && 'stun',
            ),
            disabled: x.hp <= 0,
            onClick: () => a.target(x.i),
            key: x.i,
          },
          h('b', null, x.title),
          h(Bar, { v: x.hp / x.max, tone: 'foe' }),
          h(
            'small',
            null,
            x.hp > 0 ? `${x.hp}/${x.max}${x.stun ? ' · blinded' : ''}` : 'down',
          ),
        )
      ),
    ),
    roll
      ? h(
        'div',
        { class: 'last-roll' },
        h(
          'small',
          null,
          `${roll.who} · ${roll.what}${
            roll.chance ? ` · ${roll.chance}%` : ''
          }`,
        ),
        h(Pips, { roll, fresh: true }),
        h('span', { class: 'says' }, roll.says),
      )
      : null,
    !hero || !mine ? Waiting(m, a, hero) : h(
      'div',
      { class: 'actions' },
      h(
        'div',
        { class: 'skills' },
        CLASSES[hero.cls].skills.map((id) => {
          let sk = SKILLS[id]
          let pips = pipsFor(s, hero.k, id)
          return h(
            'button',
            {
              class: 'skill',
              disabled: m.busy,
              onClick: () => a.skill(id),
              key: id,
            },
            h('b', null, sk.title),
            h(
              'small',
              null,
              sk.pips
                ? `${pips} pips at ${statOf(hero, sk.stat)}% · ${sk.says}`
                : sk.says,
            ),
          )
        }),
      ),
      LockToggle(m, a, s),
      h(
        'div',
        { class: 'row' },
        s.items.bandage
          ? h('button', {
            disabled: m.busy,
            onClick: () => a.use('bandage', weakest(s)),
          }, `Bandage ${s.heroes[weakest(s)].name}`)
          : null,
        s.items.smoke
          ? h('button', {
            disabled: m.busy,
            onClick: () => a.use('smoke', m.target),
          }, 'Smoke pot')
          : null,
        h(
          'button',
          { class: 'quiet', disabled: m.busy, onClick: a.flee },
          'Flee',
        ),
      ),
    ),
  )
}
let weakest = (s: State) =>
  [...s.fight!.members].sort((x, y) =>
    s.heroes[x].hp / s.heroes[x].max - s.heroes[y].hp / s.heroes[y].max
  )[0]

let Ending = (s: State) =>
  h(
    'div',
    { class: 'ending' },
    h(
      'div',
      { class: 'panel' },
      h(
        'h1',
        null,
        s.phase === 'won'
          ? 'The last sack is delivered'
          : 'The passes are closed',
      ),
      h('p', null, s.log[s.log.length - 1]?.text),
      h(
        'ul',
        null,
        h('li', null, `Day ${Math.min(s.day, DAYS)} of ${DAYS}`),
        h('li', null, `${s.stamps} stamps in the purse`),
        s.heroes.map((x) =>
          h(
            'li',
            { key: x.k },
            `${x.name} the ${CLASSES[x.cls].title}, level ${x.level}`,
          )
        ),
      ),
      h(
        'a',
        { class: 'button primary', href: location.pathname },
        'Back to the post office',
      ),
    ),
  )

export let paint = (root: HTMLElement, m: Model, a: Actions) => {
  let s = m.s
  render(
    m.screen === 'landing' || !s
      ? Landing(m, a)
      : s.phase === 'lobby'
      ? Lobby(m, a, s)
      : Journey(m, a, s),
    root,
  )
}
