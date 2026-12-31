import { equal, test } from '@yaks/testing'
import { others, recovering } from './restart.ts'
import {
  killEvidence,
  reportUnit,
  sentExit,
  unitFailure,
} from './unit_failure.ts'

// What `yak-web@a.service` stopping cleanly leaves: user systemd lists the
// `active` units, of which `ready` hold their ready file, while the manager
// says `state`. Answers the report's name, or null for none.
let stop = async (
  unit: string,
  active: string[],
  ready: string[] = [],
  state = 'running',
) => {
  let count = await others(
    unit,
    '/run/user/1000/',
    (_, args) =>
      Promise.resolve({
        code: 0,
        stdout: args.includes('is-system-running')
          ? `${state}\n`
          : active.map((u) => `yak-web@${u}.service loaded active running\n`)
            .join(''),
      }),
    (path) =>
      Promise.resolve(
        ready.some((i) => path == `/run/user/1000/yak-web-${i}.ready`),
      ),
  )
  return unitFailure({ unit, result: 'success', others: count })?.name ?? null
}

for (
  let [name, active, ready, state, expected] of [
    [
      'an in-place restart of the only web',
      [],
      [],
      'running',
      'SystemdUnitAlone',
    ],
    [
      'a stop listed beside its own ready file',
      ['a'],
      ['a'],
      'running',
      'SystemdUnitAlone',
    ],
    [
      'a replacement started but not ready',
      ['b'],
      [],
      'running',
      'SystemdUnitAlone',
    ],
    ['a ready-first handover', ['b'], ['b'], 'running', null],
    ['a manager shutting down', [], [], 'stopping', null],
  ] as const
) {
  test(`a clean stop reports ${expected ?? 'nothing'} for ${name}`, async () => {
    equal(
      await stop('yak-web@a.service', [...active], [...ready], state),
      expected,
    )
  })
}

for (
  let [name, state, restarts, result, expected] of [
    ['a failed replacement systemd restarted', 'active', 1, 'success', null],
    ['one waiting to be restarted', 'activating', 1, 'success', null],
    ['one in its stop hooks after failing', 'deactivating', 0, 'signal', null],
    [
      'a first start not yet ready',
      'active',
      0,
      'success',
      'SystemdUnitAlone',
    ],
    [
      'one leaving cleanly after an old restart',
      'deactivating',
      1,
      'success',
      'SystemdUnitAlone',
    ],
  ] as const
) {
  test(`a clean stop beside ${name} reports ${expected ?? 'nothing'}`, async () => {
    let unit = 'yak-work@old.service'
    let back = await recovering(unit, (_, args) =>
      Promise.resolve({
        code: 0,
        // The stopping unit's own restarts never excuse it.
        stdout: args.includes('list-units')
          ? `${unit} loaded deactivating stop-post\nyak-work@new.service loaded ${state}\n`
          : args.includes(unit)
          ? 'ActiveState=active\nNRestarts=3\nResult=signal\n'
          : `ActiveState=${state}\nNRestarts=${restarts}\nResult=${result}\n`,
      }))
    equal(
      unitFailure({ unit, result: 'success', others: 0, recovering: back })
        ?.name ?? null,
      expected,
    )
  })
}

test('a unit that is no template instance is never asked about others', async () => {
  equal(
    await others('yak-restart.service', '/run', () => {
      throw new Error('not called')
    }),
    undefined,
  )
})

for (
  let result of [
    'timeout',
    'signal',
    'exit-code',
    'core-dump',
    'watchdog',
    'resources',
  ]
) {
  test(`a systemd ${result} reaches the reporter with exit metadata`, async () => {
    let exit = {
      unit: 'yak-web@probe.service',
      result,
      code: 'killed',
      status: 'KILL',
      invocation: 'invocation',
    }
    let reports: {
      name: string
      message: string
      tags: Record<string, string>
    }[] = []
    await reportUnit(exit, (error, tags) => {
      reports.push({ name: error.name, message: error.message, tags })
      return Promise.resolve()
    })
    equal(reports.length, 1)
    equal(reports[0].name, 'SystemdUnitFailure')
    equal(reports[0].tags, exit)
  })
}

test('successful and non-systemd exits do not report', async () => {
  equal(unitFailure({ unit: 'yak-web@probe.service' }), undefined)
  equal(
    unitFailure({
      unit: 'yak-web@probe.service',
      result: 'success',
      status: '143',
    }),
    undefined,
  )
  let calls = 0
  await reportUnit({ unit: 'yak-web@probe.service', result: 'success' }, () => {
    calls++
    return Promise.resolve()
  })
  equal(calls, 0)
})

test('unit output is invocation-scoped, bounded and stripped of terminal escapes', async () => {
  let { unitOutput } = await import('./unit_failure.ts')
  let calls: string[][] = []
  let text = await unitOutput({
    unit: 'probe.service',
    invocation: 'a'.repeat(32),
  }, (command, args) => {
    calls.push([command, ...args])
    return Promise.resolve({
      code: 0,
      stdout: '\x1b[31m' + 'x'.repeat(9000) + '\x1b[0m',
    })
  })
  equal(text, 'x'.repeat(8192))
  equal(calls[0].includes('_SYSTEMD_INVOCATION_ID=' + 'a'.repeat(32)), true)
  equal(calls[0].includes('_SYSTEMD_USER_UNIT=probe.service'), true)
})

test('unit output falls back for an unreadable journal and tolerates missing access', async () => {
  let { unitOutput } = await import('./unit_failure.ts')
  let calls: string[] = []
  let exit = { unit: 'probe.service', invocation: 'a'.repeat(32) }
  equal(
    await unitOutput(exit, (command) => {
      calls.push(command)
      return Promise.resolve({
        code: 0,
        stdout: command == 'sudo' ? 'startup failed\n' : '',
      })
    }),
    'startup failed',
  )
  equal(calls, ['journalctl', 'sudo'])
  equal(
    await unitOutput(exit, () => {
      throw new Error('no journal')
    }),
    '',
  )
  equal(
    await unitOutput({ unit: 'probe.service' }, () => {
      throw new Error('not called')
    }),
    '',
  )
})

test('unit failure report carries output without changing the error identity', async () => {
  let exit = { unit: 'probe.service', result: 'exit-code' }
  let seen = false
  await reportUnit(exit, (error, tags) => {
    equal(error.name, 'SystemdUnitFailure')
    equal(error.message, unitFailure(exit)?.message)
    equal(tags.stderr, 'Failed to start inspector: Address already in use')
    seen = true
    return Promise.resolve()
  }, () => Promise.resolve('Failed to start inspector: Address already in use'))
  equal(seen, true)
})

test('a unit killed by a signal reports the memory left and what an OOM killer logged', async () => {
  let files: Record<string, string> = {
    '/proc/meminfo': 'MemTotal: 24 kB\nMemFree: 1 kB\nMemAvailable: 2 kB\n',
    '/proc/pressure/memory': 'some avg10=40.72\n',
  }
  let asked: string[] = []
  let since: string | undefined
  let evidence = (exit: { unit: string; result?: string; status?: string }) =>
    killEvidence(exit, (command, args) => {
      asked.push(command)
      since = args.find((arg) => arg.startsWith('--since='))
      return Promise.resolve({
        code: command == 'sudo' ? 0 : 1,
        stdout: command == 'sudo' ? 'earlyoom: sending SIGKILL to 7\n' : '',
      })
    }, (path) => Promise.resolve(files[path]))
  let said: Record<string, string> = {}
  let exit = { unit: 'yak-work@a.service', result: 'signal', status: 'KILL' }
  await reportUnit(
    exit,
    (_, tags) => {
      said = tags
      return Promise.resolve()
    },
    () => Promise.resolve(''),
    evidence,
  )
  equal(said, {
    ...exit,
    memory: 'MemTotal: 24 kB\nMemAvailable: 2 kB\nsome avg10=40.72',
    killer: 'earlyoom: sending SIGKILL to 7',
  })
  equal(asked, ['journalctl', 'sudo'])
  equal(await evidence({ ...exit, result: 'exit-code' }), {})
  // Told to end by a killer's SIGTERM, a worker winds down and exits 143,
  // which its unit counts as a success.
  equal(
    (await evidence({ ...exit, result: 'success', status: '143' })).killer,
    'earlyoom: sending SIGKILL to 7',
  )
  equal(since, '--since=-2min')
  // A watchdog waits three quiet minutes before it kills, so its evidence
  // starts before them.
  equal(
    (await evidence({ ...exit, result: 'watchdog', status: 'ABRT' })).memory,
    'MemTotal: 24 kB\nMemAvailable: 2 kB\nsome avg10=40.72',
  )
  equal(since, '--since=-6min')
  equal(
    await killEvidence(
      exit,
      () => Promise.reject(new Error('no journal')),
      () => Promise.reject(new Error('no proc')),
    ),
    {},
  )
})

test('worker reports keep the exit status and known cause across unit replacements', async () => {
  let fault = async (instance: string, status: string, stderr: string) => {
    let key: unknown
    await reportUnit({
      unit: `yak-work@${instance}.service`,
      result: 'exit-code',
      code: 'exited',
      status,
    }, (error) => {
      key = (error as Error & { fault: string }).fault
      return Promise.resolve()
    }, () => Promise.resolve(stderr))
    return key
  }
  let signal = await fault('one', '138', '')
  let heap = await fault('two', '133', '# Fatal JavaScript out of memory')
  let panic = await fault('two', '1', 'Deno has panicked.')
  let drain = await fault(
    'two',
    '1',
    'yak work shutdown did not drain within 55s',
  )
  equal(new Set([signal, heap, panic, drain]).size, 4)
  equal(
    await fault('three', '1', 'yak work shutdown did not drain within 55s'),
    drain,
  )
})

test('an exit another machine sent reports its machine, output and cause', async () => {
  let failed = async (machine: string, said: string) => {
    let sent = sentExit(
      'bake.service',
      machine,
      `SERVICE_RESULT=exit-code\nEXIT_CODE=exited\nEXIT_STATUS=1\n\n${said}`,
    )
    let seen: [Error & { fault?: string }, Record<string, string>][] = []
    await reportUnit(sent.exit, (error, tags) => {
      seen.push([error, tags])
      return Promise.resolve()
    }, () => Promise.resolve(sent.output))
    return seen[0]
  }
  let [error, tags] = await failed(
    'docker',
    'step one\n\nmktemp: No space left on device\n',
  )
  equal(
    error.message,
    'systemd unit bake.service on docker failed: exit-code (exited 1)',
  )
  equal(tags.machine, 'docker')
  equal(tags.stderr, 'step one\n\nmktemp: No space left on device')
  let [smoke] = await failed('docker', 'smoke check failed')
  let [elsewhere] = await failed('other', 'smoke check failed')
  equal(new Set([error.fault, smoke.fault, elsewhere.fault]).size, 3)
})

test('a success another machine sent reports nothing', () => {
  let { exit } = sentExit('bake.service', 'docker', 'SERVICE_RESULT=success\n')
  equal(unitFailure(exit), undefined)
})
