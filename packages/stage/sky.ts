// The open sky over a scene: a dome with the sun and, at night, stars; the sun
// that casts the shadows and the light the sky and ground give back; and the
// haze the distance fades into. The time of day is a number from 0, midnight,
// through 0.5, noon; the colours through it are a table of values.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'

/** The light at one time of day: the sky overhead, the horizon and haze, the
 * sun's colour and strength, and the fill from the sky. */
export type Light = {
  top: number
  low: number
  sun: number
  lux: number
  fill: number
}

/** The light through a day, as `[time, light]` in rising time from 0 to 1. */
export type Daylight = readonly (readonly [number, Light])[]

let light = (
  top: number,
  low: number,
  sun: number,
  lux: number,
  fill: number,
): Light => ({ top, low, sun, lux, fill })

/** A temperate day: a blue night, a warm dawn and dusk, a clear noon. */
export let DAYLIGHT: Daylight = [
  [0.0, light(0x0d1936, 0x243660, 0x9fb4ff, 0.45, 0.5)],
  [0.22, light(0x18295a, 0x384e80, 0xa8baff, 0.6, 0.65)],
  [0.27, light(0x5a7ec2, 0xf2b27a, 0xffb27a, 1.2, 0.7)],
  [0.34, light(0x5fa8e6, 0xcfe6f2, 0xfff1d6, 2.4, 1.0)],
  [0.5, light(0x4f9fe8, 0xd8eef6, 0xfff6e2, 2.7, 1.05)],
  [0.66, light(0x5fa0de, 0xd6e6ea, 0xffe7c2, 2.4, 1.0)],
  [0.73, light(0x4c6bb0, 0xf6a26a, 0xff9a5c, 1.3, 0.7)],
  [0.78, light(0x18295a, 0x4a4274, 0xa8baff, 0.6, 0.65)],
  [1.0, light(0x0d1936, 0x243660, 0x9fb4ff, 0.45, 0.5)],
]

/** The light at time `d`, eased between the two entries around it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(lightAt(DAYLIGHT, 0.5).lux, 2.7)
 * assertEquals(lightAt(DAYLIGHT, 0.5).top.getHex(), 0x4f9fe8)
 * ```
 */
export let lightAt = (table: Daylight, d: number): {
  top: THREE.Color
  low: THREE.Color
  sun: THREE.Color
  lux: number
  fill: number
} => {
  let i = table.findIndex(([at]) => at > d)
  if (i < 0) i = table.length - 1
  let [a, la] = table[Math.max(0, i - 1)], [b, lb] = table[i]
  let t = b > a ? THREE.MathUtils.smoothstep((d - a) / (b - a), 0, 1) : 1
  let mix = (x: number, y: number) =>
    new THREE.Color(x).lerp(new THREE.Color(y), t)
  return {
    top: mix(la.top, lb.top),
    low: mix(la.low, lb.low),
    sun: mix(la.sun, lb.sun),
    lux: THREE.MathUtils.lerp(la.lux, lb.lux, t),
    fill: THREE.MathUtils.lerp(la.fill, lb.fill, t),
  }
}

/** How much of the night it is at time `d`, from 0 by day to 1: what stars,
 * lamps and fires come up by. */
export let darkness = (d: number): number =>
  1 - THREE.MathUtils.smoothstep(d, 0.18, 0.24) +
  THREE.MathUtils.smoothstep(d, 0.76, 0.82)

let SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  gl_Position.z = gl_Position.w;
}`

let SKY_FRAGMENT = /* glsl */ `
uniform vec3 top;
uniform vec3 low;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform float night;
varying vec3 vDir;
float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  float h = clamp(vDir.y, -1., 1.);
  vec3 c = mix(low, top, smoothstep(-.02, .55, h));
  float s = max(dot(vDir, sunDir), 0.);
  c += sunColor * (pow(s, 900.) * 3. + pow(s, 12.) * .25);
  vec3 cell = floor(vDir * 160.);
  float star = step(.9975, hash(cell)) * smoothstep(.05, .3, h) * night;
  c += vec3(star);
  gl_FragColor = vec4(c, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`

export type SkyOptions = {
  /** the light through the day */
  looks?: Daylight
  /** what the sky's light bounces off, by day and by night */
  ground?: { day: number; night: number }
  /** where the haze starts and where nothing further is seen, in metres */
  haze?: [near: number, far: number]
}

/** A colour the whole sky leans to, `k` of the way: a land's own cast. The
 * sun leans half as far. */
export type Tint = { color: THREE.Color; k: number }

export type Sky = {
  /** the haze on the scene */
  fog: THREE.Fog
  /** the sun, or at night the moon; it casts the shadows */
  sun: THREE.DirectionalLight
  /** draw the haze in by `density`, 1 being clear air */
  haze: (density: number) => void
  /** move the sky to time `d` round `focus`, and answer the light it gave */
  tick: (d: number, focus: THREE.Vector3, tint?: Tint) => {
    /** toward the sun or moon */
    dir: THREE.Vector3
    color: THREE.Color
    lux: number
    dark: number
  }
  dispose: () => void
}

/** Put a sky over `scene`: its dome, sun, sky light and haze. The dome and
 * the shadows follow the focus `tick` is given.
 *
 * ```ts ignore
 * let sky = skyOf(scene)
 * // each frame, with the hour from 0 to 1:
 * let { dark } = sky.tick(hour, player)
 * ```
 */
export let skyOf = (
  scene: THREE.Scene,
  {
    looks = DAYLIGHT,
    ground = { day: 0x6b7f4a, night: 0x151b2e },
    haze: [near, far] = [40, 110],
  }: SkyOptions = {},
): Sky => {
  let fog = new THREE.Fog(0xcfe6f2, near, far)
  scene.fog = fog

  // A dome round the focus, drawn behind everything.
  let mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color() },
      low: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3() },
      sunColor: { value: new THREE.Color() },
      night: { value: 0 },
    },
  })
  let dome = new THREE.Mesh(new THREE.SphereGeometry(400, 24, 12), mat)
  dome.frustumCulled = false
  dome.renderOrder = -1

  let hemi = new THREE.HemisphereLight(0xcfe6ff, ground.day, 1)
  let sun = new THREE.DirectionalLight(0xffffff, 2.5)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.04
  let cam = sun.shadow.camera
  cam.left = cam.bottom = -30
  cam.right = cam.top = 30
  cam.near = 1
  cam.far = 160
  scene.add(dome, hemi, sun, sun.target)

  let day = new THREE.Color(ground.day), night = new THREE.Color(ground.night)
  let white = new THREE.Color(0xffffff)

  return {
    fog,
    sun,
    haze: (density) => {
      fog.near = near / density
      fog.far = far / density
    },
    tick: (d, focus, tint) => {
      let l = lightAt(looks, d)
      if (tint) {
        l.top.lerp(tint.color, tint.k)
        l.low.lerp(tint.color, tint.k)
        l.sun.lerp(tint.color, tint.k / 2)
      }
      // The sun climbs in the east and sets in the west; at night the moon
      // takes its place, lower and bluer.
      let up = d > 0.25 && d < 0.75
      let a = up ? (d - 0.25) / 0.5 * Math.PI : ((d + 0.25) % 1) / 0.5 * Math.PI
      let dir = new THREE.Vector3(
        Math.cos(a),
        Math.sin(a) * (up ? 1 : 0.7),
        0.35,
      ).normalize()
      sun.position.copy(focus).addScaledVector(dir, 80)
      sun.target.position.copy(focus)
      sun.color.copy(l.sun)
      sun.intensity = l.lux * Math.min(1, Math.sin(a) * 3 + 0.15)
      hemi.intensity = l.fill
      hemi.color.copy(l.top).lerp(white, 0.5)
      let dark = darkness(d)
      hemi.groundColor.copy(day).lerp(night, dark)
      mat.uniforms.top.value.copy(l.top)
      mat.uniforms.low.value.copy(l.low)
      mat.uniforms.sunDir.value.copy(dir)
      mat.uniforms.sunColor.value.copy(l.sun).multiplyScalar(up ? 1 : 0.4)
      mat.uniforms.night.value = dark
      fog.color.copy(l.low)
      dome.position.copy(focus)
      return { dir, color: l.sun, lux: l.lux, dark }
    },
    dispose: () => {
      scene.remove(dome, hemi, sun, sun.target)
      if (scene.fog == fog) scene.fog = null
      dome.geometry.dispose()
      mat.dispose()
      sun.dispose()
    },
  }
}

/** Seconds for a shader's clock, from any clock. A shader's 32-bit float holds
 * the time since 1970 only to the nearest 128 seconds, so motion drawn from it
 * stands still and in step. This starts again every 40π seconds, which is a
 * whole number of turns for any sine whose speed is a multiple of 0.05.
 *
 * ```ts
 * import { assertAlmostEquals } from '@std/assert'
 * let now = 1_800_000_000.25
 * assertAlmostEquals(Math.sin(loop(now) * 1.65), Math.sin(now * 1.65), 1e-5)
 * ```
 */
export let loop = (seconds: number): number => seconds % (40 * Math.PI)

/** Short horizontal strokes on a water plane. Pass world xz, `loop` seconds
 * and the view distance to ripple; mix the result toward the sky's sheen. */
export let ripples: string = /* glsl */ `
float ripple(vec2 point, float seconds, float depth) {
  vec2 p = point * vec2(.56, 6.);
  p.x += .28 * sin(floor(p.y) * 3. + seconds * .8);
  vec2 id = floor(p);
  vec3 s = fract(id.xyx * vec3(.1031,.1030,.0973));
  s += dot(s,s.yzx+33.33);
  float seed = fract((s.x+s.y)*s.z);
  vec2 edge = abs(fract(p)-.5);
  float crest = smoothstep(.64,1.,sin(seconds * 1.65 + seed * 40.));
  return crest * (1. - smoothstep(.3,.45, max(edge.x, edge.y * 1.6)))
    * (1. - smoothstep(8.,28.,depth));
}`
