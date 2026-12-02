import { equal, test } from '@yaks/testing'
import { running } from './agent.ts'
import type { Ctx } from './tools.ts'

// An Operator's call that outlasts it runs in an object, and the stages that
// run reported reach the Operator under the call that asked (T-5268).
test("an outlasting call hands its run's stages to the caller's turn", async () => {
  let objects = {
    idFromName: (name: string) => name,
    get: () => ({
      invokeOperator: () =>
        Promise.resolve({
          said: [{ entity: { eid: '$said' }, content: { body: 'shown' } }],
          timing: 'tool_preview_draft;dur=900',
        }),
    }),
  }
  let staged: [string, string][] = []
  let ctx = {
    env: { OUTLAST: objects },
    person: 'p',
    operatorScope: { space: 's', administrative: false, local: false },
    staged: (call: string, stages: string) => staged.push([call, stages]),
  } as unknown as Ctx
  let tool = {
    name: 'app_preview',
    outlasts: () => ({ key: 'k' }),
    run: () => Promise.reject(Error('ran in the caller')),
  } as never
  await running(ctx, tool)({}, 'call')
  equal(staged, [['call', 'tool_preview_draft;dur=900']])
})
