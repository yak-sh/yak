// The Operator, drawn natively, and the person's conversation with the agent
// on their own machine (on the box, Shep's native session) beside it, for an
// owner. Each conversation is read from its space's Operator store and followed
// in the page graph (live.ts), held as the web page holds it (talking.ts), drawn
// by the page's own `Talk` and painted by @yaks/native in the person's skin, one
// row of a list at a time, so only the rows on screen are views. The box to
// write in is the web page's own too (@yaks/ux `Conversation.Box`), on a tree
// of its own and drawn as iOS's text view, so a keystroke redraws nothing of
// the conversation; what is typed is the person's draft in the Operator's
// store (drafts.ts), the one the web page's box types. A message sent is a write
// to the page graph, whose outbox keeps it on the phone until the Operator takes
// it (messages.ts), with the files chosen for it (files.ts); the conversation
// draws it meanwhile.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from 'react-native'
import { h } from 'preact'
import { useEffect as useSoon, useState as useHeld } from 'preact/hooks'
import { mount, type Node, partIn } from '@yaks/native/paint'
import {
  type BoxProps,
  Conversation as Ux,
  disclosed,
  isOpen,
} from '@yaks/ux/conversation'
import { Attachments, Composer, Menu } from '@yaks/ui/parts'
import { Filed } from '@yaks/session/conversation'
import {
  drawnFrom,
  type Kept,
  Talk as Conversation,
} from '@yaks/operator/operator-conversation'
import { CHAT_SESSION } from '@yaks/operator/operator-draw'
import { operatorRetry } from '@yaks/operator/operator-retry'
import { type Carried, messagesIn } from '@yaks/operator/operator-message'
import { useContext } from 'react'
import { Draw, Glass, Host, Room, useDrawing, useTyping } from './kit.tsx'
import { styled, Text } from './appearance.tsx'
import { report } from './report.ts'
import { APEX, type Space } from './yaks.ts'
import { following, type Got } from './live.ts'
import { filling, rowsOf, type Talking, talking } from './talking.ts'
import { chatOf, machineSession } from './messages.ts'
import { draftsIn } from './drafts.ts'
import { looking, phoneGraph } from './graph.ts'
import * as files from './files.ts'

// --- The drawing -----------------------------------------------------------

// The line a pressed element stands in. A line can hold rows of its own.
let lineAt = (talk: Talking, el: Element): Kept | undefined => {
  let row = el.closest('[data-eid]')
  while (row) {
    let line = talk.line(row.getAttribute('data-eid')!)
    if (line) return line
    row = row.parentElement?.closest('[data-eid]') ?? null
  }
}

// The conversation, drawn as the web page draws it. A press on Retry, or on a
// fold whose words the phone does not hold, acts here, as the page's own does;
// so does one on any fold of a line held as the server drew it, which has no
// listeners of its own, and on Delete under a message that was refused.
let Drawing = (
  { talk, retry, drop, chat }: {
    talk: Talking
    retry: (request: string) => void
    drop: (request: string) => void
    chat: (line: Kept, chat: string) => void
  },
) => {
  let [, again] = useHeld(0)
  useSoon(() => talk.on(() => again((n) => n + 1)), [])
  let drawn = talk.drawn()
  if (!drawn) return null
  let { held, files } = drawn
  let { beside, ...rest } = held
  let press = (e: Event) => {
    let target = e.target as Element
    let request = target.closest('[data-intake-retry]')
      ?.getAttribute('data-intake-retry')
    if (request) return retry(request)
    let dropped = target.closest('[data-intake-drop]')
      ?.getAttribute('data-intake-drop')
    if (dropped) return drop(dropped)
    let eid = target.closest('[data-disclosure-mark]')
      ?.getAttribute('data-disclosure-mark') ??
      target.closest('summary')?.closest('[data-disclosure]')
        ?.getAttribute('data-disclosure')
    let fold = eid &&
      (e.currentTarget as Element).querySelector(`[data-disclosure="${eid}"]`)
    let line = fold && lineAt(talk, fold)
    if (!eid || !fold || !line) return
    if (!line.uses) {
      e.preventDefault()
      talk.change(disclosed({ entity: { eid } }, !isOpen(talk.ent(eid))))
    }
    if (!isOpen(talk.ent(eid))) return
    let session = fold.querySelector('summary')
      ?.querySelector(`[${CHAT_SESSION}]`)?.getAttribute(CHAT_SESSION)
    if (session) chat(line, session)
    else if (!line.uses && fold.hasAttribute('data-lazy')) talk.unfold(line.id)
  }
  return h(
    'main',
    { onClick: press },
    h(Conversation as never, {
      ...rest,
      called: beside.called,
      lines: drawnFrom(held, talk.ent, files),
      e: talk.reader(),
      state: talk.ent,
      onChange: talk.change,
    } as never),
  )
}

// A link pressed in a line: a file it sent or was sent opens in iOS's viewer,
// anything else in the browser.
let follow = (base: string) => (href: string) => {
  let url = new URL(href, base)
  if (url.origin == APEX && url.searchParams.has('attachment')) {
    return void files.open(url.href).catch(report)
  }
  Linking.openURL(url.href).catch(report)
}

// --- A conversation --------------------------------------------------------

type Which = 'operator' | 'machine'

// Who reads the conversation, the space it is with, and where their draft
// for it is kept.
type Mine = { person: string; place: string; space: string }

let Talk = (
  { person, space, which, open, placeholder, top }: {
    person: string
    space: Space
    which: Which
    /** how far down the window the tab's page begins, which the keyboard
     * is measured from */
    top: number
    /** the conversation: '' for the person's own with the Operator, its
     * session for one with their machine, or null before it begins */
    open: string | null
    placeholder: string
  },
) => {
  let { styles } = useStyles()
  let { drawing, mounted } = useDrawing()
  let room = useContext(Room)
  // The box floats over the tab bar, and just over the keyboard while it is
  // up, which covers the bar.
  let under = useTyping() ? 4 : room.bottom
  let [box, setBox] = useState(56)
  let at = chatOf(space.slug)
  let mail = useMemo(
    () => messagesIn(phoneGraph(person), space.slug),
    [person, space.slug],
  )
  // The conversation as read last, kept on the phone, drawn at once while
  // it is read again.
  let keptAt = `yaks:talk:${at}:${open}`
  let kept = useMemo((): Got | null => {
    try {
      return open == null
        ? null
        : JSON.parse(localStorage.getItem(keptAt) ?? 'null')
    } catch {
      return null
    }
  }, [keptAt])
  let talk = useMemo(() => {
    let talk = talking(open || undefined)
    if (kept?.read) talk.read(kept.read)
    return talk
  }, [kept, open])
  let [rows, setRows] = useState<Node[]>([])
  let [typing, setTyping] = useState('')
  let [trouble, setTrouble] = useState('')
  let [online, setOnline] = useState(true)
  let [mine, setMine] = useState<Mine | null>(() =>
    kept?.person && kept.place && space.eid
      ? { person: kept.person, place: kept.place, space: space.eid }
      : null
  )
  let follower = useRef<ReturnType<typeof following> | null>(null)
  let fail = (e: Error) => {
    report(e)
    setTrouble(e.message)
  }
  // The drawing, mounted once for the conversation, its rows handed to the
  // list each time it paints.
  useEffect(() =>
    mounted.current = mount(
      h(Drawing, {
        talk,
        drop: (request) => {
          mail.drop(request).then(() => files.release(request)).catch(fail)
        },
        retry: async (request) => {
          try {
            // One the Operator never took goes again as it was.
            if (mail.all().some((m) => m.request == request)) {
              return await mail.again(request)
            }
            let r = await fetch(`${at}/apply`, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify([operatorRetry(request, { chat: true })]),
            })
            if (!r.ok) {
              throw new Error('Message saved. Retry not confirmed. Try again.')
            }
            await follower.current?.reread()
          } catch (e) {
            fail(e as Error)
          }
        },
        chat: async (line, chat) => {
          let held = talk.held()?.beside.threads ?? {}
          let had = Object.values(held).some((t) =>
            t.session == chat && t.lines
          )
          if (had && line.uses) return
          try {
            let got = await follower.current?.ask({
              line: line.id,
              chat,
              ...line.before ? { before: Number(line.before) } : {},
            })
            if (got?.lines) talk.opened(got.lines)
          } catch (e) {
            fail(e as Error)
          }
        },
      }),
      drawing,
      (painted) => setRows(rowsOf(painted)),
      { fell: report, follow: follow(at) },
    ), [talk, mail])
  // The conversation, kept current, and the phone looking at it while it
  // is on screen (graph.ts).
  useEffect(() => looking(), [])
  useEffect(() => {
    let { eid } = space
    if (open == null || !eid) return
    let f = follower.current = following({
      at,
      space: eid,
      open,
      graph: phoneGraph,
      heard: {
        read: (got) => {
          localStorage.setItem(keptAt, JSON.stringify(got))
          setTrouble('')
          if (got.read) talk.read(got.read)
          let { person, place } = got
          setMine((was) =>
            was && was.person == person && was.place == place
              ? was
              : { person, place, space: eid }
          )
        },
        step: talk.step,
        typing: setTyping,
        online: setOnline,
        trouble: fail,
      },
    })
    let fill = filling(talk, f.ask, fail)
    let unfilled = talk.on(fill)
    fill()
    // What came while the app slept is read as it wakes.
    let woke = AppState.addEventListener(
      'change',
      (s) => s == 'active' && f.reread(),
    )
    return () => {
      woke.remove()
      unfilled()
      f.stop()
      follower.current = null
    }
  }, [at, open, space.eid, talk])
  useEffect(() => {
    let show = () => talk.sent(mail.all().filter((m) => m.to == which), online)
    show()
    return mail.on(show)
  }, [mail, talk, which, online])
  // The conversation runs the whole height of the screen, under the box and
  // whatever floats over the page; its ends clear them. The list is inverted,
  // so its container's top is the bottom of the screen.
  return (
    <KeyboardAvoidingView
      style={styles.page}
      behavior='padding'
      keyboardVerticalOffset={top}
    >
      <Host.Provider value={{ base: at }}>
        <FlatList
          inverted
          style={styles.page}
          contentContainerStyle={[styles.content, {
            paddingTop: under + box + 12,
            paddingBottom: room.top + 12,
          }]}
          scrollIndicatorInsets={{ top: under + box, bottom: room.top }}
          data={rows}
          keyExtractor={(row, i) => `${row.key ?? i}`}
          renderItem={({ item }) => <Draw node={item} />}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={9}
          keyboardDismissMode='interactive'
          keyboardShouldPersistTaps='handled'
          // Reaching the top draws earlier lines, read where it holds none.
          onEndReached={talk.more}
          onEndReachedThreshold={0.5}
          maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
          ListHeaderComponent={
            <View style={styles.foot}>
              {typing ? <Text style={styles.typing}>{typing}</Text> : null}
              {!online
                ? (
                  <Text style={styles.now}>
                    Reconnecting. What you send is kept on this phone until it
                    goes.
                  </Text>
                )
                : null}
              {trouble ? <Text style={styles.trouble}>{trouble}</Text> : null}
            </View>
          }
          ListEmptyComponent={open == null
            ? (
              <Text style={styles.now}>
                Talk to the agent on your machine. Your first message begins the
                conversation.
              </Text>
            )
            : undefined}
        />
      </Host.Provider>
      <View
        style={[styles.box, { bottom: under }]}
        onLayout={(e) => setBox(e.nativeEvent.layout.height)}
      >
        <Box
          key={`${at}|${which}|${mine?.place ?? ''}`}
          mine={mine}
          keep={`yaks:draft:${space.slug}:${which}`}
          placeholder={placeholder}
          send={(say, carried, request) =>
            mail.send({ request, to: which, say, files: carried })}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

// --- The box ---------------------------------------------------------------

type Drafts = NonNullable<BoxProps['drafts']>

// Words typed before the conversation says whose draft they are, kept on the
// phone alone.
let keptOn = (key: string): Drafts => {
  let heard = new Set<() => void>()
  let type = (_place: string, text: string) => {
    if (text) localStorage.setItem(key, text)
    else localStorage.removeItem(key)
    for (let f of [...heard]) f()
  }
  return {
    text: () => localStorage.getItem(key) ?? '',
    type,
    spend: (place) => type(place, ''),
    follow: (f) => {
      heard.add(f)
      f()
      return () => void heard.delete(f)
    },
  }
}

// What the box holds for its next message: the id it goes under, which its
// files are kept by, and those files.
type Next = { request: string; carried: Carried[] }
let holding = () => {
  let at: Next = { request: crypto.randomUUID(), carried: [] }
  let heard = new Set<() => void>()
  return {
    get: () => at,
    set: (next: Partial<Next>) => {
      at = { ...at, ...next }
      for (let f of [...heard]) f()
    },
    on: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
  }
}

// The files iOS offers to add, each kept for the next message once chosen.
let ADDS = [
  ['Photo Library', files.photos],
  ['Take Photo', files.camera],
  ['Choose File', files.documents],
] as const
let ADD = 'add-files'
let add = async (
  next: ReturnType<typeof holding>,
  pick: typeof ADDS[number][1],
) => {
  try {
    let got = await pick(next.get().request)
    next.set({ carried: [...next.get().carried, ...got] })
  } catch (e) {
    report(e as Error)
  }
}

// The web page's box (@yaks/ux `Conversation.Box`), with what is the phone's
// handed to it: iOS's pickers behind the press that adds files, and the files
// held to send, each drawn as a sent one is.
let Asking = (
  { next, drafts, place, placeholder, send }: {
    next: ReturnType<typeof holding>
    drafts: Drafts
    place: string
    placeholder: string
    send: (say: string, files: Carried[], request: string) => Promise<void>
  },
) => {
  let [, again] = useHeld(0)
  useSoon(() => next.on(() => again((n) => n + 1)), [])
  let { request, carried } = next.get()
  return h(Ux.Box as never, {
    place,
    drafts,
    placeholder,
    attached: carried.length > 0,
    words: (body: string) => ({ entity: { eid: request }, content: { body } }),
    onSend: ({ content }: { content: { body: string } }) => {
      let say = content.body.trim()
      // One the phone could not keep goes back in the box, before whatever was
      // typed since, under the id its files are kept by.
      send(say, carried, request).catch((e) => {
        report(e as Error)
        drafts.type(
          place,
          [say, drafts.text(place)].filter(Boolean).join('\n'),
        )
        next.set({ request, carried: [...carried, ...next.get().carried] })
      })
      next.set({ request: crypto.randomUUID(), carried: [] })
      drafts.type(place, '')
    },
    onStop: () => {},
    // The press names its menu, which kit.tsx draws as iOS's own, growing
    // out of the press.
    before: [
      h(
        Composer.Attach,
        { key: 'add', as: 'button', type: 'button', popovertarget: ADD },
        h(Composer.Name, null, 'Attach a file'),
      ),
      h(
        Menu.Context,
        { key: 'adds', id: ADD, 'aria-label': 'Attach a file' },
        ADDS.map(([words, pick]) =>
          h(Menu.Item, {
            key: words,
            type: 'button',
            onClick: () => add(next, pick),
          }, words)
        ),
      ),
    ],
    // Drawn only while it holds a file: an empty one still pads the box's
    // foot, which leaves the box taller than its button.
    held: carried.length == 0 ? null : h(
      Attachments,
      { mod: 'held', 'aria-label': 'Files to send' },
      carried.map((f, i) =>
        h(Filed, {
          key: f.uri,
          name: f.name,
          mime: f.type,
          size: f.size,
          src: f.uri,
          remove: {
            onClick: () =>
              next.set({
                carried: next.get().carried.filter((_, j) => j != i),
              }),
          },
        })
      ),
    ),
  } as never)
}

// The box to write in: the web page's own, on a tree of its own, so typing
// repaints nothing of the conversation, and drawn as iOS's text view
// (kit.tsx draws the kit's `Composer` so). Its words are the person's draft
// for this conversation, kept in the Operator's store once the conversation
// says whose it is and where (`mine`), and on the phone alone before then.
let Box = (
  { mine, keep, placeholder, send }: {
    mine: Mine | null
    keep: string
    placeholder: string
    send: (say: string, files: Carried[], request: string) => Promise<void>
  },
) => {
  let { drawing, mounted } = useDrawing()
  let stored = useMemo(
    () =>
      mine
        ? draftsIn(phoneGraph(mine.person), mine.space, mine.person, report)
        : null,
    [mine?.space, mine?.person],
  )
  let place = mine?.place ?? ''
  useEffect(() => {
    if (!stored) return
    // Words typed on this phone before its draft was known join it.
    let here = localStorage.getItem(keep)
    if (here) {
      stored.restore(place, here)
      localStorage.removeItem(keep)
    }
    return () => stored.close()
  }, [stored])
  let drafts = useMemo(() => stored ?? keptOn(keep), [stored, keep])
  let next = useMemo(holding, [])
  let sent = useRef(send)
  sent.current = send
  let [node, setNode] = useState<Node | null>(null)
  useEffect(() =>
    mounted.current = mount(
      h(Asking, {
        next,
        drafts,
        place,
        placeholder,
        send: (...message) => sent.current(...message),
      }),
      drawing,
      (painted) => setNode(partIn(painted, 'Composer') ?? null),
      { fell: report },
    ), [drafts, place, placeholder])
  return node ? <Draw node={node} /> : null
}

// --- The tab ---------------------------------------------------------------

/** The space's Operator, and where their own machine answers them there
 * (`Space.machine`), the agent on it. */
export let Operator = (
  { person, space, name }: { person: string; space: Space; name: string },
) => {
  let { styles } = useStyles()
  let room = useContext(Room)
  let [which, setWhich] = useState<Which>(() =>
    space.machine &&
      localStorage.getItem(`yaks:which:${space.slug}`) == 'machine'
      ? 'machine'
      : 'operator'
  )
  let [session, setSession] = useState(() => machineSession(space.slug))
  // The conversation with the machine begins when its first message is
  // taken.
  useEffect(
    () =>
      messagesIn(phoneGraph(person), space.slug)
        .on(() => setSession(machineSession(space.slug))),
    [person, space.slug],
  )
  // Where the page begins in the window, which the keyboard rises to.
  let page = useRef<
    { measureInWindow: (f: (x: number, y: number) => void) => void }
  >(null)
  let [top, setTop] = useState(0)
  let placed = () =>
    page.current?.measureInWindow((_x: number, y: number) => setTop(y))
  let pick = (w: Which) => {
    setWhich(w)
    localStorage.setItem(`yaks:which:${space.slug}`, w)
  }
  return (
    <View style={styles.page} ref={page as never} onLayout={placed}>
      {space.machine
        ? (
          <Glass style={[styles.switch, { top: room.top }]}>
            {([['operator', name], ['machine', 'Your machine']] as const).map((
              [w, label],
            ) => (
              <Pressable
                key={w}
                onPress={() => pick(w)}
                style={[styles.side, w == which && styles.sideOn]}
              >
                <Text
                  style={[styles.sideText, w == which && styles.sideTextOn]}
                >
                  {label}
                </Text>
              </Pressable>
            ))}
          </Glass>
        )
        : null}
      <Room.Provider
        value={space.machine ? { ...room, top: room.top + 44 } : room}
      >
        {which == 'operator'
          ? (
            <Talk
              key='operator'
              person={person}
              space={space}
              which='operator'
              open=''
              top={top}
              placeholder={`Message ${name}`}
            />
          )
          : (
            <Talk
              key={`machine:${session ?? ''}`}
              person={person}
              space={space}
              which='machine'
              open={session}
              top={top}
              placeholder='Message the agent on your machine'
            />
          )}
      </Room.Provider>
    </View>
  )
}

let useStyles = styled(({ colors }) =>
  StyleSheet.create({
    page: { flex: 1 },
    content: { paddingHorizontal: 16, gap: 14 },
    box: { position: 'absolute', left: 0, right: 0 },
    foot: { gap: 10, paddingTop: 6 },
    typing: { color: colors.text, fontSize: 16, lineHeight: 22 },
    now: { color: colors.muted, fontSize: 14 },
    trouble: { color: colors.negative, fontSize: 14 },
    switch: {
      position: 'absolute',
      left: 12,
      right: 12,
      zIndex: 1,
      flexDirection: 'row',
      padding: 2,
      borderRadius: 12,
    },
    side: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 6,
      borderRadius: 8,
    },
    sideOn: { backgroundColor: colors.card },
    sideText: { color: colors.muted, fontSize: 14, fontWeight: '600' },
    sideTextOn: { color: colors.text },
  })
)
