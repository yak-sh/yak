import { test } from '@yaks/testing'
import { cutOf, placed } from '../solid.ts'
import { model, modelKey, raisedOf, useBuildingKinds } from '../props.ts'
import { DRESSES } from './dress.ts'
import { moveDressing, willowBits } from './willow.ts'
import { pack } from '@yaks/voxel/mesh'

test('Placed shapes reuse a fine template, preserve plain, and refresh after a saved edit', () => {
  const kind = 'road-workroom.plaster'
  const entity = { eid: crypto.randomUUID() }
  const design = (turnDoor: boolean) => ({
    entity,
    building_design: {
      kind: 'road-workroom',
      size: [8, 8],
      storeys: [{
        height: 3,
        doors: [{
          side: turnDoor ? 'west' : 'south',
          at: 0,
          wide: turnDoor ? 1 : 1.5,
        }],
        windows: [{ side: 'north', at: turnDoor ? 1.5 : -1.5 }],
      }],
      details: turnDoor ? [] : [{
        kind: 'facade',
        front: {
          awning: {
            at: 0,
            wide: 2.5,
            colors: [0x997755, 0xccbb88],
          },
        },
      }],
    },
  })
  const plain = () => model(kind, 0, 0, false)
  useBuildingKinds([design(false)])
  const r = raisedOf(kind, 0)!
  if (r !== raisedOf(kind, 4)) {
    throw new Error('Equivalent seeds did not share the shape')
  }
  const savedPlain = plain()
  const fine = model(kind, 0, 0, false, Infinity, true)
  if (
    savedPlain === fine || savedPlain !== plain() ||
    modelKey(kind, 0, 0, false) === modelKey(kind, 0, 0, false, Infinity, true)
  ) {
    throw new Error('Plain and Willow model caches are not independent')
  }
  const bytes = (mesh: ReturnType<typeof model>) =>
    Object.values(pack(mesh)).reduce((n, a) => n + a.byteLength, 0)
  if (bytes(savedPlain) <= bytes(fine)) {
    throw new Error('The fine base retained the plain shutters and awning')
  }
  const at: [number, number, number] = [320, 10, 430], turn = 1
  const local = willowBits(r, DRESSES.plaster, 0, false)
  const details = moveDressing(local, at, turn)
  if (
    !details.roof.length || !details.walls.length ||
    details.roof.length !== local.roof.length ||
    details.walls.length !== local.walls.length
  ) {
    throw new Error('World placement did not move one copy of each detail')
  }
  const b = placed({ kind, seed: 0 }, r, at, turn)
  if (b.doors.length !== 2 || !cutOf(b, [320, 10.5, 430], [327, 17, 430])) {
    throw new Error('The placed model lost its double door or interior cutaway')
  }
  useBuildingKinds([design(true)], new Set(['road-workroom']))
  const revised = raisedOf(kind, 0)!
  if (
    r === revised || savedPlain === plain() || revised.canopies.length ||
    revised.openings[0].side !== 'west' || revised.openings[0].wide !== 1
  ) {
    throw new Error('The edited building kept an old shape, awning, or door')
  }
  const revisit = moveDressing(
    willowBits(revised, DRESSES.plaster, 0, false),
    at,
    turn,
  )
  if (revisit.walls.length >= details.walls.length) {
    throw new Error('An old awning was kept')
  }
})
