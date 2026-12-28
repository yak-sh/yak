/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// The read side of one file-backed web or worker host. It composes the same
// graph over another SQLite WAL connection so a long query cannot hold the
// thread its requests and duties run on.
import { stacked } from './stack.ts'
import { channel, context, record, scope } from '@yaks/trace'
import { compose, facet, type Served } from './host.ts'
import type { Heard, Said } from './read_thread.ts'
import { thread } from './stall.ts'
import { readActivity, readOperations } from './read_activity.ts'
import { refreshing } from './refresh.ts'
import { statements } from '@yaks/sql'

let host: Promise<Served> | undefined
let activity: ReturnType<typeof readActivity> | undefined
let unrefresh = () => {}
// Whether a read is being answered, whose operation `activity` then names.
let reading = false
let tell = (heard: Heard) => {
  self.postMessage(heard)
  if ('id' in heard) activity?.done(heard.id)
}
// Where this thread is, so the reader can see how long a read here waited
// for a CPU while it runs.
let place = thread()
if (place) tell({ thread: place })
let errorOf = (cause: unknown) => {
  let error = cause instanceof Error ? cause : new Error(String(cause))
  return {
    name: error.name,
    message: error.message,
    details: Object.fromEntries(
      Object.entries(error).filter(([key]) => key != 'stack'),
    ),
  }
}

self.onmessage = ({ data }: MessageEvent<Said>) => {
  if ('start' in data) {
    activity = readActivity(data.activity)
    activity.say('composing the read-only graph')
    // Started, composed or not, before any read is answered: a read's time
    // begins here (./read_thread.ts).
    host = Promise.resolve().then(async () => {
      try {
        let { config, lent } = await stacked(data.start)
        let host = await compose(config, ['graph'], facet, {
          ...lent,
          process: false,
          readOnly: true,
        })
        // A worker answers reads for the server's life, so what its plugins
        // hold in memory is read now, before its first read waits on the
        // disk. One that fails is reported, and reads go to the disk as before.
        // Only a search reads what is held, so a keyed lane holds none of it.
        let load = data.keyed ? undefined : host.preload
        if (load) activity?.say('preloading what reads hold in memory')
        let failed = (error: unknown) =>
          host.report?.(error, { tags: { step: 'preload' } })
        await load?.().catch(failed)
        // And kept current, so a lane no search has asked in a while does
        // not read it all again for the next one (./refresh.ts).
        if (load) {
          unrefresh = refreshing(async () => {
            if (!reading) activity?.say('refreshing what reads hold in memory')
            try {
              await load()
            } finally {
              if (!reading) activity?.say('idle; waiting for a read')
            }
          }, { failed })
        }
        activity?.say('idle; waiting for a read')
        if (host.address != undefined) {
          tell({ address: host.address })
        }
        return host
      } finally {
        tell({ started: true })
      }
    })
    host.catch(() => {})
    return
  }
  if ('close' in data) {
    unrefresh()
    void host?.then((h) => h.close(), () => {}).finally(() => {
      tell({ closed: true })
      self.close()
    })
    return
  }
  void (async () => {
    let stop: (() => void) | undefined
    reading = true
    activity?.begin(data.id)
    try {
      if (!host) throw new Error('the reader was not started')
      activity?.say('waiting for the read-only graph to finish composing')
      let served = await host, graph = served.graph
      activity?.say(`entering graph.${data.op}`)
      stop = readOperations(graph, (text, past) => activity?.say(text, past))
      let call = data
      // A storage read begins no span of its own, so its statements are told
      // to the graph's channel here, and the operation `readOperations` shows
      // is the statement a read waits in, not only the read it entered.
      let query = () =>
        scope(context() ?? { channel: channel(graph) }, () => {
          switch (call.op) {
            case 'rawRead':
              return graph.storage.read(call.query, call.opts, call.comps)
            case 'rawRows':
              return graph.storage.rows(call.query, call.opts)
            case 'rawGet':
              return graph.storage.get(call.eids, call.comps, call.opts)
            case 'revision':
              return graph.storage.revision?.()
            case 'newest':
              return graph.storage.newest?.(call.comp)
            case 'buried':
              return graph.storage.buried?.(call.before, call.page) ??
                { eids: [] }
            case 'bindings': {
              if (!graph.storage.bindings) {
                throw new Error('this storage evaluates no bindings')
              }
              return graph.storage.bindings(...call.args)
            }
            case 'statement':
              return statements(served.storage).query(call.stmt)
            case 'tool': {
              let tool = served.registry.get(call.name)
              if (!tool?.readOnly) {
                throw new Error(`the reader has no read-only tool ${call.name}`)
              }
              return tool.run(call.call, graph)
            }
            case 'readable':
              return served.readable?.(call.answer) ?? call.answer

            case 'get':
              return graph.get(call.eids, call.comps, call.opts)
            case 'read':
              return graph.read(call.query, call.opts)
            case 'rows':
              return graph.rows(call.query, call.opts)
            case 'hits':
              return served.hits?.(call.words, call.opts?.limit ?? 20) ?? []
            case 'said':
              return served.said?.(call.words, call.found, call.opts.limit) ??
                []
            case 'meaning':
              return served.meaning?.(call.words, call.opts) ?? []
          }
        })
      if (!data.observed) {
        let value = await query()
        activity?.say('posting the read result to the main thread')
        tell({ id: data.id, value })
        return
      }
      // Catch inside the recorder so a refused/failed read returns its tree,
      // too, without turning an error into an independent worker report.
      let captured = await record(graph, () => {
        try {
          return Promise.resolve(query()).then(
            (value) => ({ value }),
            (error) => ({ error: errorOf(error) }),
          )
        } catch (error) {
          return Promise.resolve({ error: errorOf(error) })
        }
      }, { history: false })
      activity?.say('posting the read result and trace to the main thread')
      tell({
        id: data.id,
        ...captured.result,
        spans: captured.spans,
        origin: performance.timeOrigin,
      })
    } catch (error) {
      activity?.say('posting the read failure to the main thread')
      tell({ id: data.id, error: errorOf(error) })
    } finally {
      stop?.()
      reading = false
      activity?.say('idle; the read reply was posted')
    }
  })()
}
