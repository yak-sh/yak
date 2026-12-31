// What a point gives a hero to do: each skill that changes a move, played
// with it and without it.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import type { Anchor, Area } from './areas.ts'
import { hits, install, wielding } from './fight_fixture.ts'
import type { Event } from './play.ts'

type World = ReturnType<ReturnType<typeof wielding>>

let hammer = wielding('hammer')
let staff = wielding('staff')
let tome = wielding('staff', 'tome1')

let anchors = (w: World) => (w.fight('a').anchors ?? []) as Anchor[]
let grounds = (w: World) => (w.fight('a').areas ?? []) as Area[]
let by = (events: Event[], id: string, eid = 'f') =>
  hits(events, eid).filter((e) => e.type == 'hit' && e.by == id).length
let mob = (w: World, eid = 'f') => w.step('a').mobs.find((m) => m.eid == eid)!
let slowed = (w: World) =>
  mob(w).statuses.some((s) => s.kind == 'debuff' && s.stat == 'speed')
let walk = (w: World, x: number, z: number) => {
  for (let t = 0; t < 200; t++) {
    let [hx, hz] = w.at('a'), dx = x - hx, dz = z - hz
    let d = Math.hypot(dx, dz)
    if (d < 0.4) return
    // Up the screen is -z.
    w.step('a', { move: [dx / d, -dz / d] }, 0.05)
    w.wait(50)
  }
}
let bite = (w: World, who = 'a') => {
  w.step(who)
  w.set('f', { hunt: { player: who, bite: w.now() + 200 } })
}

test('Aftershock: the next Quake shakes the last one’s fault as well', () => {
  install({ speed: 0.01 })
  let again = (...skills: string[]) => {
    let w = hammer({ f: [70, 72] }, skills)
    w.run('a', 1000, { ability: 1 })
    walk(w, 70, 58)
    w.wait(9500)
    return by(w.run('a', 1000, { ability: 1 }), 'quake')
  }
  assertEquals(again('heft', 'aftershock'), 1)
  assertEquals(again('heft'), 0)
})

test('Earthbreaker: Crush opens a fault that Quake shakes from afar', () => {
  install({ speed: 0.01 })
  let far = (...skills: string[]) => {
    let w = hammer({ f: [70, 72] }, skills)
    w.run('a', 1000, { ability: 2 })
    walk(w, 70, 58)
    return by(w.run('a', 1000, { ability: 1 }), 'quake')
  }
  let chain = ['heft', 'aftershock', 'momentum']
  assertEquals(far(...chain, 'earthbreaker'), 1)
  assertEquals(far(...chain), 0)
})

test('Iron hide: a Crush after a block lands twice', () => {
  install({ speed: 0.01 })
  let blows = (skills: string[], blocked: boolean) => {
    let w = hammer({ f: [70, 71.5] }, skills, ['brace', 'crush'])
    if (blocked) bite(w)
    w.run('a', 600, { ability: 1 })
    return by(w.run('a', 1000, { ability: 2 }), 'crush')
  }
  assertEquals(blows(['brawn', 'hide'], true), 2)
  assertEquals(blows(['brawn', 'hide'], false), 1)
  assertEquals(blows(['brawn'], true), 1)
})

test('Bulwark: Block drags in the foes around the hero', () => {
  install({ speed: 0.01 })
  let shield = wielding('sword', 'shield1')
  let near = (...skills: string[]) => {
    let w = shield({ f: [70, 75] }, skills)
    w.run('a', 700, { ability: 3 })
    return mob(w).near
  }
  assert(near('brawn', 'hide', 'bulwark') < 3)
  assert(near('brawn', 'hide') > 4.5)
})

test('Titan: Bell leaves ground that slows the foes on it', () => {
  install({ speed: 0.01 })
  let rung = (...skills: string[]) => {
    let w = hammer({ f: [70, 72] }, skills, ['brace', 'bell'])
    w.run('a', 1600, { ability: 2 })
    return slowed(w)
  }
  let chain = ['brawn', 'hide', 'bulwark']
  assertEquals(rung(...chain, 'titan'), true)
  assertEquals(rung(...chain), false)
})

test('Assassin: Shadowstep leaves a decoy where the hero stood', () => {
  install({ speed: 0.01 })
  let left = (...skills: string[]) => {
    let w = wielding('dagger')({ f: [70, 74] }, skills)
    w.run('a', 500, { ability: 2 })
    return anchors(w).map((a) => a.kind + Math.round(a.z))
  }
  assertEquals(left('fleet', 'nimble', 'assassin'), ['decoy70'])
  assertEquals(left('fleet', 'nimble'), [])
})

test('Pinpoint: a Pinning shot strikes a foe held by a wire twice', () => {
  install({ speed: 0.01 })
  let chain = ['steady', 'deadeye', 'rain']
  let shot = (skills: string[], wire: boolean) => {
    let w = wielding('bow')({ f: [70, 70.4] }, skills, ['tripwire', 'pin'])
    if (wire) w.run('a', 900, { ability: 1 })
    return by(w.run('a', 1200, { ability: 2 }), 'pin')
  }
  assertEquals(shot([...chain, 'pinpoint'], true), 2)
  assertEquals(shot([...chain, 'pinpoint'], false), 1)
  assertEquals(shot(chain, true), 1)
})

test('Kindness: Mend drives back the foes around the hero', () => {
  install({ speed: 0.01 })
  let near = (...skills: string[]) => {
    let w = tome({ f: [70, 72] }, skills)
    w.run('a', 700, { ability: 3 })
    return mob(w).near
  }
  assert(near('kindness') > 5)
  assertAlmostEquals(near(), 2, 0.2)
})

test('Sanctuary: Mend hallows the ground for a friend too', () => {
  install({ speed: 0.01, dmg: 40 })
  let healed = (...skills: string[]) => {
    let w = tome({ f: [72, 71.5] }, skills, undefined, 1, {
      a: [70, 70],
      b: [72, 70],
    })
    bite(w, 'b')
    assert(w.run('b', 400).some((e) => e.type == 'hurt'))
    w.run('a', 1300, { ability: 3 })
    return w.run('b', 1300).some((e) => e.type == 'heal')
  }
  let chain = ['kindness', 'aegis', 'vigil']
  assertEquals(healed(...chain, 'sanctuary'), true)
  assertEquals(healed(...chain), false)
})

test('Wildfire: Scorch burns the ground the hero stands on', () => {
  install({ speed: 0.01 })
  let burnt = (...skills: string[]) => {
    // Behind the hero, where Scorch itself does not reach.
    let w = wielding('staff', 'torch1')({ f: [70, 68.3] }, skills)
    return hits(w.run('a', 2500, { ability: 3 }), 'f').length
  }
  assert(burnt('focus', 'wildfire') > 0)
  assertEquals(burnt('focus'), 0)
})

test('Inferno: Blaze strikes a foe slowed by the grove twice', () => {
  install({ speed: 0.01 })
  let struck = (skills: string[], grown: boolean) => {
    let w = staff({ f: [70, 73] }, skills, ['grove', 'blaze'])
    if (grown) w.run('a', 1500, { ability: 1 })
    return by(w.run('a', 1000, { ability: 2 }), 'blaze')
  }
  assertEquals(struck(['focus', 'inferno'], true), 2)
  assertEquals(struck(['focus', 'inferno'], false), 1)
  assertEquals(struck(['focus'], true), 1)
})

test('Vigil: Shelter leaves the grove standing', () => {
  install({ speed: 0.01 })
  let left = (...skills: string[]) => {
    let w = staff({}, skills, ['grove', 'shelter'])
    w.run('a', 700, { ability: 1 })
    let e = w.run('a', 700, { ability: 2 })
    assert(e.some((e) => e.type == 'ability' && e.id == 'shelter'))
    return [anchors(w).length, grounds(w).length]
  }
  assertEquals(left('kindness', 'aegis', 'vigil'), [1, 1])
  assertEquals(left('kindness', 'aegis'), [0, 0])
})

test('Archmage: Transplant drags foes into the grove with the hero', () => {
  install({ speed: 0.01 })
  let near = (...skills: string[]) => {
    let w = staff({ f: [70, 76] }, skills, ['grove', 'transplant'])
    w.run('a', 700, { ability: 1 })
    w.run('a', 700, { ability: 2 })
    return mob(w).near
  }
  let chain = ['focus', 'inferno', 'flow']
  assert(near(...chain, 'archmage') < 3)
  assert(near(...chain) > 5.5)
})
