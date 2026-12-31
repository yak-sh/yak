// Procedural precipitation over a moving focus. No forecast or world clock.
// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'

export type WeatherStrength = Readonly<
  { rain: number; snow: number; dust: number }
>
export type WeatherSpecks = {
  tick: (focus: THREE.Vector3, dt: number, strength: WeatherStrength) => void
  dispose: () => void
}

let span = 34
let wind = [2.3, 1.15, 4.1]
let rise = [-14, -1.03, 0.42]
let height = [11.5, 11.5, 2.7]
let wrap = (n: number, by: number) => ((n % by) + by) % by

let vertex = /* glsl */ `
uniform vec3 focus, strength, drift[3];
uniform float phase, scale;
attribute float grain;
varying float kind, alpha;
void main() {
  kind = grain;
  int layer = int(grain);
  bool rain = layer == 0, dust = layer == 2;
  float amount = strength[layer];
  if (amount <= position.z * .9) {
    alpha = 0.;
    gl_Position = vec4(2., 2., 2., 1.);
    gl_PointSize = 1.;
    return;
  }
  vec3 flow = drift[layer];
  vec2 here = mod(position.xy + flow.xz - focus.xz + 17., 34.) - 17.;
  if (!rain) here.x += sin(phase + position.x) * .34;
  float high = dust ? 2.7 : 11.5;
  float y = mod(position.z * high + flow.y, high);
  vec4 mv = modelViewMatrix * vec4(focus + vec3(here.x, y - (dust ? .35 : .7), here.y), 1.);
  float r = length(here);
  alpha = smoothstep(position.z * .9, position.z * .9 + .1, amount)
    * smoothstep(2.8, 5., r) * (1. - smoothstep(12., 16.4, r))
    * smoothstep(2., 5., -mv.z) * smoothstep(0., .65, y) * (1. - smoothstep(high - .85, high, y));
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(scale * (rain ? 145. : dust ? 70. : 55.) / max(3., -mv.z), 2., rain ? 26. : 12.);
}`

let fragment = /* glsl */ `
varying float kind, alpha;
void main() {
  if (alpha < .005) discard;
  vec2 p = gl_PointCoord - .5;
  float a;
  vec3 c;
  if (kind < .5) {
    a = (1. - smoothstep(.018, .085, abs(p.x + .17 * p.y))) * (1. - smoothstep(.07, .49, abs(p.y)));
    c = vec3(.52, .69, .84); a *= .51;
  } else if (kind < 1.5) {
    a = (1. - smoothstep(.12, .43, length(p))) * .72;
    c = vec3(.83, .90, .97);
  } else {
    a = (1. - smoothstep(.11, .48, length(p * vec2(.87, 1.45)))) * .43;
    c = vec3(.75, .46, .22);
  }
  gl_FragColor = vec4(c, a * alpha);
  #include <colorspace_fragment>
}`

let grains = (counts: readonly number[]): THREE.BufferGeometry => {
  let seed = 2731
  let rand = () =>
    ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296
  let n = counts.reduce((a, b) => a + b, 0)
  let points = new Float32Array(n * 3), kinds = new Float32Array(n)
  let i = 0
  for (let k = 0; k < counts.length; k++) {
    for (let j = 0; j < counts[k]; j++, i++) {
      points.set([rand() * span, rand() * span, rand()], i * 3)
      kinds[i] = k
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.BufferAttribute(points, 3))
    .setAttribute('grain', new THREE.BufferAttribute(kinds, 1))
}

let blow = (flow: THREE.Vector3, dt: number, i: number): THREE.Vector3 =>
  flow.set(
    wrap(flow.x + wind[i] * dt, span),
    wrap(flow.y + rise[i] * dt, height[i]),
    wrap(flow.z + wind[i] * 0.31 * dt, span),
  )

/** Draw caller-supplied rain, snow and dust fractions in one bounded point
 * draw. The close fade leaves the focus readable and depth tests keep opaque
 * scenery in front. Clear air skips the draw. `dt` is elapsed seconds. */
export let weatherSpecks = (
  scene: THREE.Scene,
  phone: boolean,
): WeatherSpecks => {
  let geometry = grains(phone ? [220, 110, 105] : [390, 175, 160])
  let drift = wind.map(() => new THREE.Vector3())
  let uniforms = {
    focus: { value: new THREE.Vector3() },
    strength: { value: new THREE.Vector3() },
    drift: { value: drift },
    phase: { value: 0 },
    scale: { value: phone ? 0.86 : 1 },
  }
  let material = new THREE.ShaderMaterial({
    vertexShader: vertex,
    fragmentShader: fragment,
    uniforms,
    transparent: true,
    depthWrite: false,
  })
  let points = new THREE.Points(geometry, material)
  points.name = 'Weather specks'
  points.frustumCulled = false
  points.visible = false
  scene.add(points)
  return {
    tick: (focus, dt, { rain, snow, dust }) => {
      dt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0
      for (let i = 0; i < drift.length; i++) blow(drift[i], dt, i)
      uniforms.phase.value = wrap(uniforms.phase.value + dt * 1.2, 2 * Math.PI)
      uniforms.focus.value.copy(focus)
      uniforms.strength.value.set(rain, snow, dust)
      points.visible = Math.max(rain, snow, dust) > 0.008
    },
    dispose: () => {
      scene.remove(points)
      geometry.dispose()
      material.dispose()
    },
  }
}
