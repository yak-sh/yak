// Scene-local adapter: a shared cut per recipe, one pose state per actor.
import * as THREE from 'three'
import { type Act, type Puppet, puppet, type Rig } from '@yaks/voxel/three'
import { creaturePose } from './creature-motion.ts'

type FightAct = Act & { impactMs?: number }

export function creatureShape(
  cut: Rig,
  gel: boolean,
  contact: number,
): Puppet<FightAct> {
  const model = puppet(cut)
  const root = new THREE.Group()
  const weight = new THREE.Group()
  root.add(weight)
  weight.add(model.root)
  const pose = { tell: 0, contact: 0, recover: 0, impact: 0 }
  const size = Math.min(3, Math.max(0.25, cut.height))
  const act: Act = {
    speed: 0,
    air: false,
    swing: -1,
    hurt: 0,
    roll: -1,
    down: false,
    t: 0,
  }
  return {
    root,
    material: model.material,
    height: model.height,
    animate(a, dt) {
      // Pose progress drives the rig's own bite shape at the game's contact.
      // Motion on the wrapper never changes the actor's world/physics root.
      creaturePose(pose, a.swing, contact, a.impactMs ?? 270)
      const { tell, contact: hit, recover, impact } = pose
      const drive = a.swing >= 0 && a.swing <= 1
      const land = gel ? 0.29 : 0.08
      weight.position.set(0, 0, a.down ? 0 : size * (hit * 0.09 - tell * 0.09))
      weight.rotation.x = a.down || gel ? 0 : -tell * 0.13 + recover * 0.045
      const tall = a.down ? 1 : 1 - tell * (gel ? 0.24 : 0.06) -
        impact * land - recover * (gel ? 0.085 : 0.02) +
        hit * (gel ? 0.08 : 0.01)
      const wide = 1 / Math.sqrt(tall)
      weight.scale.set(wide, tall, wide)
      act.speed = a.speed
      act.air = a.air
      const peak = cut.bite === 'smash'
        ? 0.45
        : cut.bite === 'thrust' || cut.bite === 'leap'
        ? 0.5
        : 0.4
      act.swing = !drive
        ? -1
        : a.swing < contact
        ? peak * hit
        : 1 - (1 - peak) * hit
      act.hurt = a.hurt
      act.roll = a.roll
      act.look = a.look
      act.down = a.down
      act.t = a.t
      model.animate(act, dt)
    },
  }
}
