import type { Bundle } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools/result'
import { goSteps } from '@yaks/operator/operator-go-step'
import { withDrafts } from './operator-host.ts'
import { operatorMemory } from './operator-testing.ts'

// A turn as the checks space's Operator kept it (T-8008, round 3): asked on
// the live page to change a heading in a draft, it read the app through
// code_mode and then patched main.tsx, which opened draft cd85ee42.
let session = '9028176a-4fef-8f75-8a3e-802146d57cd2'
let draft = 'cd85ee42-ffba-8fb9-91b3-a3827f0e602a'
let entry = (seq: number) => ({ session, seq })
let intake = '96238d85-61b0-8d9b-ab73-057f88a37d4e'
let read = '6bf2b749-da9e-4916-91eb-f683e0aa9e15'
let patch = 'e798036d-c8d6-4158-82cd-31b3fb13598e'
let patched = '7d7cc276-ae74-8c19-99f1-91187eeb8b6c'
let call = (eid: string, seq: number, name: string, args: object): Bundle => ({
  entity: { eid },
  entry: entry(seq),
  call: { to: toolEid(name), name, args },
})
// The lines as a conversation's socket reads them: a result by the call it
// answers alone, never its value (operator-host.ts `SLIM`).
let lines: Bundle[] = [
  { entity: { eid: intake }, entry: entry(4008), intake: { source: '' } },
  call(read, 4026, 'code_mode', { script: 'tools.yaks.commands({app})' }),
  {
    entity: { eid: 'e6ef2ecf-9e10-844e-98ae-90ec956f371d' },
    entry: entry(4028),
    result: { call: read },
  },
  call(patch, 4030, 'app_files', {
    app: 'checks/t8008-lists',
    draft: 'new',
    op: 'patch',
    path: 'main.tsx',
  }),
  { entity: { eid: patched }, entry: entry(4031), result: { call: patch } },
]

test("a live step offers the draft an app write opened, though its lines are read without their results' values", async () => {
  let store = operatorMemory()
  // The patch's answer as it was stored: the draft in its output's value.
  await store.g.apply([{
    entity: { eid: patched },
    result: {
      call: patch,
      ms: 1835,
      value: {
        result: [{
          entity: { eid: '73703612-2416-4fb8-8c38-1694353d1b17' },
          content: { body: 'patched main.tsx' },
          output: { source: patch, value: { draft } },
        }],
      },
    },
  }])
  equal(goSteps(lines, 4029, 'checks')[0]?.to, {
    kind: 'app',
    app: 't8008-lists',
  })
  equal(goSteps(await withDrafts(store, lines), 4029, 'checks'), [{
    turn: intake,
    at: `${session}:4031`,
    to: { kind: 'draft', app: 't8008-lists', draft },
    following: 'worked',
  }])
})
