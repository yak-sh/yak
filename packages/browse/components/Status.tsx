/** @jsxImportSource react */
import { frontOverlay } from '@yaks/ui/overlays'
import { drafts } from '@yaks/draft/input'
import { useDerived } from './read.ts'
import { entityPath } from '../url.ts'
import { useEffect, useRef, useState } from 'react'
import { signal } from '@preact/signals-core'
import {
  camera,
  capable,
  clientId,
  ent,
  mode,
  mutate,
  pinned,
  problem,
  rows,
  uuid,
} from '../live.ts'
import { type Change, idOf, vocab } from '../types.ts'
import { hostCommands } from '../host_commands.ts'
import {
  type Command,
  type Ctx,
  ghost,
  run,
  type SpawnIntent,
  spawnTask,
  suggest,
} from '../commands.ts'
import { num, slotsOf } from '../verb.ts'
import { navigate, screenTarget } from './nav.tsx'
import { pickLine, useDraft, useHits, useObserved } from '@yaks/ux'
import { typing } from '@yaks/ux/keys'
import { spawnOf } from './Run.tsx'
import { block } from '@yaks/ui'
import { Entity } from './Entity.tsx'
import { Id } from './views/Inline.tsx'
import { hits } from './hits.ts'
import { spawnHit } from './Canvas.tsx'
import { fields } from './fields.tsx'
import { Sync } from './Sync.tsx'

let Frame = block('footer', 'Status', {
  Left: 'div',
  Right: 'div',
  Close: 'button',
  Mode: 'span',
  Colon: 'span',
  Line: 'span',
  Ghost: 'span',
  Was: 'i',
  Verb: 'span',
  Msg: 'span',
  Hints: 'div',
  Hint: 'div',
  Name: 'b',
  Args: 'span',
  About: 'span',
  You: 'span',
  Person: 'button',
})
let {
  Left,
  Right,
  Close,
  Mode,
  Colon,
  Line,
  Ghost,
  Was,
  Verb,
  Msg,
  Hints,
  Hint,
  Name,
  Args,
  About,
  You,
  Person,
} = Frame

type Message = string | { task: string; session: string }

// The command line's field in the page's own graph, and its draft.
let CMD = 'cmd'

let msg = signal<Message>('')
let last = signal('') // what ↑ recalls

// A spawn answer stays attached to the graph instead of freezing the
// optimistic S-0. The session becomes linkable only once the server has
// minted its number; its lifecycle comes from that same authoritative row.
export let FixMessage = (
  { task, session }: { task: string; session: string },
) => {
  let t = useDerived(() => ent(task), [task])
  let s = useDerived(() => ent(session), [session])
  return (
    <>
      <Id e={t} /> → {s.num
        ? (
          <>
            <Entity eid={s.eid} view='Status.Session.Id' />
          </>
        )
        : 'agent starting'}
    </>
  )
}

// A thumb has no `:` key, so the bar's left side is the door. The keyboard
// WAITS: under a coarse pointer the line opens unfocused, which leaves the
// hints standing as a palette of verbs to TAP; picking one writes it in and
// takes the keyboard then, for the arguments it actually needs.
let thumb = () => !!globalThis.matchMedia?.('(pointer: coarse)').matches

export let commandMode = () => {
  msg.value = ''
  mode.value = 'command'
}

// A command line can lose focus to the canvas without spending its draft.
// `:` takes it back, but remains ordinary text when the line already owns it.
export let commandFocus = (
  e: Pick<KeyboardEvent, 'key' | 'target' | 'preventDefault'>,
  input: HTMLTextAreaElement | null,
) => {
  if (e.key != ':' || !input || e.target == input) return false
  e.preventDefault()
  input.focus()
  return true
}

// A final newline gives a textarea another caret row, but an inline mirror
// needs content after the break to retain that row. Zero width keeps wrapping
// identical while the mirror continues to size the textarea.
export let mirrorTail = (line: string, faded: string) =>
  faded || (line.endsWith('\n') ? '\u200b' : '')

// The context a command runs in: what you're LOOKING at is what you're
// commanding — the root card (the URL) is the focused entity. A browser
// speaks for no session, so :claim must name one here.
let ctx = (): Ctx => ({ eid: screenTarget()?.eid, rows: rows() })

// The web's own verbs — the camera is the one thing a terminal has no
// answer for. Everything else is the shared list (commands.ts).
let local: Record<string, Command> = capable('canvas')
  ? {
    zoom: {
      args: [{ name: 'factor', kind: num, eg: '0.25–4', need: false }],
      about: 'zoom the canvas',
      run: (rest) => {
        let z = Math.min(4, Math.max(0.25, Number(rest.trim()) || 1))
        camera.value = { ...camera.value, zoom: z }
        return { msg: `zoom ${z}` }
      },
    },
  }
  : {}
let all = () => ({ ...hostCommands(vocab), ...local })

// What the typist was looking at when the words were typed, EMITTED as a
// `scene` notice on the task (D-13858): the url, the root entity, the camera,
// and the cards in view — enough for a fix agent to find the pixel the words
// point at. A capture is machinery, not conversation, so it is a notice, not
// a comment — it reaches the fix agent and the bus but stays out of the
// task's thread and off the mail relay. Each platform attaches its own
// scene (a TUI would say its screen); this is the web's. The instrument is
// this browser's client entity, whose row carries the full user agent.
let scene = (task: string): Change[] => {
  let root = screenTarget()?.eid
  let r = root ? ent(root) : null
  let { x, y, zoom, w, h } = camera.value
  let seen = r?.canvas
    ? pinned(r.eid).filter((p) =>
      p.x < x + w / zoom / 2 && p.x + (p.w || 480) > x - w / zoom / 2 &&
      p.y < y + h / zoom / 2 && p.y + (p.h || 200) > y - h / zoom / 2
    )
      .toSorted((a, b) => b.z - a.z)
      .slice(0, 12)
      .map((p) => {
        let t = ent(p.target)
        return `${idOf(t)} "${t.doc?.title ?? t.kind}" (${p.view})`
      })
    : []
  let body = [
    `fix filed from ${location.pathname}`,
    r && `- looking at: ${idOf(r)} "${r.doc?.title ?? r.kind}"`,
    r?.canvas &&
    `- camera: ${Math.round(x)},${Math.round(y)} @ ${zoom.toFixed(2)}×`,
    seen.length && `- in view: ${seen.join(' · ')}`,
    `- client: web-${ent(clientId()).num}`,
  ].filter(Boolean).join('\n')
  let c = uuid()
  return [
    { eid: c, name: 'doc', comp: { title: '', body } },
    { eid: c, name: 'signal', comp: { target: task, event: 'scene' } },
  ]
}

// The spawn intent (:fix, :chat): Run.tsx spawnOf, the one spawn every door
// writes, on the same socket the task just rode, so ordering is free. The bar
// narrates from the graph; anything the host can't honor shows on the session.
let launch = async (intent: string | SpawnIntent) => {
  let { session, changes } = await spawnOf({
    ...(typeof intent == 'string' ? {} : intent),
    task: spawnTask(intent),
  })
  mutate(...changes)
  return session
}

// Run a line and spend its intent: writes go out through mutate like every
// other view, `go` is a real navigation, spawn starts an agent, and a
// throw lands in the bar rather than a toast — the message is about the
// line you just typed, so it belongs where you typed it.
let exec = async (line: string) => {
  let launching = ''
  try {
    let name = line.trim().match(/^\S+/)?.[0]
    if (name && !all()[name]) throw new Error(`not a command here: ${name}`)
    let r = run(line, ctx(), local)
    let changes = (r.changes ?? []).filter((c) => vocab.comp(c.name))
    let task = spawnTask(r.spawn)
    if (task) changes = [...changes, ...scene(task)]
    if (changes.length) mutate(...changes)
    if (r.go) navigate(entityPath(idOf(ent(r.go))))
    if (r.page) navigate(r.page)
    if (r.card) {
      let root = screenTarget()
      if (capable('canvas') && root && ent(root.eid).canvas) {
        spawnHit(root.eid, r.card)
      } else navigate(entityPath(idOf(ent(r.card))))
    }
    if (r.spawn) {
      launching = line.trim().split(/\s/)[0]
      msg.value = r.msg ?? ''
      let session = await launch(r.spawn)
      if (task) msg.value = { task, session }
      else navigate(entityPath(idOf(ent(session))))
    } else {
      msg.value = r.msg ?? ''
    }
  } catch (e) {
    let why = e instanceof Error ? e.message : String(e)
    msg.value = `${launching ? `${launching}: ` : ''}${why}`
  }
}

// The identity chain's web end: who this browser acts for. A lone person
// binds on sight (Canvas); with CANDIDATES the bar asks — "you are …?" —
// and one click asserts it. An assertion, not a login: a wrong answer
// only garbles your own bylines, and the client card's actor row (any
// prop editor) can always change it. Bound or personless, the bar stays
// quiet.
let WhoAmI = () => {
  let me = ent(clientId())
  // Ask only when this browser is bound to no one yet — and ask the SERVER
  // (@yaks/ux useHits) for the people, so a partial cache can't hide candidates or
  // under-count them into a false "no choice". The empty line while already
  // bound skips the round trip; the hook still runs (its rule) every render.
  let asking = !!me.client && !me.client.actor
  let people = useHits(asking ? pickLine('', 'person') : '', 50, hits)
  if (!asking || people.length < 2) return null
  return (
    <You>
      you are {people.map((p) => (
        <Person
          key={p.eid}
          onClick={() =>
            mutate({
              eid: me.eid,
              name: 'client',
              comp: { actor: p.eid },
            })}
        >
          <Entity eid={p.eid} view='Identity.Inline' />
        </Person>
      ))}
      ?
    </You>
  )
}

// The vim statusbar: -- NORMAL -- / -- INSERT -- / a live : command line. It
// owns the mode transitions: : opens the command line, and Escape always
// returns to normal (and blurs whatever was being typed in). Insert mode is
// a field holding the focus, however it got it (i or Enter on the cursor's
// item, @yaks/ux/keys, or a press); the walk's cursor is normal mode's.
// On the document, so a terminal's keys and focus reach it as a browser's.
export let Status = () => {
  let input = useRef<HTMLTextAreaElement>(null)
  // The line is the `cmd` field (fields.tsx), whose text is the person's
  // draft; the hints and the ghost read it there.
  let line = useDraft(CMD, drafts)
  let active = useObserved(mode)
  let message = useObserved(msg)
  let issue = useObserved(problem)
  let [pick, setPick] = useState(0)

  useEffect(() => {
    let key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.key == 'Escape' && frontOverlay(document)) {
        return
      }
      if (mode.value == 'command') {
        commandFocus(e, input.current)
        return // the command input owns every other key
      }
      let t = e.target as HTMLElement | null
      if (mode.value == 'insert' || typing(t) || t?.matches?.('select')) {
        if (e.key == 'Escape') {
          mode.value = 'normal'
          t?.blur?.()
        }
        return
      }
      if (e.key == ':') {
        e.preventDefault()
        msg.value = ''
        mode.value = 'command'
      } else if (e.key == 'Escape') {
        msg.value = ''
        document.getSelection?.()?.removeAllRanges() // drops visual too
      }
    }
    document.addEventListener('keydown', key)

    // VISUAL is derived, not entered: a live selection outside a text input.
    let sel = () => {
      if (mode.value == 'insert' || mode.value == 'command') return
      let s = document.getSelection?.()
      let n = s?.anchorNode
      let host = n instanceof Element ? n : n?.parentElement
      let has = !!s && !s.isCollapsed && !host?.closest('input, textarea')
      mode.value = has ? 'visual' : 'normal'
    }
    document.addEventListener('selectionchange', sel)

    // INSERT is derived too: the keyboard in a field it types into.
    let focus = (e: FocusEvent) => {
      if (typing(e.target) && mode.value != 'command') mode.value = 'insert'
    }
    let unfocus = (e: FocusEvent) => {
      if (typing(e.target) && mode.value == 'insert') mode.value = 'normal'
    }
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', unfocus)

    // Pointer clicks don't keep keyboard focus: a clicked tab/×/link would
    // otherwise swallow the next <space> (browsers activate the focused
    // button on space). Keyboard activations (detail == 0) keep theirs.
    let declick = (e: MouseEvent) => {
      if (e.detail == 0) return
      let a = document.activeElement
      if (a instanceof HTMLElement && a.matches('button, a')) a.blur()
    }
    addEventListener('click', declick)
    return () => {
      document.removeEventListener('keydown', key)
      document.removeEventListener('selectionchange', sel)
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', unfocus)
      removeEventListener('click', declick)
    }
  }, [])

  // Take the keyboard when the command input APPEARS (a thumb waits).
  useEffect(() => {
    if (active != 'command') return
    if (!thumb()) input.current?.focus()
  }, [active])

  // A half-typed : line is a draft: wherever it was typed (before a reload,
  // in another tab, in the terminal), the first time this page hears of it
  // the command line reopens on it. Running or Escaping the line is what
  // spends it.
  let reopened = useRef(false)
  useEffect(() => {
    if (!line || reopened.current) return
    reopened.current = true
    if (mode.value == 'normal') mode.value = 'command'
  }, [line])

  // The hints the line offers, and which is picked (0 = the best match).
  let hints = active == 'command' ? suggest(line, all()) : []
  let [, pre, verb, rest] = line.match(/^(\s*)(\S+)(.*)$/s) ?? []
  let faded = ghost(line, all())
  let put = (v: string) => {
    if (input.current) input.current.value = v
    fields.set(CMD, v)
    setPick(0)
    if (v) input.current?.focus() // a picked verb takes the keyboard
  }
  let close = () => {
    put('')
    mode.value = 'normal'
  }

  // The field's list took its keys before these.
  let cmdKey = (e: KeyboardEvent) => {
    let v = input.current?.value ?? ''
    // shift+Enter is the textarea's own newline — spec() reads line 2 on
    // as the body, so a : line can file a task with prose attached.
    let multi = v.includes('\n')
    if (e.key == 'Enter' && !e.shiftKey) {
      e.preventDefault()
      last.value = v.trim() || last.value
      exec(v)
      close()
    } else if (e.key == 'Escape') {
      e.preventDefault()
      close()
    } else if (e.key == 'Tab') {
      // completion is the PICKED hint's name (0 = best match)
      e.preventDefault()
      let name = hints[pick]?.[0]
      if (name) put(`${name} `)
    } else if (e.key == 'ArrowUp' && !multi) {
      e.preventDefault() // the caret would jump home instead
      // empty line: recall. Otherwise walk the list, away from the bar.
      if (!v) put(last.value)
      else setPick((p) => Math.min(p + 1, hints.length - 1))
    } else if (e.key == 'ArrowDown' && !multi) {
      e.preventDefault()
      setPick((p) => Math.max(p - 1, 0))
    }
  }

  return (
    <Frame>
      <Left onClick={active == 'command' ? undefined : commandMode}>
        {active == 'command'
          ? (
            <>
              <Colon>:</Colon>
              <Line>
                {
                  /* the ghost sits UNDER the input and paints the line: the
                copy shows the typed text (the verb greens once it names a
                command), the faded completion follows — the input above
                keeps only the caret and the selection */
                }
                <Ghost aria-hidden>
                  <Was>
                    {verb
                      ? (
                        <>
                          {pre}
                          <Verb mod={all()[verb] && 'known'}>{verb}</Verb>
                          {rest}
                        </>
                      )
                      : line}
                  </Was>
                  {mirrorTail(line, faded)}
                </Ghost>
                <fields.Filter
                  id={CMD}
                  lines
                  mod='bare'
                  className='Status_Cmd'
                  initial={line}
                  elRef={input}
                  onKey={cmdKey}
                  onInput={() => setPick(0)}
                />
              </Line>
              {hints.length > 0 && (
                <Hints>
                  {hints.slice(0, 8).map(([name, c], i) => (
                    <Hint
                      key={name}
                      mod={i == pick && 'pick'}
                      onMouseEnter={() => setPick(i)}
                      onMouseDown={(e: MouseEvent) => {
                        e.preventDefault() // keep the input's focus
                        put(`${name} `)
                      }}
                    >
                      <Name>{name}</Name>
                      {c.args.length > 0 && <Args>{slotsOf(c.args)}</Args>}
                      <About>{c.about}</About>
                    </Hint>
                  ))}
                </Hints>
              )}
            </>
          )
          : (
            <>
              <Mode mod={active}>
                {active == 'insert'
                  ? '-- INSERT --'
                  : active == 'visual'
                  ? '-- VISUAL --'
                  : '-- NORMAL --'}
              </Mode>
              {(message || issue) && (
                <Msg
                  title={typeof message == 'string'
                    ? message || issue
                    : undefined}
                >
                  {typeof message == 'string'
                    ? message || issue
                    : <FixMessage {...message} />}
                </Msg>
              )}
            </>
          )}
      </Left>
      <Right>
        <Sync />
        {capable('canvas') && <WhoAmI />}
        {active == 'command' && (
          <Close type='button' aria-label='exit command mode' onClick={close}>
            ×
          </Close>
        )}
      </Right>
    </Frame>
  )
}
