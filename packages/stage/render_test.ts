// @ts-types="npm:@types/three@^0.186.0"
import * as THREE from 'three'
import { equal, test, throws } from '@yaks/testing'
import { frameLoop, keepUp, paintPortrait } from './render.ts'

test('slow windows lower quality one step, fast windows keep it', () => {
  let changes: number[] = []
  let adapt = keepUp([() => changes.push(1), () => changes.push(2)], 0.1)
  for (let n = 0; n < 10; n++) adapt(0.01)
  equal(changes, [])
  for (let n = 0; n < 5; n++) adapt(0.04)
  equal(changes, [1])
  for (let n = 0; n < 10; n++) adapt(0.04)
  equal(changes, [1, 2])
})

test('the frame loop schedules once and bounds simulation but not elapsed time', () => {
  let queued: FrameRequestCallback[] = [], frames: number[][] = []
  let loop = frameLoop(
    (...args) => frames.push(args),
    1000,
    (f) => queued.push(f),
  )
  loop(1200)
  equal(frames, [[1200, 0.05, 0.2]])
  equal(queued.length, 1)
  queued.pop()!(1210)
  equal(frames[1], [1210, 0.01, 0.01])
})

test('the first browser frame may have started before the loop was attached', () => {
  let frames: number[][] = []
  let loop = frameLoop((...args) => frames.push(args), 1000, () => {})
  loop(998)
  loop(1015)
  equal(frames, [[998, 0, 0], [1015, 0.015, 0.015]])
})

let portraitFixture = (width = 30, fail = false) => {
  let viewport = new THREE.Vector4(1, 2, 100, 70)
  let scissor = new THREE.Vector4(12, 13, 80, 40), test = false
  let draw: unknown[][] = []
  let context = { drawImage: (...args: unknown[]) => draw.push(args) }
  let canvas = {
    clientWidth: width,
    clientHeight: 20,
    getContext: () => context,
  }
  let camera = new THREE.PerspectiveCamera(30, 2)
  let renderer = {
    domElement: {},
    autoClear: false,
    getRenderTarget: () => null,
    getPixelRatio: () => 1.5,
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(180, 120),
    getViewport: (v: THREE.Vector4) => v.copy(viewport),
    getScissor: (v: THREE.Vector4) => v.copy(scissor),
    getScissorTest: () => test,
    setViewport: (v: number | THREE.Vector4, y: number, w: number, h: number) =>
      typeof v === 'number' ? viewport.set(v, y, w, h) : viewport.copy(v),
    setScissor: (v: number | THREE.Vector4, y: number, w: number, h: number) =>
      typeof v === 'number' ? scissor.set(v, y, w, h) : scissor.copy(v),
    setScissorTest: (on: boolean) => test = on,
    render: () => {
      draw.push([
        viewport.toArray(),
        scissor.toArray(),
        test,
        camera.aspect,
        renderer.autoClear,
      ])
      if (fail) throw Error('render interrupted')
    },
  }
  return {
    draw,
    source: renderer.domElement,
    state: () => [
      viewport.toArray(),
      scissor.toArray(),
      test,
      camera.aspect,
      renderer.autoClear,
    ],
    paint: () =>
      paintPortrait(
        renderer as unknown as THREE.WebGLRenderer,
        new THREE.Scene(),
        camera,
        canvas as unknown as HTMLCanvasElement,
      ),
  }
}

test('a high-density portrait copies its viewport and restores world settings', () => {
  let f = portraitFixture(), before = f.state()
  equal(f.paint(), true)
  equal(f.draw, [
    [[0, 0, 30, 20], [0, 0, 30, 20], true, 1.5, true],
    [f.source, 0, 90, 45, 30, 0, 0, 45, 30],
  ])
  equal(f.state(), before)
})

test('a portrait that does not fit leaves the frame alone', () => {
  let f = portraitFixture(150), before = f.state()
  equal(f.paint(), false)
  equal(f.draw, [])
  equal(f.state(), before)
})

test('world settings survive an interrupted portrait', () => {
  let f = portraitFixture(30, true), before = f.state()
  throws(f.paint, 'render interrupted')
  equal(f.state(), before)
})
