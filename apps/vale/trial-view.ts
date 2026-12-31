import { h, render } from 'preact'
import { Body, Button, Section, Surface } from '@yaks/ui'
import { ABILITIES } from './abilities.ts'
import { byKey } from './panel.ts'
import { SKILLS } from './skills.ts'
import type { Outcome } from './trial-play.ts'
import {
  available,
  coachOf,
  type Match,
  NO_TRIALS,
  rematchOf,
  type Trial,
  TRIALS,
  won,
} from './trials.ts'
import type { Sheet } from './play.ts'

let names = (t: Trial) =>
  t.pair.map((id) => ABILITIES[id]?.name ?? id).join(' / ')
let words = (text: string) => h(Body, {}, h(Body.Paragraph, {}, text))
let act = (text: string, onClick: () => void) => h(Button, { onClick }, text)

export let offers = (s: Sheet, start: (m: Match) => void) => {
  let wins = s.trials ?? NO_TRIALS
  return h(
    Section,
    {},
    h(Section.Title, {}, 'Pack trials'),
    h(
      Section.Sub,
      {},
      'Borrow a weapon and two moves. Practice earns no loot or experience.',
    ),
    TRIALS.filter(available).map((t) => {
      let loan = won(wins, t, 'first'), master = won(wins, t, 'borrow')
      return h(
        Section,
        { key: t.id },
        h(Section.Title, {}, t.title),
        h(Section.Sub, {}, `${names(t)} · Next: ${SKILLS[t.skill].name}`),
        words(`${t.teach} ${t.change}`),
        act(
          loan ? 'Replay first pack' : 'Fight first pack',
          () => start({ trial: t, round: 'first' }),
        ),
        loan &&
          act(
            master ? 'Replay flankers' : 'Borrow skill',
            () => start({ trial: t, round: 'borrow' }),
          ),
        !!rematchOf(wins, t) &&
          act(
            won(wins, t, 'rematch') ? 'Replay mixed pack' : 'Fight mixed pack',
            () => start({ trial: t, round: 'rematch' }),
          ),
      )
    }),
  )
}

export let lesson = (
  s: Sheet,
  outcome: Outcome | null | undefined,
  rack: boolean,
  start: (m: Match) => void,
  pick: (skill: string) => void,
) => {
  let wins = s.trials ?? NO_TRIALS
  let t = outcome?.match.trial ?? coachOf(wins)
  if (!t) return null
  let clear = outcome?.result == 'clear'
  let mixed = outcome?.match.round == 'rematch'
  if (mixed) t = rematchOf(wins, t) ?? t
  let cleared = won(wins, t, 'first'), mastered = won(wins, t, 'borrow')
  let retry = outcome && !clear && outcome.result != 'left'
  let different = TRIALS.find((other) =>
    other != t && available(other) && !won(wins, other, 'rematch')
  )
  return h(
    Section,
    { class: 'Board_Trial' },
    h(Section.Title, {}, 'Pack trials'),
    outcome && words(
      clear
        ? outcome.match.round == 'rematch'
          ? 'Mixed pack cleared. Try another weapon at the rack, or take your moves into the vale.'
          : outcome.match.round == 'borrow'
          ? 'Flankers mastered.'
          : 'First pack cleared.'
        : outcome.result == 'faint'
        ? 'The pack got through. Try again with full health.'
        : outcome.result == 'missed'
        ? 'The pack fell, but the technique did not land. Try the two moves together.'
        : 'Practice ended. Your gear and skills are unchanged.',
    ),
    !(mixed && clear) && (cleared || clear) && words(
      mastered
        ? `Keep ${
          SKILLS[t.skill].name
        } by spending a point, or try the mixed pack with a different weapon.`
        : `Next: borrow ${SKILLS[t.skill].name} against flankers. ${t.change}`,
    ),
    rack && outcome && retry && act('Retry pack', () => start(outcome.match)),
    rack && cleared && !mastered &&
      (!outcome || outcome.match.round == 'first') &&
      act('Borrow skill', () => start({ trial: t, round: 'borrow' })),
    mastered && !s.learned.includes(t.skill) &&
      act(`View ${SKILLS[t.skill].name}`, () => pick(t.skill)),
    rack && mastered && different &&
      act(
        `Rematch with ${names(different)}`,
        () => start({ trial: different, round: 'rematch' }),
      ),
    !rack && words('Return to a village fire to try another pack.'),
  )
}

export let coach = (host: HTMLElement, leave: () => void) => {
  let root = host.ownerDocument.createElement('section')
  root.className = 'Trial_Hud'
  host.append(root)
  let key = ''
  return (m: Match | undefined, taught = false) => {
    let next = m ? `${m.trial.id}:${m.round}:${taught}` : ''
    if (next == key) return
    key = next
    render(
      m
        ? h(
          Surface.Raised,
          { class: 'Trial_Coach' },
          h(
            Section.Title,
            {},
            m.round == 'first'
              ? 'First pack'
              : m.round == 'borrow'
              ? 'Flankers'
              : 'Mixed rematch',
          ),
          words(
            `${ABILITIES[m.trial.pair[0]].name}${byKey('Digit1')} · ${
              ABILITIES[m.trial.pair[1]].name
            }${byKey('Digit2')}`,
          ),
          words(
            taught
              ? 'Technique landed. Finish the pack.'
              : m.round == 'first'
              ? m.trial.teach
              : m.trial.change,
          ),
          words(
            m.round == 'first'
              ? 'Land the two-move technique, then clear the pack.'
              : m.round == 'borrow'
              ? 'Hit two foes with the follow-up, then clear the pack.'
              : 'Clear the wolves and the boar.',
          ),
          act('Leave practice', leave),
        )
        : null,
      root,
    )
  }
}
