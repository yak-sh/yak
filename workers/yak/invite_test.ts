// The inviter's hour (invite.ts `paced`): counted up, started over on a new
// hour, and refused at the cap. The door itself is held through the kernel
// (invite_kernel_test.ts).
import { test } from '@yaks/testing'
import { assertEquals, assertThrows } from '@std/assert'
import { CAP, paced } from '@yaks/member/invite'

let at = new Date('2026-09-22T15:30:00Z')

test('an invitation is counted on the hour it goes out in', () => {
  assertEquals(paced(null, at), { hour: '2026-09-22T15', sent: 1 })
  assertEquals(paced({ hour: '2026-09-22T15', sent: 7 }, at).sent, 8)
  assertEquals(paced({ hour: '2026-09-22T14', sent: CAP }, at).sent, 1)
  assertThrows(
    () => paced({ hour: '2026-09-22T15', sent: CAP }, at),
    Error,
    `${CAP} invitations this hour`,
  )
})
