// The Operator chat page's conversation in the browser, mounted over what the
// server drew (operator-talk.ts `Talk`), as part of `_talk.js`
// (operator-rows.ts). Only page code imports it: the Workers program checks
// what the server draws with the runtime's globals, which have no DOM, so the
// DOM half of a module lives in its `-browser` file.
import { createElement as h } from 'react'
import { line } from '@yaks/query'
import { type AppView, covering } from './operator-reply-view.ts'
import type { Hearing } from './operator-talk.ts'
import { BROWSER_VOICE, turns } from './operator-voice.ts'
import { chatApp, type ChatMark, replyPreview } from './operator-replies.ts'
import type { ReplyReference } from './entry-actions.ts'
import type { MarkedApp } from '@yaks/platform/routes'
import { hydrate, render } from '@yaks/react/draw'
import { Host } from '@yaks/markdown'
import { searchConversation } from './operator-search-browser.ts'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { operatorPartWords, parted } from './operator-part.ts'
import { updateWords } from '@yaks/dashboard/vocab'
import { liveParts } from './operator-part-browser.ts'
import { Pressing } from './views.ts'
import type { Bundle } from '@yaks/graph'
import { isPromise } from '@yaks/fp'
import { replicate } from '@yaks/sync'
import type { VocabDoc } from '@yaks/vocab'
import { docs as uxDocs } from '@yaks/ux/vocab'
import {
  conversed,
  conversingOf,
  drawnAt,
  isOpen,
  Loading,
  TAKE,
  UNFETCHED,
} from '@yaks/ux/conversation'
import { Button, Notice } from '@yaks/ui/parts'
import { DrawnAt } from '@yaks/ui/Time'
import { retryLoading } from '@yaks/ui/interaction'
import { refreshing } from '@yaks/ux/refresh'
import { type Filed } from '@yaks/session/conversation'
import { opening, unsaid } from '@yaks/session/conversation-data'
import { inputOf } from '@yaks/session/intake'
import {
  CHAT_SESSION,
  FOLD_RETRY,
  type Kept,
  type Lines,
  type OpenedFold,
  standsFor,
} from './operator-draw.ts'
import {
  drawnFrom,
  heard,
  type Held,
  prior,
  readerAt,
  removed,
  replyFold,
  reread,
  type Stepped,
  stepped,
  Talk,
  type TalkProps,
  type TalkRead,
  typingAt,
} from './operator-conversation.ts'

/** The conversation the server drew under `at`, as the page holds it. */
export let parsed = (at: ParentNode): Held | null => {
  let talk = at.querySelector('[data-task]') as HTMLElement | null
  if (!talk) return null
  let list = talk.querySelector('.Transcript_Lines')
  let rows = [...list?.children ?? []].filter((r) => r.id.startsWith('row-'))
  let activity = talk.querySelector('.Transcript_Activity')
  for (let row of activity?.children ?? []) {
    if (!row.hasAttribute('data-transient')) continue
    let before = rows.findIndex((r) =>
      r.id == 'row-' + row.getAttribute('data-before')
    )
    rows.splice(before < 0 ? rows.length : before, 0, row)
  }
  let d = talk.dataset
  return {
    task: d.task!,
    ...d.from != null ? { from: d.from } : {},
    now: talk.querySelector('[data-now]')?.textContent ?? '',
    pending: d.pending != null,
    ...d.doing ? { doing: d.doing } : {},
    ...d.turnSince ? { since: d.turnSince } : {},
    ...d.stages ? { stages: d.stages.split(' ') } : {},
    earlier: Number(d.earlier ?? 0),
    ...d.more != null ? { more: true } : {},
    lines: rows.map((r) => ({
      id: r.id.slice('row-'.length),
      at: r.getAttribute('data-line-at') ?? undefined,
      ...r.hasAttribute('data-line-seq')
        ? { seq: Number(r.getAttribute('data-line-seq')) }
        : {},
      of: r.getAttribute('data-line-of')?.split(','),
      ...chatMark(r),
      html: r.querySelector(':scope > .Transcript_Content')?.innerHTML ??
        r.innerHTML,
      ...r.querySelector('.Transcript_Bubble') ? { mine: true } : {},
      // a helper's row while the helper works
      ...r.querySelector('.Transcript_Entry-helper [data-going]')
        ? { live: true }
        : {},
      ...r.hasAttribute('data-transient') ? { transient: true } : {},
      ...r.querySelector(
          ':scope > .Transcript_Content > .Transcript_Entry-step > .More-running',
        )
        ? { running: true }
        : {},
    })),
    beside: { tools: {}, helpers: [], offers: {}, called: d.called },
  }
}

let chatMark = (row: Element) => {
  let entry = row.querySelector('.Transcript_Entry')
  let text = entry?.getAttribute('data-chat')
  let is = (['step', 'notice', 'helper', 'theirs'] as const).find((kind) =>
    entry?.classList.contains('Transcript_Entry-' + kind)
  )
  return { is, ...text ? { chat: JSON.parse(text) as ChatMark } : {} }
}

/** The page graph's words: the store's (operator-words.ts `pageDocs`), and
 * where the reader is, unless the store speaks those too. */
export let pageWords = (words: VocabDoc[]): VocabDoc[] =>
  words.some((d) => d.$defs?.Conversation) ? words : [...words, ...uxDocs]

/** What the page does to its conversation. */
export type Talking = ReturnType<typeof mountTalk>

/**
 * The conversation mounted over what the server drew in `box`, in the tab's
 * page graph (@yaks/dashboard/page-graph), drawn for `person` and grown with
 * the store's `words` (`_words.js`, yaks.app's assets.ts): a step's frame (`heard`), a
 * reply's words as written so far (`typed`), a whole read (`read`, the
 * `operatorReading` answer) and
 * Stop pressed (`stopped`).
 * `newest` takes them back; `older` reads the lines before the sequence
 * `before` when the conversation wants
 * lines the page does not hold. A fold drawn closed
 * holding only `Loading…` (@yaks/ux `Disclosure` `lazy`) in a line held as
 * the server drew it opens at once, and `unfold` fetches that line's entries
 * with the outside chat the fold opens whole (`OpenedFold`), from which it is drawn
 * here from then on; a fetch that fails says so in the
 * fold, with a retry, and goes to `onError`.
 */
export let mountTalk = (
  {
    box,
    words,
    person,
    mentions,
    pane,
    older,
    query,
    unfold,
    retry,
    onError = (e) => globalThis.reportError?.(e),
    clock = () => new Date().toISOString(),
    threaded,
    visitor = false,
    graph = pageGraph,
    space,
    say,
    press,
    carded,
  }: {
    box: HTMLElement
    words: VocabDoc[]
    person: string
    mentions?: string
    pane?: () => HTMLElement | null
    query?: Parameters<typeof searchConversation>[1]
    older?: (
      before: string,
      signal: AbortSignal,
    ) => Promise<string | TalkRead | undefined>
    unfold?: (fold: OpenedFold, signal: AbortSignal) => Promise<Lines | null>
    retry?: (request: string) => Promise<void>
    onError?: (error: Error) => void
    clock?: () => string
    threaded?: {
      root: string
      app?: AppView
      space?: string
      onlyApp?: boolean
      enabled?: boolean
    }
    /** a visitor's first build: its stages stand for its steps
     * (./build-stages.ts) */
    visitor?: boolean
    graph?: typeof pageGraph
    /** the space's eid, whose Operator store a reply's parts are read from;
     * without it they stay as the server drew them */
    space?: string
    /** sends words as the person's message: a form they sent on a part */
    say?: (words: string) => void
    /** writes a press of an approval's card, answered with its row
     * (./views.ts `Pressing`) */
    press?: (press: Bundle) => Promise<Bundle[]>
    /** the space's address and zone, so a part that is one of the person's
     * Updates is drawn as its card; without it, as its row */
    carded?: { slug: string; apex: string; operator?: string }
  },
): {
  close: () => void
  focus: (next?: AppView | MarkedApp) => void
  task: () => string | undefined
  latestReply: () => string | undefined
  working: () => boolean
  doing: () => string | undefined
  from: () => string | undefined
  heard: (o: Stepped & { caption?: string; writing?: boolean }) => void
  hearing: (heard: Hearing[]) => void
  typed: (text: string, chat?: ChatMark, shown?: () => void) => void
  read: (said: string | TalkRead) => string[]
  removed: (ids: string[]) => void
  sent: (
    request: string,
    text: string,
    files?: string[],
    shown?: Filed[],
    replyTo?: ReplyReference,
  ) => () => void
  stopped: () => () => void
} => {
  let app = threaded?.app
  let threads = (task: string) =>
    threaded && task == threaded.root && (threaded.enabled !== false || app)
      ? threaded
      : undefined
  let front = graph(
    [...pageWords(words), ...space ? [operatorPartWords, updateWords] : []],
    person,
  )
  let parts = space
    ? liveParts(
      front,
      space,
      mentions,
      undefined,
      say,
      press,
      carded && {
        person,
        apex: carded.apex,
        spot: { eid: space, slug: carded.slug, operator: carded.operator },
      },
    )
    : undefined
  // What the store sent, and what the page holds of its own, put in the page
  // graph as @yaks/sync puts a server's rows there (its `replicate`), so none
  // of it is sent back as the page's write; and `then` once it
  // is in: at once over a memory store, or once the graph has landed what it
  // was landing before (a frame of the tab's other watches).
  let put = (bundles: Bundle[], then = () => {}) => {
    let landed = replicate(front.graph, bundles)
    if (isPromise(landed)) landed.then(then, onError)
    else then()
  }
  let held = parsed(box)
  // The moment the server drew it about, which hydrating over it reads as
  // now, so its ages and dividers are the server's until it has hydrated.
  let drawn = drawnAt(box)
  // The conversation an answer holds: as data, or as the HTML a server on
  // other code still draws.
  let parse = (said?: string | TalkRead): TalkRead | null => {
    if (typeof said != 'string') return said ?? null
    let made = box.ownerDocument.createElement('template')
    made.innerHTML = said
    let read = parsed(made.content)
    return read && { ...read, entries: [] }
  }
  // The lines the conversation wants (`Conversation{take}`), and those it
  // holds.
  let wanted = 0
  let kept = () => held?.lines.filter((l) => !l.live && !l.transient) ?? []
  // The tab's page graph may hold this conversation's own state from an
  // earlier visit to it: the page as the server drew it now is what stands,
  // the reader at the newest line, drawing every line the server drew, and
  // each fold as it was drawn.
  let drew = kept().length
  put([
    ...held
      ? [{
        entity: { eid: readerAt(held.task) },
        Conversation: drew > TAKE ? { take: drew } : null,
      }]
      : [],
    ...[...box.querySelectorAll('[data-disclosure]')].map((fold) => ({
      entity: { eid: fold.getAttribute('data-disclosure')! },
      Disclosure: fold.hasAttribute('open') ? { open: true } : null,
    })),
  ])
  // Earlier lines, read a window of the store's entries at a time (its
  // newest before the earliest the page holds), so each read costs the same
  // however far back the reader goes. A line can draw many entries, so a
  // window can bring fewer lines than wanted, or none: it reads the next
  // until it holds as many as wanted or the store holds no earlier ones. A
  // read that fails is reported and tried again (@yaks/ux/refresh); one
  // that answers after a read again moved where the page's lines begin is
  // read again from there.
  let closing = new AbortController()
  type Destination = {
    id: string
    seq?: number
    shown: (row: string) => void
    signal: AbortSignal
  }
  let seeking: Destination | undefined
  let short = () =>
    !!held && !!(held.more || held.earlier) &&
    (!!seeking || wanted > kept().length)
  let asking = false
  // The sequence the page's earliest lines start after.
  let begins = () => held?.back ?? held?.from
  let reach = refreshing(async () => {
    let start = begins()
    if (!older || asking || !short() || start == null) return
    asking = true
    let before = String(Number(start) + 1)
    let read: TalkRead | null
    try {
      // A link in the address asks for earlier lines while mountTalk is still
      // running, and the caller's `older` may read what it returns.
      await null
      read = parse(await older(before, closing.signal))
    } finally {
      asking = false
    }
    if (!held || !read) return
    if (read.task != held.task) return ask()
    let { entries, ...earlier } = read
    if (begins() == start) held = prior(held, earlier, before)
    put(entries, () => {
      if (!seeking || !jump(seeking)) draw()
      if (begins() != start) ask()
    })
  }, { report: onError, signal: closing.signal })
  let ask = () => void (!asking && short() && reach())
  let state = (task: string) =>
    front.ent(readerAt(task)) ?? { entity: { eid: readerAt(task) } }
  // What the conversation emits: where its reader is, or a fold opened or
  // closed, drawn once the page graph holds it.
  let change = (b: Bundle) =>
    put([b], () => {
      if (isOpen(b)) unfolded(b.entity.eid)
      if (held && b.entity.eid == readerAt(held.task)) {
        let { take = TAKE } = conversingOf(front.ent(b.entity.eid))
        if (take > wanted) wanted = take, ask()
      }
      draw()
    })
  let shown = (talk: Pick<Held, 'lines' | 'beside'>) =>
    drawnFrom(talk, (eid) => front.ent(eid), shownFiles)
  // The person's words this page sent, drawn at once as the line the store
  // gives them (@yaks/session `inputOf` of the request the page chose) until
  // a step or a read brings that line, or the send fails (`sent`).
  let going: Held['lines'] = []
  // The files each of those is drawn with from what the page holds.
  let shownFiles: Record<string, Kept> = {}
  let captions: Hearing[] = []
  let idsOf = (lines: Held['lines']) =>
    new Set(lines.flatMap((l) => [l.id, ...l.of ?? []]))
  // Whether the caption `line` goes on with the turn the line `l` draws.
  let continued = (l: Held['lines'][number], line: string) =>
    !!l.uses && [
      ...turns([...l.uses, line].flatMap((eid) => front.ent(eid) ?? [])).of
        .values(),
    ].some((of) => of.includes(line))
  let sending = (talk: Held): Held => {
    let ids = idsOf(talk.lines)
    going = going.filter((line) => !ids.has(line.id))
    let lines = [...talk.lines]
    let hearing: Held['lines'] = []
    for (let c of captions) {
      if (c.task != talk.task || ids.has(c.line)) continue
      let at = c.start == null
        ? -1
        : lines.findLastIndex((l) => continued(l, c.line))
      if (at < 0) {
        hearing.push({
          id: c.line,
          uses: [c.line],
          ...c.app ? { chat: { app: c.app } } : {},
        })
        continue
      }
      let turn = lines[at]
      lines[at] = {
        ...turn,
        uses: [...turn.uses!, c.line],
        of: [...turn.of ?? [turn.id], c.line],
      }
    }
    return {
      ...talk,
      lines: [...lines, ...going, ...hearing],
      ...talk.now || !going.length ? {} : {
        now: 'Sending…',
        pending: true,
        stages: ['read'],
      },
    }
  }
  let lined = ({ beside, ...talk }: Held) =>
    h(
      DrawnAt.Provider,
      { value: drawn },
      h(
        Host.Provider,
        { value: opening(mentions) },
        h(Talk, {
          ...talk,
          called: beside.called,
          lines: shown({
            lines: threaded?.onlyApp && app
              ? talk.lines.filter((line) => line.chat?.app == app?.slug)
              : talk.lines,
            beside,
          }).map((line) =>
            'node' in line
              ? { ...line, node: parted(line.id, line.node, parts?.draw) }
              : line
          ),
          visitor,
          e: state(talk.task),
          ...threads(talk.task)
            ? {
              threaded: {
                app,
                onlyApp: threaded!.onlyApp,
              },
            }
            : {},
          onChange: change,
          onReveal,
          state: (eid: string) => front.ent(eid),
          pane,
        }),
      ),
    )
  let tree = (held: Held) => h(Pressing.Provider, { value: press }, lined(held))
  // Over what the server drew it hydrates; a conversation it did not draw
  // (a request just taken up) replaces what the box held.
  let mounted = false
  let draw = (fresh = false) => {
    if (!held) return
    if (fresh) render(null, box), box.replaceChildren(), mounted = false
    // once it is drawn, the lines held as HTML have their parts' places
    queueMicrotask(() => closing.signal.aborted || parts?.fill(box))
    if (mounted) return render(tree(sending(held)), box)
    mounted = true
    if (threads(held.task)) box.replaceChildren()
    ;(box.firstChild ? hydrate : render)(tree(sending(held)), box)
  }
  let reveal = (id: string, then: () => void) => {
    if (!held) return then()
    let { task } = held
    let lines = kept()
    let keys = threads(task) ? covering(lines, id) : []
    let changes: Bundle[] = keys.map((key) => ({
      entity: { eid: replyFold(task, key) },
      Disclosure: { open: true },
    }))
    // Draw the window that covering() used, including any earlier rows read
    // with this message.
    let reader = state(task)
    if (lines.length > (conversingOf(reader).take ?? TAKE)) {
      changes.push(conversed(reader, { take: lines.length }))
    }
    if (!changes.length) return then()
    put(changes, then)
  }
  // A reply can reach outside the current window or into a folded group.
  // Use the same history reads as scrolling, even when the oldest row is hidden.
  let jump = (to: Destination) => {
    seeking = undefined
    if (!held || to.signal.aborted) return false
    let row = held.lines.find((l) => standsFor(l)(to.id))
    if (!row) {
      // An archived original may no longer be drawn. Never search past it.
      if (
        (held.more || held.earlier) && to.seq != null &&
        Number(begins()) >= to.seq
      ) {
        seeking = to
      }
      return !!seeking
    }
    reveal(row.id, () => {
      if (to.signal.aborted) return
      draw()
      to.shown(row.id)
    })
    return true
  }
  let onReveal: NonNullable<TalkProps['onReveal']> = (id, shown, signal) => {
    if (!held) return
    let { task, lines } = held
    let seq = lines.find((l) => (l.chat?.to ?? l.chat?.replyTo?.id) == id)?.chat
      ?.toSeq
    let to = { id, shown, signal, seq }
    if (jump(to)) {
      if (seeking) ask()
      return
    }
    // A copied link can outlive the reply that supplies the sequence.
    if (!query || !older || !(held.more || held.earlier) || seq != null) return
    refreshing(async () => {
      let [target] = await query(
        line`.entry.session=${task}&.entity.eid=${id}&.fields=entry.seq`,
        signal,
      )
      if (signal.aborted) return
      to.seq = (target?.entry as { seq?: number } | undefined)?.seq
      if (jump(to) && seeking) ask()
    }, { signal, report: onError })()
  }
  draw()
  if (query) {
    searchConversation(
      box,
      query,
      closing.signal,
      onError,
      (id, opened) =>
        reveal(id, () => {
          draw()
          opened()
        }),
    )
  }
  // A lazy fold opened in a line held as the server drew it, which holds
  // only `Loading…`: the line's entries fetched, with the outside chat the
  // fold opens (operator-draw.ts `CHAT_SESSION`) whole, and the line drawn
  // from them as the server drew it, so the fold keeps its place and whether
  // it is open. A line drawn from what the page holds draws its folds as they
  // open, but for a chat whose lines it does not hold yet, which is fetched
  // the same way. One whose fetch failed says so, with a retry, and one
  // nothing can fetch says so too.
  let fetching = new Map<string, AbortController>()
  let folds = new Set<HTMLElement>()
  let closeFold = (body: HTMLElement) => {
    folds.delete(body)
    render(null, body)
  }
  // A chat in a line drawn from what the page holds, marked as its lines
  // could not be fetched, or not.
  let failing = (chat: string, failed: boolean) => {
    if (!held) return
    let threads = Object.fromEntries(
      Object.entries(held.beside.threads ?? {}).map(([notice, thread]) => {
        if (thread.session != chat) return [notice, thread]
        let { failed: _, ...rest } = thread
        return [notice, failed ? { ...rest, failed } : rest]
      }),
    )
    held = { ...held, beside: { ...held.beside, threads } }
    draw()
  }
  // An outside chat whose lines the page does not hold.
  let unread = (chat?: string) =>
    !!chat &&
    !Object.values(held?.beside.threads ?? {}).some((thread) =>
      thread.session == chat && thread.lines
    )
  let unfolded = (eid: string, retry = false) => {
    let fold = box.querySelector(`[data-lazy][data-disclosure="${eid}"]`)
    // The line the page holds whose row holds the fold: a fold in a run of
    // steps stands in a row of its own inside the run's.
    let line = fold &&
      held?.lines.find((l) => box.querySelector(`#row-${l.id}`)?.contains(fold))
    let id = line?.id
    let body = fold?.lastElementChild as HTMLElement | undefined
    let drawn = !!line?.uses
    let chat = fold?.querySelector(`:scope > summary [${CHAT_SESSION}]`)
      ?.getAttribute(CHAT_SESSION) ?? undefined
    if (
      !fold || !body || fetching.has(eid) && !retry || drawn && !unread(chat)
    ) return
    if (!id || !line || !unfold) {
      // One holding only Loading that nothing can fetch would wait forever,
      // so it says so.
      if (!body.querySelector(`[${UNFETCHED}]`)) return
      onError(
        new Error(
          `An opened fold of the conversation held only Loading and could not be fetched: ${
            line ? 'this page fetches no folds' : 'no line on the page holds it'
          }`,
        ),
      )
      if (drawn && chat) return failing(chat, true)
      folds.add(body)
      render(
        h(Notice, { mod: 'negative' }, 'This could not be opened.'),
        body,
      )
      return
    }
    fetching.get(eid)?.abort()
    let reading = new AbortController()
    fetching.set(eid, reading)
    // What the server drew is the page's to draw over; a line drawn from
    // what the page holds draws its chat's Loading and failure itself.
    if (drawn && chat) failing(chat, false)
    else {
      folds.add(body)
      render(h(Loading, null), body)
    }
    retryLoading(body, () => unfolded(eid, true), reading.signal)
    unfold({
      line: id,
      ...chat ? { chat } : {},
      ...line.before ? { before: line.before } : {},
    }, reading.signal).then(
      (sent) => {
        if (!held || reading.signal.aborted) return
        if (!sent?.lines.some((l) => standsFor(l)(id))) {
          throw new Error(`Line ${id} was not among the lines fetched to open`)
        }
        if (!drawn) closeFold(body)
        held = heard(held, sent)
        put(sent.entries, () => draw())
      },
    ).catch((e) => {
      if (!held || reading.signal.aborted) return
      onError(e)
      if (drawn && chat) return failing(chat, true)
      render(
        h(
          Notice,
          { mod: 'negative' },
          'This could not be opened. ',
          h(Button, {
            type: 'button',
            mod: 'quiet',
            onClick: () => unfolded(eid),
          }, 'Try again'),
        ),
        body,
      )
    }).finally(() => {
      reading.abort()
      if (fetching.get(eid) == reading) fetching.delete(eid)
    })
  }
  // A chat's Try again drawn from what the page holds (operator-draw.ts
  // `FOLD_RETRY`) asks for its fold again.
  box.addEventListener('click', async (event) => {
    let target = event.target as Element | null
    let button = target?.closest?.('[data-intake-retry]') as
      | HTMLButtonElement
      | null
      | undefined
    if (button && retry && !button.disabled) {
      button.disabled = true
      button.textContent = 'Retrying…'
      try {
        await retry(button.dataset.intakeRetry!)
      } catch (e) {
        if (closing.signal.aborted) return
        onError(e as Error)
        button.disabled = false
        button.textContent = 'Message saved. Retry not confirmed. Try again.'
      }
      return
    }
    let eid = target?.closest?.(`[${FOLD_RETRY}]`)?.closest('[data-disclosure]')
      ?.getAttribute(
        'data-disclosure',
      )
    if (eid) unfolded(eid, true)
  }, { signal: closing.signal })
  // Whether a reply is being written.
  let typing = false
  return {
    close: () => {
      held = null
      closing.abort()
      parts?.close()
      for (let reading of fetching.values()) reading.abort()
      fetching.clear()
      for (let body of folds) closeFold(body)
      // What it drew stays standing, so a page laid over this one
      // (@yaks/ui/navigate) keeps every line both pages hold rather than
      // drawing the conversation again.
      let drawn = [...box.childNodes]
      render(null, box)
      box.replaceChildren(...drawn)
    },
    focus: (next?: AppView | MarkedApp) => {
      if (!threaded) return
      app = next && 'eid' in next && threaded.space
        ? {
          ...next,
          origin: chatApp(
            {
              APEX: box.ownerDocument.defaultView?.location?.hostname,
            },
            threaded.space,
            next,
          ),
        }
        : next
      draw()
    },
    /** the task the page shows, once it shows one */
    task: () => held?.task,
    /** Most recent reply or completed fork card, for the unread indicator. */
    latestReply: () =>
      held?.lines.findLast((line) =>
        !line.transient && !line.mine && (!line.is || line.chat?.report)
      )?.id,
    /** whether the conversation is at work */
    working: () => !!held?.pending,
    /** what the yak beside the box shows */
    doing: () => held?.doing,
    /** the sequence the page's reads start after */
    from: () => held?.from,
    /** a step's frame (./operator-view.ts `frame`) */
    heard: (
      o: Stepped & { caption?: string; writing?: boolean },
    ) => {
      if (!held || o.task != held.task || !o.lines) return
      typing = !!(o.caption || o.writing) && typing
      held = stepped(held, o, typing)
      put(o.lines.entries, () => draw())
    },
    /** The caller's words so far, using the final line's id in the transcript. */
    hearing: (heard: Hearing[]) => {
      if (!held) return
      let next = heard.filter((c) => c.task == held?.task && c.text.trim())
      let was = new Map(captions.map((c) => [c.line, c.text]))
      if (
        next.length == captions.length &&
        next.every((c) => was.get(c.line) == c.text)
      ) return
      captions = next
      let lines = idsOf(held.lines)
      let timed = (c: Hearing) =>
        c.start == null
          ? {}
          : { parts: [{ text: c.text, start: c.start, end: c.start }] }
      put(
        next.filter((c) => !lines.has(c.line) && was.get(c.line) != c.text).map(
          (c) => ({
            entity: { eid: c.line },
            entry: { session: c.task },
            ...c.said
              ? {
                notice: { own: true },
                voice_call: {
                  call: c.call,
                  via: c.via,
                  app: c.app,
                  ...timed(c),
                },
              }
              : {
                notice: {},
                voice_call: {
                  call: c.call,
                  via: c.via,
                  app: c.app,
                  ...timed(c),
                },
              },
            channel: { name: c.via == BROWSER_VOICE ? BROWSER_VOICE : 'voice' },
            content: { body: c.text },
          }),
        ),
        () => draw(),
      )
    },
    /** a reply's words as written so far, until the step lands */
    typed: (text: string, chat?: ChatMark, shown?: () => void) => {
      if (!held) return
      let eid = typingAt(held.task)
      let entry = {
        entity: { eid },
        output: {},
        content: { body: text },
        ...typing ? {} : { created: { at: clock() } },
      }
      typing = true
      let lines = held.lines.some((l) => l.id == eid)
        ? held.lines
        : [...held.lines, {
          id: eid,
          uses: [eid],
          transient: true,
          ...chat ? { chat } : {},
        }]
      held = {
        ...held,
        lines,
        now: 'Typing…',
        pending: true,
        doing: 'writing',
      }
      put([entry], () => {
        draw()
        shown?.()
      })
    },
    /** the whole conversation read again, as the `?talk=` answer holds it;
     * what it answers is the person's words it left out */
    read: (said: string | TalkRead): string[] => {
      let answer = parse(said)
      if (!answer) return []
      let { entries, ...read } = answer
      let fresh = held?.task != read.task
      let { held: next, missing } = reread(held, read)
      held = next
      if (fresh) wanted = 0, seeking = undefined
      put(entries, () => {
        draw(fresh)
        ask()
        // A fold open as the server drew it again holds only Loading: its
        // line is fetched again, as when it was opened.
        for (let fold of box.querySelectorAll('[data-lazy][open]')) {
          let eid = fold.getAttribute('data-disclosure')
          if (eid) unfolded(eid)
        }
      })
      return missing
    },
    /** lines whose entries were removed from the store, taken off */
    removed: (ids: string[]) => {
      if (!held || !ids.length) return
      held = removed(held, ids)
      draw()
    },
    /** the person's words sent under `request`, with the names of the files
     * sent beside them, drawn at once; what it answers takes them back, should
     * the send fail */
    sent: (
      request: string,
      text: string,
      files: string[] = [],
      shown: Filed[] = [],
      replyTo?: ReplyReference,
    ) => {
      if (!held) return () => {}
      let eid = inputOf(request), back = false
      if (shown.length) {
        shownFiles[eid] = { message: request, files: shown, local: true }
      } else delete shownFiles[eid]
      let chat: ChatMark | undefined = threads(held.task) || replyTo
        ? { app: app?.slug, origin: app?.origin }
        : undefined
      if (replyTo && chat) {
        let original = replyTo.entity
          ? undefined
          : held.lines.find((l) => l.id == replyTo.id)
        chat.replyTo = {
          ...replyTo,
          text: replyPreview(replyTo.text),
          own: original?.mine,
        }
        chat.toSeq = original?.seq
      }
      put([{
        entity: { eid },
        entry: { session: held.task },
        created: { at: clock() },
        content: {
          body: text || unsaid(files.map((name) => ({ name }))),
        },
      }], () => {
        if (back) return
        going = [...going.filter((line) => line.id != eid), {
          id: eid,
          uses: [eid],
          ...chat ? { chat } : {},
        }]
        draw()
      })
      return () => {
        back = true
        going = going.filter((line) => line.id != eid)
        delete shownFiles[eid]
        draw()
      }
    },
    /** Stop pressed, which takes effect here at once; what it answers puts
     * it back, should the stop fail */
    stopped: () => {
      if (!held) return () => {}
      let { now, pending, since } = held
      held = { ...held, now: 'Stopped.', pending: false, since: undefined }
      draw()
      return () => {
        if (held) held = { ...held, now, pending, since }
        draw()
      }
    },
  }
}
