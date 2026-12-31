import { creaturePose } from './creature-motion.ts'
import { strict as assert } from 'node:assert'
Deno.test('pose contacts on the caller’s beat and rests at the end', () => {
  const p = { tell: 0, contact: 0, recover: 0, impact: 0 }
  creaturePose(p, 0.22, 0.4, 270)
  assert.ok(p.tell > 0.95)
  creaturePose(p, 0.4, 0.4, 0)
  assert.deepEqual(p, { tell: 0, contact: 1, recover: 0, impact: 1 })
  creaturePose(p, 0.76, 0.4, 135)
  assert.ok(p.recover > 0.5 && p.contact === 0 && p.impact === 0.25)
  creaturePose(p, -1, 0.4, 270)
  assert.deepEqual(p, { tell: 0, contact: 0, recover: 0, impact: 0 })
})
