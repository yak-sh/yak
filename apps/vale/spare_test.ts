// A draft's visit is for looking, so nothing hurts its hero.
import { install, world } from './fight_fixture.ts'

let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
install()

Deno.test('a bite hurts a player, and not the hero of a draft visit', () => {
  let hurt = (visit: boolean) => {
    let w = world({ a: [128, 128] }, { f: [128, 128.8] }, [], { gear: {} })
    if (visit) w.spare('a')
    w.step('a')
    w.set('f', { hunt: { player: 'a', bite: w.now() + 50 } })
    let seen = w.step('a').events.slice()
    for (let t = 0; t < 400; t += 50) {
      w.wait(50)
      seen.push(...w.step('a', {}, 0.05).events)
    }
    return seen.some((e) => e.type == 'hurt')
  }
  check(hurt(false), 'The bite missed a player')
  check(!hurt(true), 'The visit was hurt')
})
