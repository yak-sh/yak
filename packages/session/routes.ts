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
// wrote, a background task's notification, recalls nothing. One telling that a
// subagent ended, or the result of the call that ran it, is answered with the
// subagent's model and cost (./cost-line.ts).
//
// What the person said to an assistant somewhere else comes in here too
// (`POST /session/said`, ./said.ts).
//
// Any session's page is served here too (`GET /session/page/<id>`, ./page.ts).
//
// `/yak:continue` is answered here, before the harness asks its model
// anything (./continue.ts), and so is Claude Code's status line
// (`POST /session/status`, ./statusline.ts).
//
// A body that is not a hook event is the caller's mistake, refused with a
// 400. Anything else that goes wrong is thrown to the host, which reports it;
// the harness treats a failed hook as nothing to add and carries on.

import type { Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { system } from '@yaks/fp'
import { emptyRecall } from '@yaks/memory/earlier'
import type { Authenticate, Route } from '@yaks/api'
import { type Door, heard, type Hook } from './bus.ts'
import { hear } from './announce.ts'
import { agentCosts } from './cost-line.ts'
import type { Runner } from '@yaks/tools'
import { lifecycle } from './lifecycle.ts'
import { promptContext } from './prompt.ts'
import { recallTiming } from './hook-recall.ts'
import { RECALL, recall, type Recalling } from './recall.ts'
import { carryOn, continued } from './continue.ts'
import { statusLine } from './statusline.ts'
import { saidRoute } from './said.ts'
import { activityRoute } from './connected-work.ts'
import { PAGE_PATH } from './page-path.ts'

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

// What the subagents an event says ended cost, their transcripts read to the
// end first: the duty may not have reached their last request.
let costs = (g: Graph, event: Record<string, unknown>): Promise<string> =>
  agentCosts(g, event, async (session) => {
    let { caught } = await import('./service.ts')
    await caught(g, session)
  })

// A tool call's answer with `text` added to the context it gives.
let beside = (answer: object, text: string): object => {
  let said = (answer as {
    hookSpecificOutput?: { additionalContext?: string }
  }).hookSpecificOutput?.additionalContext
  return {
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: [said, text].filter(Boolean).join('\n'),
    },
  }
}

// The tools of Claude Code and Codex that can leave files changed.
let CHANGES = /^(Edit|MultiEdit|Write|NotebookEdit|Bash|apply_patch|shell)$/

// Which line of work an event came from: a subagent's context is its own.
let contextOf = (event: Record<string, unknown>): string =>
  `${event.session_id ?? ''} ${event.agent_id ?? ''}`.trim()

// What was said before about the lines a tool call's checkout has replaced
// (./before.ts). A harness that gave up on the answer is told again next time.
let prior = async (
  host: Recalling,
  event: Record<string, unknown>,
  reaches: () => Promise<boolean>,
): Promise<string> => {
  let name = event.hook_event_name, context = contextOf(event)
  let fresh = name == 'SessionStart' && event.source != 'resume'
  let changes = name == 'PostToolUse' && CHANGES.test(String(event.tool_name))
  if (!context || !changes && !fresh) return ''
  let { beforeIn } = await import('./before.ts')
  let before = beforeIn(host.graph, {
    meaning: () => host.meaning,
    report: (error) =>
      host.report?.(error, { tags: { step: 'words before', door: PATH } }),
  })
  if (fresh) return before.forget(context), ''
  let file = (event.tool_input as { file_path?: unknown } | undefined)
    ?.file_path
  let cwd = typeof file == 'string' && file.startsWith('/')
    ? file.slice(0, file.lastIndexOf('/')) || '/'
    : event.cwd
  if (typeof cwd != 'string' || !cwd) return ''
  let text = await before.said(cwd, () => ({ context }))
  if (!text || await reaches()) return text
  before.forget(context)
  return ''
}

// What the warming recall asks: any words a recall ranks, so it reads every
// screen a prompt's does.
let WARM = 'warm the recall screens before the first prompt'

// Any session's page as its reader sees it, and the stylesheet it wears. The
// kit loads with the first page asked for.
let pageRoutes = (
  host: { graph: Graph; who?: Authenticate },
): Route[] => [{
  method: 'GET',
  path: `${PAGE_PATH}/*`,
  says: 'a session’s conversation, what it is doing and its helpers',
  handle: async (request) => {
    let person = (await host.who?.(request))?.by ?? null
    let page = await import('./page.ts')
    let url = new URL(request.url)
    let said = ''
    try {
      said = decodeURIComponent(url.pathname.slice(PAGE_PATH.length + 1))
    } catch {
      // An address that is not one names no session.
    }
    let before = Number(url.searchParams.get('before') ?? NaN)
    let read = await page.readPage(
      page.seenBy(host.graph, { person }),
      said,
      Number.isSafeInteger(before) ? { before } : {},
    )
    return new Response(read ? page.drawPage(read) : page.missingPage(), {
      status: read ? 200 : 404,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'private, no-store',
      },
    })
  },
}, {
  method: 'GET',
  path: `${PAGE_PATH}.css`,
  handle: async () =>
    new Response(await (await import('./page.ts')).pageSheet(), {
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': 'max-age=300',
      },
    }),
}]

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
  host.early?.(() =>
    recall(host, null, 'warm').detailed(
      WARM,
      new Date((host.clock ?? system).now()).toISOString(),
    )
  )
  return [saidRoute(host), activityRoute(host), ...pageRoutes(host), {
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
        let ms = Math.max(0, Math.round(clock.now() - begun))
        let text = [
          promptContext(event, host.tailText),
          typeof event.transcript_path == 'string'
            ? recallTiming(recalled, ms)
            : '',
          recalled.text,
          await costs(host.graph, event),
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
      let said = await prior(host, event, () => open(request))
      let edge = await lifecycle(host, request, event)
      if (edge) return edge
      if (await hear(host.graph, hook)) return Response.json({})
      let cost = await costs(host.graph, event)
      let owed = await heard(host, hook as Hook, () => open(request))
      let more = [cost, said].filter(Boolean).join('\n\n')
      return Response.json(more ? beside(owed, more) : owed)
    },
  }]
}
