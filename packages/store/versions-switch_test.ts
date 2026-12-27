import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { versionsSwitch, type VersionsSwitchHost } from './versions-switch.ts'

let made = (enable: VersionsSwitchHost['enable']) => {
  let versioned = false, did: string[] = []
  let on = versionsSwitch({
    versioned: () => versioned,
    set: (value) => void (versioned = value),
    prepare: () => Promise.resolve(void did.push('prepare')),
    enable: (failed) => (did.push('enable'), enable(failed)),
    restore: () => void did.push('restore'),
  })
  return { on, did, versioned: () => versioned }
}

test('everyone asking while a store turns waits for one switch', async () => {
  let { on, did, versioned } = made(() => {})
  await Promise.all([on(), on()])
  await on()
  assertEquals(did, ['prepare', 'enable'])
  assertEquals(versioned(), true)
})

test('a switch that fails leaves the store as it was, to be tried again', async () => {
  for (
    let enable of [
      (failed: (error: unknown) => void) => failed(new Error('full')),
      () => Promise.reject(new Error('full')),
    ]
  ) {
    let { on, did, versioned } = made(enable)
    await assertRejects(on, Error, 'full')
    assertEquals(versioned(), false)
    await assertRejects(on, Error, 'full')
    assertEquals(did.filter((d) => d == 'restore').length, 2)
  }
})
