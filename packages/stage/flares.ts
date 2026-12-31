// Brief local light for things that happen: a spell cast, a blow landing, a
// bolt passing. The lamps are made once and stay in the scene unlit, so no
// flare changes a material's shader. When more burn than there are lamps, the
// brightest are shown, so overlapping flares never add up to a white scene.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'

export type Flare = {
  at: THREE.Vector3
  /** where it moves to over its life; it stays put without one */
  to?: THREE.Vector3
  color: THREE.ColorRepresentation
  /** metres from its middle to where its light ends */
  radius: number
  /** its brightest, in candela */
  power: number
  /** seconds from lit to gone */
  life: number
}

export type Flares = {
  light: (f: Flare) => void
  tick: (dt: number) => void
  clear: () => void
  dispose: () => void
}

// Lit within an eighth of its life, then fading out softly.
let glow = (k: number) => k < 0.125 ? k * 8 : ((1 - k) / 0.875) ** 2

/** `lamps` is how many flares can light the scene at once, and `most` how
 * many are remembered; past that the oldest goes. */
export let flares = (scene: THREE.Scene, lamps = 2, most = 24): Flares => {
  let pool = Array.from({ length: lamps }, () => {
    let lamp = new THREE.PointLight(0xffffff, 0, 1, 1.6)
    scene.add(lamp)
    return lamp
  })
  let live: { f: Flare; age: number }[] = []
  let show = () => {
    let bright = live.map(({ f, age }) => {
      let k = Math.min(1, age / f.life)
      return { f, k, power: f.power * glow(k) }
    }).sort((a, b) => b.power - a.power)
    pool.forEach((lamp, i) => {
      let b = bright[i]
      lamp.intensity = b?.power ?? 0
      if (!b) return
      lamp.color.set(b.f.color)
      lamp.distance = b.f.radius
      lamp.position.copy(b.f.at)
      if (b.f.to) lamp.position.lerp(b.f.to, b.k)
    })
  }
  return {
    light: (f) => {
      if (live.length >= most) live.shift()
      live.push({ f, age: 0 })
    },
    tick: (dt) => {
      for (let l of live) l.age += dt
      live = live.filter((l) => l.age < l.f.life)
      show()
    },
    clear: () => {
      live = []
      show()
    },
    dispose: () => {
      live = []
      for (let lamp of pool) scene.remove(lamp), lamp.dispose()
    },
  }
}
