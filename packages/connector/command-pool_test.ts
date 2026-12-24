import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { CallError, renderCommands } from '@yaks/tools/errors'
import { type CommandReach, runCommand } from './command-pool.ts'

test('a missing command target gives the app listing in the caller’s spelling', async () => {
  let reach = {
    externalOnly: false,
    source: () => undefined,
    apps: () => Promise.resolve([]),
    seated: () => Promise.resolve([]),
    customers: () => Promise.resolve([]),
  } as unknown as CommandReach
  let error = await assertRejects(
    () => runCommand(reach, 'missing', 'run', {}),
    CallError,
  )
  assertEquals(error.commands?.map((ref) => ref.name), [
    'app_list',
    'app_list',
    'app_new',
  ])
  assertStringIncludes(error.message, 'app_list()')
  assertStringIncludes(
    renderCommands(
      error.message,
      error.commands,
      (ref) => `yak ${ref.name.replaceAll('_', ' ')}`,
    ),
    'yak app list',
  )
})
