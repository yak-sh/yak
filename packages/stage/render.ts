// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'

/** The shared WebGL renderer. Sizing and density are values supplied by the page. */
export let renderer = (
  canvas: HTMLCanvasElement,
  width: number,
  height: number,
  density: number,
): THREE.WebGLRenderer => {
  let renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(density)
  renderer.setSize(width, height, false)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  return renderer
}

/** Lower quality once per slow sampling window; no game or loading policy. */
export let keepUp = (
  ease: (() => void)[],
  window = 3,
  rate = 45,
): (spent: number) => void => {
  let t = 0, n = 0, eased = 0
  return (spent: number) => {
    t += spent
    n++
    if (t < window) return
    if (t / n > 1 / rate && eased < ease.length) ease[eased++]()
    t = n = 0
  }
}

/** Ordered reductions keep simulation on the display clock before looks. */
export let quality = (
  renderer: THREE.WebGLRenderer,
  sun: THREE.DirectionalLight,
  scene: THREE.Scene,
  density: number,
): (() => void)[] => [
  () => renderer.setPixelRatio(Math.min(density, 1.25)),
  () => renderer.setPixelRatio(1),
  () => {
    sun.shadow.mapSize.set(1024, 1024)
    sun.shadow.map?.dispose()
    sun.shadow.map = null
  },
  () => renderer.setPixelRatio(0.75),
  () => {
    renderer.shadowMap.enabled = false
    sun.castShadow = false
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        for (let m of Array.isArray(o.material) ? o.material : [o.material]) {
          m.needsUpdate = true
        }
      }
    })
  },
]

export { frameLoop } from './pace.ts'

/** Render a portrait to a 2D canvas using the visible renderer. Call before
 * the world draws: this borrows the lower-left of the drawing buffer. Returns
 * false without rendering if the canvas does not fit or a render target is bound. */
export let paintPortrait = (
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
): boolean => {
  if (renderer.getRenderTarget() !== null) return false
  let k = renderer.getPixelRatio()
  let w = Math.round(canvas.clientWidth * k)
  let h = Math.round(canvas.clientHeight * k)
  let size = renderer.getDrawingBufferSize(new THREE.Vector2())
  if (!w || !h || w > size.x || h > size.y) return false
  let ctx = canvas.getContext('2d')
  if (!ctx) return false
  let viewport = renderer.getViewport(new THREE.Vector4())
  let scissor = renderer.getScissor(new THREE.Vector4())
  let test = renderer.getScissorTest(), clear = renderer.autoClear
  let aspect = camera.aspect
  try {
    canvas.width = w
    canvas.height = h
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setViewport(0, 0, w / k, h / k)
    renderer.setScissor(0, 0, w / k, h / k)
    renderer.setScissorTest(true)
    renderer.autoClear = true
    renderer.render(scene, camera)
    ctx.drawImage(renderer.domElement, 0, size.y - h, w, h, 0, 0, w, h)
    return true
  } finally {
    renderer.setViewport(viewport)
    renderer.setScissor(scissor)
    renderer.setScissorTest(test)
    renderer.autoClear = clear
    camera.aspect = aspect
    camera.updateProjectionMatrix()
  }
}
