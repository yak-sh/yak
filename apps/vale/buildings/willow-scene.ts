// Draw details only for chunks currently on screen, using the exact same
// placements as the building renderer (including custom placed props).
import type * as THREE from 'three'
import { cut, night, scatter, sight, soft } from '@yaks/voxel/three'
import type { Bit } from '@yaks/voxel/bits'
import type { Vec } from '@yaks/voxel/mesh'
import type { Chunk } from '../chunks.ts'
import { raisedOf } from '../props.ts'
import { DRESSES } from './dress.ts'
import type { Raised } from './kit.ts'
import { moveDressing, willowBits } from './willow.ts'

export const willowBuildings = (scene: THREE.Scene, phone: boolean) => {
  const material = soft({ speckle: 0, see: true, dapple: false })
  const cache = new WeakMap<Raised, ReturnType<typeof willowBits>>()
  return {
    draw: (buildings: Chunk['buildings']) => {
      const roof: Bit[] = [], walls: Bit[] = []
      for (const b of buildings) {
        const r = raisedOf(b.kind, b.seed),
          dress = DRESSES[b.kind.split('.')[1]]
        if (!r || !dress) continue
        let local = cache.get(r)
        if (!local) {
          // Seeds equivalent in the base renderer also share their fine shape.
          local = willowBits(r, dress, b.seed % 4, phone)
          cache.set(r, local)
        }
        const moved = moveDressing(local, b.at, b.turn)
        for (const bit of moved.roof) roof.push(bit)
        for (const bit of moved.walls) walls.push(bit)
      }
      const meshes = [roof, walls].filter((group) => group.length).map(
        (group) => {
          const mesh = scatter(group, material)
          mesh.receiveShadow = true
          scene.add(mesh)
          return mesh
        },
      )
      return () => {
        for (const mesh of meshes) {
          scene.remove(mesh)
          mesh.geometry.dispose()
          mesh.dispose()
        }
      }
    },
    see: (
      from: THREE.Vector3,
      feet: THREE.Vector3,
      tall: number,
      foes: THREE.Vector4[],
      boxes: Parameters<typeof cut>[1],
    ) => {
      sight(material, from, feet, tall, foes)
      cut(
        material,
        boxes.map(({ lo, hi, fade }) => ({
          // The trim projects past the structural cut box. Keep the bottom
          // plane exact so the storey the hero occupies does not disappear.
          lo: [lo[0] - 1.5, lo[1], lo[2] - 1.5] as Vec,
          hi: [hi[0] + 1.5, hi[1] + 0.5, hi[2] + 1.5] as Vec,
          fade,
        })),
      )
    },
    tick: (dark: number) => night(material, dark),
    dispose: () => material.dispose(),
  }
}
