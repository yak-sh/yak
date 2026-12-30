import { clock, equal, test, throws } from '@yaks/testing'
import { crossed } from '../durable-object/testing.ts'
import { outlasted } from './outlasted-call.ts'
import { watching } from '@yaks/workerd/waits'

let body = (text: string) => ({
  said: [{ entity: { eid: '$said' }, content: { body: text } }],
})

test('the previous release can answer on its legacy RPC', async () => {
  let sends = 0
  let missing = crossed(
    new TypeError('The RPC receiver does not implement the method "invoke".'),
  )
  let objects = {
    idFromName: (name: string) => name,
    get: () => ({
      call: () => {
        sends++
        return Promise.resolve({ ...body('deployed'), asked: 'T' })
      },
      invoke: () => Promise.reject(missing),
      invokeOperator: () => Promise.reject(missing),
      recoverOperator: () => Promise.reject(missing),
      effect: () => Promise.resolve(),
      issue: () => Promise.resolve(),
      issued: () => Promise.resolve(undefined),
    }),
  }
  let asked = { tool: 'app_deploy', args: {}, person: 'p' }
  equal(await outlasted(objects, 'k', asked), body('deployed').said)
  equal(sends, 1)
  await throws(
    () =>
      outlasted(
        {
          ...objects,
          get: () => ({
            ...objects.get(),
            invoke: () => Promise.reject(Error('other fault')),
          }),
        },
        'k',
        asked,
      ),
    'other fault',
  )
  let time = clock()
  let attempts = 0
  let retried = outlasted(
    {
      ...objects,
      get: () => ({
        ...objects.get(),
        invoke: () =>
          Promise.reject(
            ++attempts == 1
              ? Error('Durable Object reset because its code was updated.')
              : missing,
          ),
      }),
    },
    'k',
    asked,
    undefined,
    undefined,
    undefined,
    time,
  )
  let refused = throws(() => retried, missing.message)
  await time.advance(100)
  await refused
  equal(sends, 1)
})

test('the door says a late answer was asked earlier, and a refusal stays one', async () => {
  let objects = (heard: unknown) => ({
    idFromName: (name: string) => name,
    get: () => ({
      call: () => Promise.resolve(heard as never),
      invoke: () => Promise.resolve(heard as never),
      invokeOperator: () => Promise.resolve(heard as never),
      recoverOperator: () => Promise.resolve(heard as never),
      effect: () => Promise.resolve(),
      issue: () => Promise.resolve(),
      issued: () => Promise.resolve(undefined),
    }),
  })
  let asked = { tool: 'app_deploy', args: { app: 'yak-sh' }, person: 'p' }
  let [late] = await outlasted(
    objects({ ...body('deployed v42'), asked: 'T', late: true }),
    'k',
    asked,
  )
  // A caller polling until the answer stops saying "still running" stops
  // here, rather than starting a run of its own on every late answer.
  let text = (late.content as { body: string }).body
  equal(
    [/asked at T\b/.test(text), text.endsWith('\ndeployed v42')],
    [true, true],
  )
  equal(text.includes('still running'), false)
  let [running] = await outlasted(objects({ running: 'T' }), 'k', asked)
  equal((running.output as { value: unknown }).value, {
    running: true,
    asked: 'T',
  })
  let [waking] = await outlasted(
    objects({ running: 'T', doing: 'the sandbox is waking' }),
    'k',
    { ...asked, tool: 'sandbox_shell' },
    'The sandbox is preparing or running your command.',
  )
  equal(
    (waking.content as { body: string }).body,
    'sandbox_shell asked at T is still running: the sandbox is waking. Call ' +
      'sandbox_shell again with the same arguments: it waits up to 40 ' +
      'seconds for the answer, so call it now without waiting first.',
  )
  equal((waking.output as { value: unknown }).value, {
    running: true,
    asked: 'T',
    doing: 'the sandbox is waking',
  })
  let [preparing] = await outlasted(
    objects({ running: 'T' }),
    'k',
    { ...asked, tool: 'sandbox_shell' },
    'The sandbox is preparing or running your command.',
  )
  equal(
    (preparing.content as { body: string }).body,
    'The sandbox is preparing or running your command. Call sandbox_shell ' +
      'again with the same arguments: it waits up to 40 seconds for the ' +
      'answer, so call it now without waiting first.',
  )
  let headers: string[] = []
  let refused = await outlasted(
    objects({
      refused: { code: 'limit', text: 'no' },
      asked: 'T',
      timing: 'tool_preview_link;dur=12',
    }),
    'k',
    asked,
    undefined,
    undefined,
    (header) => headers.push(header),
    clock(),
  ).catch((e) => [e.name, e.code, e.message])
  equal(refused, ['CallError', 'limit', 'no'])
  equal(headers, ['outlast_rpc;dur=0, tool_preview_link;dur=12'])
})

test("a pickup's wait on the run is the waited stage, beside the run's own", async () => {
  let time = clock(0)
  let objects = (heard: unknown) => ({
    idFromName: (name: string) => name,
    get: () => {
      let answer = async () => (await time.advance(40_000), heard as never)
      return {
        call: answer,
        invoke: answer,
        invokeOperator: answer,
        recoverOperator: answer,
        effect: () => Promise.resolve(),
        issue: () => Promise.resolve(),
        issued: () => Promise.resolve(undefined),
      }
    },
  })
  let header = async (heard: unknown, pickup?: string) => {
    let headers: string[] = []
    await outlasted(
      objects(heard),
      'k',
      { tool: 'sandbox_wait', args: {}, person: 'p', pickup },
      undefined,
      undefined,
      (h) => headers.push(h),
      time,
    )
    return headers
  }
  let done = { ...body('exit 0'), asked: 'T', timing: 'tool_exec;dur=900' }
  equal(await header(done, 'T'), [
    'outlast_rpc;dur=40000, tool_exec;dur=900, waited;dur=40000',
  ])
  equal(await header({ running: 'T' }, 'T'), [
    'outlast_rpc;dur=40000, waited;dur=40000',
  ])
  equal(await header(done), ['outlast_rpc;dur=40000, tool_exec;dur=900'])
  equal(await header({ running: 'T' }), ['outlast_rpc;dur=40000'])
})

test('a call asked late in its request waits only until the request must answer', async () => {
  let time = clock(0)
  let waited: (number | undefined)[] = []
  let objects = {
    idFromName: (name: string) => name,
    get: () => {
      let answer = (
        _: unknown,
        __?: unknown,
        asked?: { patience?: number },
      ) => (
        waited.push(asked?.patience), Promise.resolve({ running: 'T' } as never)
      )
      return {
        call: answer,
        invoke: answer,
        invokeOperator: answer,
        recoverOperator: answer,
        effect: () => Promise.resolve(),
        issue: () => Promise.resolve(),
        issued: () => Promise.resolve(undefined),
      }
    },
  }
  let asked = { tool: 'app_deploy', args: {}, person: 'p' }
  let ask = (after: number, patience?: number) =>
    watching(
      async () => {
        await time.advance(after)
        await outlasted(
          objects,
          'k',
          { ...asked, patience },
          undefined,
          undefined,
          undefined,
          time,
        )
        return new Response()
      },
      50_000,
      () => new Response(),
      time,
    )
  for (let [after, patience] of [[0], [17_000], [45_000], [0, 5_000]]) {
    await ask(after!, patience)
  }
  await outlasted(objects, 'k', asked, undefined, undefined, undefined, time)
  equal(waited, [40_000, 23_000, 0, 5_000, 40_000])
})
