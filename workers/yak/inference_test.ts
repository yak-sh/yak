// Executor availability controls admission; receipt access is independent of it.
import { equal, test } from '@yaks/testing'
import type { Reply } from '@yaks/model'
import { lending, RELEASE } from './inference.ts'
import type { Stored } from './facets/store.ts'

for (
  let version of [undefined, {}, { executor: RELEASE }, {
    executor: 'another',
    id: 'live',
  }, { executor: RELEASE, id: 'live' }]
) {
  test(`hosted admission checks bound release ${JSON.stringify(version)}`, async () => {
    let at = {
      app: 'app',
      env: {
        MODEL_RECEIPTS: {},
        ...version
          ? { MODEL: { version: () => Promise.resolve(version) } }
          : {},
      },
    } as unknown as Stored
    let executor = await lending(at, 'openrouter')
    equal(
      await executor?.available?.(),
      !!version && 'id' in version && version.executor === RELEASE,
    )
    equal(await lending(at, 'workers-ai'), undefined)
  })
}

// Replacing the executor must not re-submit an old pinned ask to the new
// release. The old executor can still complete, and its receipt can deliver.
test('a pinned ask waits for its old executor and resumes its receipt', async () => {
  let call = 'original-ask'
  let executor = 'yak-model-v5'
  let request = `inference/${executor}/${call}/request`
  let receipt = `inference/${executor}/${call}/receipt`
  let graph = {
    get: () => Promise.resolve([{ inference: { executor, request, receipt } }]),
  }
  let objects = new Map<string, object>()
  let sent: unknown[] = []
  let at = {
    app: 'app',
    graph,
    env: {
      MODEL_RECEIPTS: {
        get: (key: string) => {
          let value = objects.get(key)
          return Promise.resolve(
            value
              ? {
                etag: 'v',
                arrayBuffer: () =>
                  Promise.resolve(
                    new TextEncoder().encode(JSON.stringify(value)).buffer,
                  ),
              }
              : null,
          )
        },
      },
      MODEL: {
        version: () => Promise.resolve({ executor: RELEASE, id: 'live' }),
        submit: (job: unknown) => Promise.resolve(void sent.push(job)),
      },
    },
  } as unknown as Stored
  let lent = (await lending(at, 'openrouter'))!
  equal(await lent.resume(call), undefined)
  let reply: Reply = {
    id: 'reply',
    model: 'model',
    items: [{ kind: 'assistant', text: 'Recovered' }],
  }
  objects.set(receipt, { call, reply })
  equal(await lent.resume(call), reply)
  equal(sent, [])
})
