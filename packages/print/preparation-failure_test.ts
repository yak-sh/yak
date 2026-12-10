import { line, whole } from '@yaks/query'
import { store as client } from '@yaks/store'
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { idDoc } from '@yaks/id/vocab'
import { CallError, runner, toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { executionComputed } from '@yaks/tools/state'
import { start } from './document.ts'
import { products } from './layout.ts'
import { preparationRecovery } from './preparation-errors.ts'
import { documentStatus, prepareCommand } from './preparation-service.ts'
import type { ServicePorts, Who } from './service.ts'
import { printDoc, printRules } from './vocab.ts'

let manifest = { $defs: { ...printDoc.$defs, ...printRules.$defs } }

for (
  let { label, error } of [
    {
      label: 'CPU exception',
      error: new Error('Worker exceeded CPU time limit.'),
    },
    {
      label: 'HTML exception',
      error: new Error(
        '<!doctype html><title>Upstream failure</title><p>Private diagnostics</p>',
      ),
    },
    {
      label: 'caller refusal',
      error: new CallError('access', 'Command access was revoked'),
    },
  ]
) {
  test(`native ${label} stops its preparation and preserves the same resumable job`, async () => {
    // Every word and rule the app declares, as its store holds them, and the
    // platform's order its payment rule reads: a failed step's record reaches
    // each rule that reads a call's fault.
    let order = {
      component: true,
      properties: { quote: { type: 'string', ref: 'entity', death: 'keep' } },
    }
    let vocab = loadVocab(
      [
        toolsDoc,
        kernelDoc,
        provenanceDoc,
        idDoc,
        { $defs: { order } },
        manifest,
      ],
      [kernelKeywords],
    )
    let g = graph({
      vocab,
      storage: ram(vocab, { computed: executionComputed }),
    })
    g.install()
    let reported: unknown[] = []
    let native = runner(g, {
      tools: [{
        name: 'print_prepare_step',
        description: 'Fixture hard failure',
        inputSchema: { type: 'object', properties: {} },
        run: () => {
          throw error
        },
      }],
      report: (error) => {
        reported.push(error)
      },
    })
    await native.ensure()
    let job = crypto.randomUUID(), call = crypto.randomUUID()
    let who: Who = { person: crypto.randomUUID(), seller: crypto.randomUUID() }
    let state = start(products.text, {
      title: 'Saved book',
      markdown: 'Kept text',
    })
    await g.apply([{
      entity: { eid: job },
      print_preparation: {
        ...who,
        state,
        run: crypto.randomUUID(),
        continuation: call,
      },
    }])
    let landed = await native.call({
      entity: { eid: call },
      call: { to: toolEid('print_prepare_step'), source: job, args: {} },
    })
    let store = {
      async fetch(path: string, init?: RequestInit) {
        let url = new URL(path, 'https://fixture.invalid')
        if (url.pathname === '/query') {
          return Response.json(await g.read(whole(url.searchParams.get('q')!)))
        }
        return Response.json(
          await g.apply(JSON.parse(String(init?.body)).entities),
        )
      },
    }
    let ports = {
      store: client(store),
      preview: true,
    } as unknown as ServicePorts
    let failed = await documentStatus(ports, { document: job }, who)
    equal(failed.pending, false)
    equal(
      'error' in failed ? failed.error : undefined,
      error instanceof CallError ? error.message : preparationRecovery,
    )
    if (!(error instanceof CallError)) {
      equal(landed.find((row) => row.exception)?.exception, {
        type: error.name,
        value: error.message,
      })
      equal(reported[0], error)
    }
    equal(reported.length, error instanceof CallError ? 0 : 1)
    let resumed = await prepareCommand(ports, { document: job }, who)
    equal(resumed.id, job)
    equal(resumed.pending, true)
    let fault = landed.find((row) => row.exception || row.refusal)!
    await g.apply([{ ...fault, entity: { eid: crypto.randomUUID() } }], {
      trusted: true,
    })
    equal((await documentStatus(ports, { document: job }, who)).pending, true)
    let [saved] = await g.read(line`.entity.eid=${job}`)
    equal((saved.print_preparation as { state: unknown }).state, state)
    equal(saved.print_preparation_failed, undefined)
    let current =
      (saved.print_preparation as { continuation: string }).continuation
    equal(current === call, false)
    await g.apply([{
      entity: { eid: current },
      interrupted: { code: 'transport' },
    }], { trusted: true })
    let interrupted = await documentStatus(ports, { document: job }, who)
    equal(interrupted.pending, false)
    equal(
      'error' in interrupted ? interrupted.error : undefined,
      'Preparation was interrupted. Resume the saved document.',
    )
  })
}
