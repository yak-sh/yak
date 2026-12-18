// The hook door, exported as `@yaks/session/routes`: where a harness reports
// each tool call of a session it runs (Claude Code's HTTP hook, installed by
// ./hooks.ts), and hears back what the bus owes that session (./bus.ts
// `heard`). A harness runs many contexts under one session id, and only its
// hook says which context an event came from, so this is the one place the
// session's own line of work can be told from its subagents: before a call,
// the hook says which run makes it, and a door the call then reaches writes
// as that run (./announce.ts).
//
// A prompt is answered with its transcript's timing and, beside it, what the
// configured person said, kept and decided before on the same subject
// (@yaks/memory/earlier). The recall includes reads that finish within
// RECALL ms. A prompt the harness
// wrote, a background task's notification, recalls nothing.
//
// What the person said to an assistant somewhere else comes in here too
// (`POST /session/said`, ./said.ts).
//
// `/yak:continue` is answered here, before the harness asks its model
// anything (./continue.ts), and so is Claude Code's status line
// (`POST /session/status`, ./statusline.ts).
//
// A body that is not a hook event is the caller's mistake, refused with a
// 400. Anything else that goes wrong is thrown to the host, which reports it;
// the harness treats a failed hook as nothing to add and carries on.

import type { Host } from '@yaks/host'
import { system } from '@yaks/fp'
import { emptyRecall } from '@yaks/memory/earlier'
import type { Authenticate, Route } from '@yaks/api'
import { type Door, heard, type Hook } from './bus.ts'
import { hear } from './announce.ts'
import type { Runner } from '@yaks/tools'
import { lifecycle } from './lifecycle.ts'
import { promptContext } from './prompt.ts'
import { recallTiming } from './hook-recall.ts'
import { RECALL, recall, type Recalling } from './recall.ts'
import { carryOn, continued } from './continue.ts'
import { statusLine } from './statusline.ts'
import { saidRoute } from './said.ts'
import { activityRoute } from './connected-work.ts'

export { RECALL }

/** Where the harness posts its hook events. */
export let PATH = '/session/hook'

/** Where Claude Code's status line posts what it was handed. */
export let STATUS = '/session/status'

// Whether the harness still waits for this answer. It gives up on a hook after
// its timeout (2 s, ./hooks.ts), and Deno tells a handler its client hung up
// only once the event loop turns, so the door lets it turn before asking.
let open = (request: Request): Promise<boolean> =>
  new Promise((done) => setTimeout(() => done(!request.signal.aborted)))

// A prompt the harness wrote itself: Claude Code submits a finished
// background task's notification as a prompt. It is nobody's words, so
// nothing was said before on its subject.
let NOTICE = /^\s*<task-notification>/

// What the warming recall asks: any words a recall ranks, so it reads every
// screen a prompt's does.
let WARM = 'warm the recall screens before the first prompt'

/** How long a web goes without a prompt's recall before it recalls once to
 * keep what a recall reads warm: inside the five minutes Ollama keeps a model
 * loaded after its last request by default. */
export let REWARM = 4 * 60_000

/** `POST /session/hook`: one hook event in, the context it adds out. */
export let routes = (
  host: Door & Recalling & {
    who?: Authenticate
    runner?: Runner
    text?: Host['text']
    tailText?: Host['tailText']
    early?: Host['early']
  },
  { wait = RECALL }: { wait?: number } = {},
): Route[] => {
  // A new process's first recall reads its screens cold: on the box it took
  // 616-660 ms of the prompt's 700, and one past it lost the person's words.
  // One recall made as the host warms, before a web taking over a port
  // listens, brought the first prompt's to 446-460 ms (T-7729).
  //
  // What it warmed goes cold again while no prompt comes. The first prompt
  // after hours with none recalled nothing in 700 ms (Dec 17 13:37Z after
  // 15 h, 19:48Z after 2 h 21 min, Dec 18 02:29Z after 5 h), while the
  // prompts after each took 300-530 ms, and one after 26 min took 342 ms
  // (bug 672b794e). Other work kept writing meanwhile, so what went cold is
  // what only a recall reads: the person's screen's pages, or the embedding
  // model where nothing else asked it. So a web recalls once more whenever
  // {@link REWARM} ms pass with no prompt.
  let clock = host.clock ?? system
  let cancel = () => {}
  let warm = () =>
    recall(host, null, 'warm').detailed(
      WARM,
      new Date(clock.now()).toISOString(),
    )
  let stopping = host.stopping
  let rearm = host.early && stopping
    ? () => {
      cancel()
      if (stopping.aborted) return
      cancel = clock.after(REWARM, () =>
        void warm().catch((error) =>
          host.report?.(error, { tags: { step: 'recall', door: 'warm' } })
        ).finally(rearm))
    }
    : () => {}
  stopping?.addEventListener('abort', () => cancel(), { once: true })
  host.early?.(() => warm().finally(rearm))
  return [saidRoute(host), activityRoute(host), {
    method: 'POST',
    path: STATUS,
    handle: async (request) => {
      // It writes plan readings: a browser's cross-origin post is no status
      // line.
      if (request.headers.has('origin')) {
        return new Response('', { status: 403 })
      }
      let status: unknown = await request.json().catch(() => null)
      if (!status || typeof status != 'object' || Array.isArray(status)) {
        return new Response('', { status: 400 })
      }
      return new Response(await statusLine(host.graph, status))
    },
  }, {
    method: 'POST',
    path: '/session/earlier',
    handle: async (request) => {
      // This door carries private historical words; apply the host's identity
      // boundary just as the graph read door does. Browser cross-origin posts
      // are not prompt hooks.
      if (request.headers.has('origin')) {
        return new Response('', { status: 403 })
      }
      await host.who?.(request)
      let input = await request.json().catch(() => null)
      if (typeof input?.words != 'string' || typeof input?.before != 'string') {
        return new Response('', { status: 400 })
      }
      return new Response(
        await recall(host, null, '/session/earlier').said(
          input.words,
          input.before,
        ),
      )
    },
  }, {
    method: 'POST',
    path: PATH,
    handle: async (request) => {
      let hook: unknown = await request.json().catch(() => null)
      if (!hook || typeof hook != 'object' || Array.isArray(hook)) {
        return Response.json(
          { error: 'a hook event is a JSON object' },
          { status: 400 },
        )
      }
      // A prompt's context is its transcript's timing, read as the CLI reads it
      // (./cli.ts), and what its person said before, within `wait`.
      let event = hook as Record<string, unknown>
      if (event.hook_event_name == 'UserPromptSubmit') {
        let words = typeof event.prompt == 'string' ? event.prompt : ''
        let asked = continued(words)
        if (asked) {
          return Response.json({
            decision: 'block',
            reason: await carryOn(host, request, event, asked),
          })
        }
        let clock = host.clock ?? system
        let begun = clock.now()
        let recalled = NOTICE.test(words)
          ? emptyRecall()
          : await recall(host, wait, PATH).detailed(
            words,
            new Date(begun).toISOString(),
          )
        // Only a recall that read the screens keeps them warm: a skipped
        // prompt (a notice, or too few words to search) read nothing, and
        // putting the warming off for it let the screens go cold. Three
        // skipped prompts after a recall at 21:25:12Z pushed the warming to
        // 21:32:53Z, and the prompt at 21:31:08Z, 5 min 56 s after the last
        // read, recalled nothing in 700 ms (bug 672b794e).
        if (recalled.attempted) rearm()
        let ms = Math.max(0, Math.round(clock.now() - begun))
        let text = [
          promptContext(event, host.tailText),
          typeof event.transcript_path == 'string'
            ? recallTiming(recalled, ms)
            : '',
          recalled.text,
        ].filter(Boolean).join('\n\n')
        return Response.json(
          text
            ? {
              hookSpecificOutput: {
                hookEventName: 'UserPromptSubmit',
                additionalContext: text,
              },
            }
            : {},
        )
      }
      let edge = await lifecycle(host, request, event)
      if (edge) return edge
      if (await hear(host.graph, hook)) return Response.json({})
      return Response.json(
        await heard(host, hook as Hook, () => open(request)),
      )
    },
  }]
}
