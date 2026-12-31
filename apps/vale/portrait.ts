// Draw likenesses from the same procedural figures the world uses, with no
// second WebGL context. Dialogue paints only when its canvas is mounted.
import * as THREE from 'three'
import { paintPortrait } from '@yaks/stage/render'
import {
  type Build,
  CHILD,
  type Dress,
  hero,
  person,
  type Puppet,
  stature,
} from './figures.ts'
import type { Look } from './make.ts'
import type { Giver } from './quests.ts'

/** What a likeness is drawn from: a giver as written, or as a frame shows it. */
type Sitter = Pick<Giver, 'id' | 'look' | 'build' | 'staff'>

let studio = (renderer: THREE.WebGLRenderer) => {
  let scene = new THREE.Scene()
  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x6b7f4a, 1.05))
  let sun = new THREE.DirectionalLight(0xfff6e2, 2.4)
  sun.position.set(2, 4, 3)
  scene.add(sun)
  let eye = new THREE.PerspectiveCamera(24, 1, 0.1, 20)
  return (
    canvas: HTMLCanvasElement,
    fig: Puppet,
    tall: number,
    close: boolean,
  ) => {
    let y = tall * (close ? 0.85 : 0.5)
    eye.position.set(0, y + tall * 0.09, tall * (close ? 1.34 : 3))
    eye.lookAt(0, y, 0)
    scene.background = new THREE.Color(getComputedStyle(canvas).backgroundColor)
    fig.root.rotation.y = close ? -0.08 : -0.45
    fig.animate({
      speed: 0,
      air: false,
      swing: -1,
      hurt: 0,
      roll: -1,
      down: false,
      t: 0,
      look: 0,
    }, 0)
    scene.add(fig.root)
    try {
      return paintPortrait(renderer, scene, eye, canvas)
    } finally {
      fig.root.removeFromParent()
      fig.root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return
        if (!o.geometry.userData.shared) o.geometry.dispose()
        if (o instanceof THREE.SkinnedMesh) o.skeleton.dispose()
      })
      fig.material.dispose()
    }
  }
}

export let portrait = (renderer: THREE.WebGLRenderer, build: Build) => {
  let paint = studio(renderer)
  return (canvas: HTMLCanvasElement, look: Look, dress: Dress) => {
    paint(canvas, hero(build, look, dress), stature(build), false)
  }
}

export let dialoguePortraits = (
  renderer: THREE.WebGLRenderer,
  adult: Build,
) => {
  let paint = studio(renderer)
  let pending = new Map<HTMLCanvasElement, Sitter>()
  return {
    of: (giver: Sitter) => {
      let mounted: HTMLCanvasElement | null = null
      return (canvas: HTMLCanvasElement | null) => {
        if (mounted) pending.delete(mounted)
        mounted = canvas
        if (canvas) pending.set(canvas, giver)
      }
    },
    draw: () => {
      for (let [canvas, giver] of pending) {
        pending.delete(canvas)
        if (
          !canvas.isConnected || !canvas.clientWidth || !canvas.clientHeight
        ) continue
        let build = giver.build == 'child' ? CHILD : adult
        paint(
          canvas,
          person(
            build,
            giver.look,
            giver.staff,
            undefined,
            giver.id == 'pip' ? 'cheerful' : 'calm',
          ),
          stature(build),
          true,
        )
      }
    },
  }
}
