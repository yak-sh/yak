// The Operator, drawn natively, and the person's conversation with the agent
// on their own machine (on the box, Shep's native session) beside it, for an
// owner. Each conversation's lines come from its chat page and its socket
// (live.ts), each drawn by the drawing the web page uses
// (@yaks/platform/operator-draw `Lines`) and painted by @yaks/native under
// that file's `look`, one row of a list at a time, so only the rows on screen
// are views. The box to write in is iOS's own text view, apart from the
// drawing, so a keystroke redraws nothing else; what is typed is the person's
// draft in the Operator's store (drafts.ts), the one the web page's box
// types. A message sent is kept on the phone until the Operator takes it
// (outbox.ts), with the files chosen for it (files.ts), and goes when the
// network lets it, however long that is.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActionSheetIOS,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import { h, type VNode } from 'preact'
import { useEffect as useSoon, useState as useHeld } from 'preact/hooks'
import { Running, Transcript } from '@yaks/ui/parts'
import { mount, type Node } from '@yaks/native/paint'
import { DatedRows } from '@yaks/ux/conversation'
import { drawLines, type Lines, put } from '@yaks/platform/operator-draw'
import { BROWSER_ZONE } from '@yaks/platform/local-time'
import { Draw, Host, Icon } from './kit.tsx'
import { styled, Text, useDrawing } from './appearance.tsx'
import plus from 'lucide/dist/esm/icons/plus.mjs'
import { report } from './report.ts'
import { APEX, MACHINE_MODEL, type Space } from './yaks.ts'
import { following, type Read } from './live.ts'
import {
  type Carried,
  flushing,
  type Letter,
  outbox,
  type Posted,
} from './outbox.ts'
import { draftsIn } from './drafts.ts'
import { looking, phoneGraph } from './graph.ts'
import * as files from './files.ts'

/** The lines drawn at first, and how many more each reach back draws. */
let WINDOW = 60

// Each line drawn, by the id it is put by, in the order the page shows them,
// each put where the web page puts it (operator-draw.ts `put`).
type Drawn = {
  id: string
  at?: string
  node: VNode
  of?: string[]
  live?: boolean
}[]
let drawnOf = (sent: Lines | null | undefined, into: Drawn = []) =>
  (sent ? drawLines(sent) : []).reduce(
    (held, { id, at, node, of, live, is }) =>
      put(
        held,
        {
          id,
          at,
          node: node as VNode,
          ...of ? { of } : {},
          ...live ? { live } : {},
        },
        is == 'theirs',
      ),
    into,
  )

// The space's chat page, which answers the conversation and the files its
// lines link to (`?attachment=`).
let chatOf = (space: Space) => `${APEX}/manage/${space.slug}/operator`

// Where the phone keeps the session of the person's conversation with their
// machine in `space`, once it has begun.
let machineKey = (space: Space) => `yaks:machine:${space.slug}`

// A value the drawing (Preact) and the screen (React) both follow.
let cell = <T,>(value: T) => {
  let hear = new Set<(v: T) => void>()
  return {
    get: () => value,
    set: (v: T) => {
      value = v
      for (let f of hear) f(v)
    },
    on: (f: (v: T) => void) => (hear.add(f), () => void hear.delete(f)),
  }
}
type Cell<T> = ReturnType<typeof cell<T>>

// --- Sending ---------------------------------------------------------------

// What a post's answer comes to: taken; refused with what the Operator said,
// for anything the person can change; anything else reached nobody.
let answered = async (r: Response): Promise<Posted> => {
  if (r.ok) return { taken: true }
  if (r.status < 500 && r.status != 408 && r.status != 429) {
    let said = await r.json().catch(() => null) as { message?: string } | null
    return { refused: said?.message ?? 'The message was refused.' }
  }
  throw new Error(`The Operator answered ${r.status}`)
}

let zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

// A message posted to the space's chat page as the web page's box posts it,
// under its own request id, with its files, and the fields `more` names.
let post = (space: Space, l: Letter, more: Record<string, string> = {}) => {
  let form = new FormData()
  form.append('request', l.request)
  form.append('say', l.say)
  for (let [name, value] of Object.entries(more)) form.append(name, value)
  for (let f of l.files) {
    // React Native's FormData sends a file it is given by its address.
    form.append('file', { uri: f.uri, name: f.name, type: f.type } as never)
  }
  return fetch(chatOf(space), {
    method: 'POST',
    body: form,
    headers: { accept: 'application/json', [BROWSER_ZONE]: zone() },
  })
}

// A message to the space's Operator.
let toOperator = async (space: Space, l: Letter) =>
  answered(await post(space, l))

// A message to the agent on the person's machine, with its files: the first
// begins the conversation, whose session the page answers, and the rest
// carry it on.
let toMachine = async (space: Space, l: Letter): Promise<Posted> => {
  let session = localStorage.getItem(machineKey(space))
  let r = await post(space, l, {
    to: 'machine',
    model: MACHINE_MODEL,
    ...session ? { session } : {},
  })
  if (r.ok && !session) {
    let begun = await r.json() as { session: string }
    localStorage.setItem(machineKey(space), begun.session)
  }
  return answered(r)
}

// Each space's messages waiting to go, kept on the phone, and posted for as
// long as the app runs, whichever tab is open.
let mailrooms = new Map<string, ReturnType<typeof mailroom>>()
let mailroom = (space: Space) => {
  let box = outbox(localStorage, `yaks:outbox:${space.slug}`)
  let heard = new Set<() => void>()
  let flush = flushing({
    box,
    // A message taken no longer needs the files kept for it.
    post: async (l) => {
      let got = await (l.to == 'machine' ? toMachine : toOperator)(space, l)
      if ('taken' in got) files.release(l.request)
      return got
    },
    changed: () => {
      for (let f of heard) f()
    },
    // A phone with no network is no break; a server that fails is.
    failed: (e) => {
      if (!(e instanceof TypeError)) report(e as Error)
    },
  })
  return {
    box,
    kick: flush.kick,
    on: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
    tell: () => {
      for (let f of heard) f()
    },
  }
}
let roomOf = (space: Space) => {
  let room = mailrooms.get(space.slug)
  if (!room) mailrooms.set(space.slug, room = mailroom(space))
  return room
}
// The phone came back: whatever waits goes now.
let comeBack = () => {
  for (let room of mailrooms.values()) room.kick()
}
AppState.addEventListener('change', (s) => s == 'active' && comeBack())
NetInfo.addEventListener((n) => n.isConnected && comeBack())

// --- The drawing -----------------------------------------------------------

// The conversation's newest lines, as the web page draws them. A press on an
// archive control acts here, as the page's own does.
let Drawing = (
  { lines, shown, running, at, reread, fail }: {
    lines: Cell<Drawn>
    shown: Cell<number>
    /** whether a turn is under way, when the newest line says its latest
     * step */
    running: Cell<boolean>
    at: string
    reread: () => void
    fail: (e: Error) => void
  },
) => {
  let [all, setAll] = useHeld(lines.get())
  let [n, setN] = useHeld(shown.get())
  useSoon(() => lines.on(setAll), [])
  useSoon(() => shown.on(setN), [])
  let [going, setGoing] = useHeld(running.get())
  useSoon(() => running.on(setGoing), [])
  let drawn = all.slice(-n)
  let newest = drawn.at(-1)?.id
  return h(
    Transcript.Lines,
    {
      as: 'main',
      onClick: async (e: Event) => {
        let button = (e.target as Element).closest?.(
          '[data-archive-entries], [data-intake-retry]',
        )
        if (!button) return
        let request = button.getAttribute('data-intake-retry')
        try {
          let r = await fetch(`${at}?${request ? 'retry' : 'archive'}=1`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              request ? { request } : {
                ids: button.getAttribute('data-archive-entries')!.split(','),
                restore: button.getAttribute('data-restore') == 'true',
              },
            ),
          })
          if (!r.ok) {
            throw new Error(
              request
                ? 'Message saved. Retry not confirmed. Try again.'
                : 'These entries could not be changed. Try again.',
            )
          }
          reread()
        } catch (e) {
          fail(e as Error)
        }
      },
    },
    h(DatedRows<Drawn[number]>, {
      lines: drawn,
      row: ({ id, node }, divider) =>
        h(
          Running.Provider,
          { key: id, value: going && id == newest },
          h(Transcript.Row, { key: id }, divider, node),
        ),
    }),
  )
}

// The rows a painted conversation holds, newest first, as the list draws
// them from its foot.
let rowsOf = (painted: Node | null): Node[] =>
  painted?.kind == 'box' ? [...painted.children].reverse() : []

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
  { space, which, open, placeholder, top }: {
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
  let at = chatOf(space)
  let room = roomOf(space)
  // The conversation as read last, kept on the phone, drawn at once while
  // it is read again.
  let keptAt = `yaks:talk:${at}:${open}`
  let kept = useMemo((): Read | null => {
    try {
      return open == null
        ? null
        : JSON.parse(localStorage.getItem(keptAt) ?? 'null')
    } catch {
      return null
    }
  }, [keptAt])
  let lines = useMemo(() => cell<Drawn>(drawnOf(kept?.lines)), [kept])
  let shown = useMemo(() => cell(WINDOW), [kept])
  let running = useMemo(() => cell(false), [kept])
  let [rows, setRows] = useState<Node[]>([])
  let [typing, setTyping] = useState('')
  let [now, setNow] = useState('')
  let [trouble, setTrouble] = useState('')
  let [online, setOnline] = useState(true)
  let [mine, setMine] = useState<Mine | null>(() =>
    kept?.person && kept.place && kept.space
      ? { person: kept.person, place: kept.place, space: kept.space }
      : null
  )
  let [letters, setLetters] = useState(() => room.box.all())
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
        lines,
        shown,
        running,
        at,
        reread: () => follower.current?.reread(),
        fail,
      }),
      drawing,
      (painted) => setRows(rowsOf(painted)),
      { fell: report, follow: follow(at) },
    ), [lines])
  // The conversation, kept current, and the phone looking at it while it
  // is on screen (graph.ts).
  useEffect(() => looking(), [])
  useEffect(() => {
    if (open == null) return
    let f = follower.current = following({
      at,
      open,
      graph: phoneGraph,
      heard: {
        read: (got) => {
          localStorage.setItem(keptAt, JSON.stringify(got))
          setTrouble('')
          lines.set(drawnOf(got.lines))
          setNow(got.now ?? '')
          if (got.person && got.place && got.space) {
            let { person, place, space } = got
            setMine((was) =>
              was && was.person == person && was.place == place
                ? was
                : { person, place, space }
            )
          }
        },
        lines: (sent) => lines.set(drawnOf(sent, lines.get())),
        typing: setTyping,
        now: setNow,
        online: setOnline,
        trouble: fail,
      },
    })
    // What came while the app slept is read as it wakes.
    let woke = AppState.addEventListener(
      'change',
      (s) => s == 'active' && f.reread(),
    )
    return () => {
      woke.remove()
      f.stop()
      follower.current = null
    }
  }, [at, open])
  useEffect(() => running.set(!!now), [running, now])
  useEffect(() => room.on(() => setLetters(room.box.all())), [room])
  let waiting = letters.filter((l) => l.to == which)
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
          contentContainerStyle={styles.content}
          data={rows}
          keyExtractor={(row, i) => `${row.key ?? i}`}
          renderItem={({ item }) => <Draw node={item} />}
          initialNumToRender={12}
          maxToRenderPerBatch={8}
          windowSize={9}
          keyboardDismissMode='interactive'
          keyboardShouldPersistTaps='handled'
          // Reaching the top draws more of the lines read.
          onEndReached={() => {
            if (lines.get().length > shown.get()) {
              shown.set(shown.get() + WINDOW)
            }
          }}
          onEndReachedThreshold={0.5}
          maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
          ListHeaderComponent={
            <View style={styles.foot}>
              {typing ? <Text style={styles.typing}>{typing}</Text> : null}
              {waiting.map((l) => (
                <Waiting
                  key={l.request}
                  letter={l}
                  online={online}
                  again={() => {
                    room.box.again(l.request)
                    room.tell()
                    room.kick()
                  }}
                  drop={() => {
                    room.box.drop(l.request)
                    files.release(l.request)
                    room.tell()
                  }}
                />
              ))}
              {now ? <Text style={styles.now}>{now}</Text> : null}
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
      <Box
        key={`${at}|${which}|${mine?.place ?? ''}`}
        mine={mine}
        keep={`yaks:draft:${space.slug}:${which}`}
        placeholder={placeholder}
        send={(say, carried, request) => {
          room.box.add({
            request,
            to: which,
            say,
            files: carried,
            at: Date.now(),
          })
          room.tell()
          room.kick()
        }}
      />
    </KeyboardAvoidingView>
  )
}

// A message the Operator has not taken yet: going, waiting for the network,
// or refused, with what it said and a way to send it again or take it back.
let Waiting = (
  { letter, online, again, drop }: {
    letter: Letter
    online: boolean
    again: () => void
    drop: () => void
  },
) => {
  let { styles } = useStyles()
  return (
    <View style={styles.mine}>
      <Text style={styles.mineText}>{letter.say}</Text>
      {letter.files.length
        ? (
          <Text style={styles.mineNote}>
            {letter.files.map((f) => f.name).join(', ')}
          </Text>
        )
        : null}
      {letter.refused
        ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.trouble}>{letter.refused}</Text>
            <View style={styles.acts}>
              <Pressable onPress={again}>
                <Text style={styles.act}>Send again</Text>
              </Pressable>
              <Pressable onPress={drop}>
                <Text style={styles.act}>Delete</Text>
              </Pressable>
            </View>
          </View>
        )
        : (
          <Text style={styles.mineNote}>
            {online ? 'Sending…' : 'Waiting for the network'}
          </Text>
        )}
    </View>
  )
}

// --- The box ---------------------------------------------------------------

// The box to write in: iOS's own text view, its words the person's draft for
// this conversation, kept in the Operator's store once the conversation says
// whose it is and where (`mine`), and on the phone alone before then.
let Box = (
  { mine, keep, placeholder, send }: {
    mine: Mine | null
    keep: string
    placeholder: string
    send: (say: string, files: Carried[], request: string) => void
  },
) => {
  let { colors, styles } = useStyles()
  let drafts = useMemo(
    () =>
      mine
        ? draftsIn(phoneGraph(mine.person), mine.space, mine.person, report)
        : null,
    [mine?.space, mine?.person],
  )
  let place = mine?.place ?? ''
  let [words, setWords] = useState(() =>
    drafts ? drafts.text(place) : localStorage.getItem(keep) ?? ''
  )
  // A request id for the next message, which the files chosen for it are
  // kept under.
  let [request, setRequest] = useState(() => crypto.randomUUID())
  let [carried, setCarried] = useState<Carried[]>([])
  useEffect(() => {
    if (!drafts) return
    // Words typed on this phone before its draft was known join it.
    let here = localStorage.getItem(keep)
    if (here) {
      drafts.restore(place, here)
      localStorage.removeItem(keep)
    }
    // What is typed elsewhere comes in as the page graph hears it.
    let off = drafts.follow(() => {
      let text = drafts.text(place)
      setWords((was) => was == text ? was : text)
    })
    return () => {
      off()
      drafts.close()
    }
  }, [drafts])
  let type = (text: string) => {
    setWords(text)
    if (drafts) drafts.type(place, text)
    else if (text) localStorage.setItem(keep, text)
    else localStorage.removeItem(keep)
  }
  let go = () => {
    let say = words.trim()
    if (!say && !carried.length) return
    send(say, carried, request)
    setCarried([])
    setRequest(crypto.randomUUID())
    type('')
  }
  let attach = () =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: ['Photo Library', 'Take Photo', 'Choose File', 'Cancel'],
        cancelButtonIndex: 3,
      },
      async (i) => {
        let pick = [files.photos, files.camera, files.documents][i]
        if (!pick) return
        try {
          let got = await pick(request)
          setCarried((was) => [...was, ...got])
        } catch (e) {
          report(e as Error)
        }
      },
    )
  return (
    <View style={styles.box}>
      {carried.length
        ? (
          <View style={styles.chips}>
            {carried.map((f, i) => (
              <Pressable
                key={f.uri}
                onPress={() =>
                  setCarried((was) => was.filter((_, j) => j != i))}
                style={styles.chip}
              >
                <Text style={styles.chipText} numberOfLines={1}>
                  {f.name} ✕
                </Text>
              </Pressable>
            ))}
          </View>
        )
        : null}
      <View style={styles.row}>
        <Pressable
          onPress={attach}
          accessibilityLabel='Attach a file'
          style={styles.plus}
        >
          <Icon of={plus} color={colors.accent} size={24} />
        </Pressable>
        <TextInput
          style={styles.field}
          value={words}
          onChangeText={type}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline
          textAlignVertical='top'
        />
        <Pressable
          onPress={go}
          style={({ pressed }) => [styles.send, { opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
    </View>
  )
}

// --- The tab ---------------------------------------------------------------

/** The space's Operator, and where their own machine answers them there
 * (`Space.machine`), the agent on it. */
export let Operator = (
  { space, name }: { space: Space; name: string },
) => {
  let { styles } = useStyles()
  let room = roomOf(space)
  let [which, setWhich] = useState<Which>(() =>
    space.machine &&
      localStorage.getItem(`yaks:which:${space.slug}`) == 'machine'
      ? 'machine'
      : 'operator'
  )
  let [session, setSession] = useState(() =>
    localStorage.getItem(machineKey(space))
  )
  // The conversation with the machine begins when its first message is
  // taken.
  useEffect(
    () => room.on(() => setSession(localStorage.getItem(machineKey(space)))),
    [room],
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
          <View style={styles.switch}>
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
          </View>
        )
        : null}
      {which == 'operator'
        ? (
          <Talk
            key='operator'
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
            space={space}
            which='machine'
            open={session}
            top={top}
            placeholder='Message the agent on your machine'
          />
        )}
    </View>
  )
}

let useStyles = styled(({ colors, drawing: { classes }, font }) =>
  StyleSheet.create({
    page: { flex: 1 },
    content: { paddingVertical: 12, paddingHorizontal: 16, gap: 14 },
    foot: { gap: 10, paddingTop: 6 },
    typing: { color: colors.text, fontSize: 16, lineHeight: 22 },
    now: { color: colors.muted, fontSize: 14 },
    trouble: { color: colors.negative, fontSize: 14 },
    mine: {
      ...classes.Transcript_Bubble,
      gap: 4,
    },
    mineText: { color: colors.text, fontSize: 16, lineHeight: 22 },
    mineNote: { color: colors.muted, fontSize: 13 },
    acts: { flexDirection: 'row', gap: 16 },
    act: { color: colors.accent, fontSize: 15, fontWeight: '600' },
    box: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 6,
    },
    row: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    field: {
      flex: 1,
      maxHeight: 140,
      ...classes.Field,
      minHeight: 44,
      fontFamily: font,
      fontSize: 16,
      borderWidth: 1,
      paddingHorizontal: 14,
      paddingTop: 9,
      paddingBottom: 9,
    },
    plus: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    send: {
      ...classes.Button,
      ...classes['Button-go'],
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    sendText: { color: colors.bg, fontSize: 16, fontWeight: '600' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      backgroundColor: colors.card,
      borderRadius: 12,
      paddingHorizontal: 10,
      paddingVertical: 5,
      maxWidth: 220,
    },
    chipText: { color: colors.text, fontSize: 13 },
    switch: {
      flexDirection: 'row',
      margin: 8,
      padding: 2,
      borderRadius: 10,
      backgroundColor: colors.surface,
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
