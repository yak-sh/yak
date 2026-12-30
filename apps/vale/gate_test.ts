import { test, tick } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { withDom } from './dom_fixture.ts'
import { gateCard } from './gate.ts'

let hero = {
  eid: 'h',
  name: 'Tansy',
  tint: '#444444',
  hair: '#555555',
  skin: '#666666',
  position: null,
}

test('a returning hero on the way in says so at the picker', () =>
  withDom(async (_, main) => {
    let card = gateCard(main)
    card.choose(
      { person: 'p', via: null, name: 'Jeff', signIn: null } as Parameters<
        typeof card.choose
      >[0],
      [hero],
      () => {},
      () => {},
    )
    let shown = () => [
      main.querySelector('[role=status]')?.textContent ?? '',
      main.querySelector('.Hero')!.hasAttribute('disabled'),
    ]
    assertEquals(shown(), ['', false])
    card.entering(true)
    await tick()
    assertEquals(shown(), ['Entering the vale…', true])
    card.entering(false)
    await tick()
    assertEquals(shown(), ['', false])
  }))
