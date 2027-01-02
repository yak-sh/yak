// The web's sidebar on the phone: the same component (@yaks/dashboard/Sidebar)
// over the same tree (@yaks/dashboard/side-tree), from the rows the person's
// page graph holds, painted by @yaks/native. It lies under the page, which
// slides aside to uncover it, as it does on the web at a phone's width: at the
// press of the bar's button, or after a finger moving right anywhere on a tab.
// An app or a web page open over it keeps its own swipes. A link pressed in it is the
// shell's to open (`go`).
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Keyboard,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { h } from 'preact'
import {
  useEffect as useSoon,
  useRef as useHeldRef,
  useState as useHeld,
} from 'preact/hooks'
import ellipsis from 'lucide/dist/esm/icons/ellipsis.mjs'
import type { Bundle } from '@yaks/graph'
import { mount, type Node } from '@yaks/native/paint'
import { Sidebar } from '@yaks/dashboard/Sidebar'
import { factsOf, type SidePlace, sideTree } from '@yaks/dashboard/side-tree'
import type { Picked } from '@yaks/dashboard/side-rows'
import { ACCOUNT } from '@yaks/dashboard/account-rows'
import { spaceTrash } from '@yaks/dashboard/space-pages'
import type { Host as Deployment } from '@yaks/platform/host'
import { homePath } from '@yaks/platform/routes'
import { brand } from '@yaks/site/mascot'
import { axis, placed, settles } from '@yaks/ux/swipe'
import { Draw, Host, useDrawing } from './kit.tsx'
import { covered } from './sheet.tsx'
import { Paper, styled } from './appearance.tsx'
import { phoneGraph } from './graph.ts'
import { report } from './report.ts'
import { APEX } from './yaks.ts'

/** The rows `line` answers in `person`'s page graph, kept current; what it
 * answered last, kept on the phone, until it answers again. */
export let useRows = (
  person: string | null,
  line: string | null,
): Bundle[] | undefined => {
  let key = person && line && `yaks:rows:${person}:${line}`
  let kept = useMemo((): Bundle[] | undefined => {
    try {
      return key
        ? JSON.parse(localStorage.getItem(key) ?? 'null') ?? undefined
        : undefined
    } catch {
      return undefined
    }
  }, [key])
  let [held, hold] = useState<{ key: string; rows: Bundle[] } | null>(null)
  useEffect(() => {
    if (!person || !line || !key) return
    let watch = phoneGraph(person).watch(line)
    let hear = () => {
      if (!watch.ready) return
      localStorage.setItem(key, JSON.stringify(watch.value))
      hold({ key, rows: watch.value })
    }
    let off = watch.subscribe(hear)
    hear()
    return () => {
      off()
      watch.close()
    }
  }, [key])
  return held && held.key == key ? held.rows : kept
}

type Drawn = Parameters<typeof Sidebar>[0]

// What the drawing holds, told again each time the shell's side of it moves.
let telling = (first: Drawn) => {
  let heard = new Set<() => void>()
  return {
    now: first,
    /** open the list of spaces */
    pick: () => {},
    tell(next: Drawn) {
      this.now = next
      for (let f of heard) f()
    },
    on: (f: () => void) => (heard.add(f), () => void heard.delete(f)),
  }
}

// How many apps the side lists before its More, so the person's account under
// them stays near.
let FIRST = 6
let MORE = '#more'

// The apps a side shows: the first few and the one open, then a More.
let cut = <I extends { current?: boolean }>(items: I[]) =>
  items.length <= FIRST + 1 ? items : [
    ...items.filter((a, i) => i < FIRST || a.current),
    { href: MORE, label: 'More', icon: ellipsis },
  ]

// The side, and its one fold, Manage: its toggle opens and closes it in place,
// and it opens by itself over the page being shown.
let Drawing = ({ held }: { held: ReturnType<typeof telling> }) => {
  let [, again] = useHeld(0)
  let [open, setOpen] = useHeld<boolean | undefined>(undefined)
  let [whole, setWhole] = useHeld(false)
  useSoon(() => held.on(() => again((n) => n + 1)), [])
  let side = useHeldRef<Element>(null)
  held.pick = () =>
    side.current?.querySelector('.Menu_Fold')?.setAttribute('open', '')
  let { space, ...rest } = held.now
  let press = (e: Event) => {
    let pressed = e.target as Element
    if (pressed.closest('a')?.getAttribute('href') == MORE) {
      e.preventDefault()
      return setWhole(true)
    }
    let toggle = pressed.closest('.SideNav_Toggle')
    if (toggle) setOpen(toggle.getAttribute('aria-expanded') != 'true')
  }
  return h(
    'div',
    { onClick: press, ref: side as never },
    h(Sidebar as never, {
      ...rest,
      space: space && {
        ...space,
        sections: space.sections.map((s) => ({
          ...s,
          // The web's script fits its apps to the side; here a count does.
          fit: false,
          items: (s.fit && !whole ? cut(s.items) : s.items).map((i) =>
            i.items ? { ...i, open } : i
          ),
        })),
      },
    } as never),
  )
}

// What a box holds. The side is drawn without its two outer boxes: the root,
// which lays the page's own ground, and `Drawing`'s, whose listener would paint
// it as one press, and VoiceOver would read the whole side as one button.
let within = (n: Node | null) => n?.kind == 'box' ? n.children[0] ?? null : n

/** The sidebar of the space `here`, on the page at `at`. */
export let Side = (
  { person, spaces, apps, waiting, here, place, env, go, picker }: {
    person: string
    /** the person's spaces, as their rows (@yaks/dashboard/side-rows) */
    spaces: Bundle[]
    /** the apps of `here`, and the Updates waiting on the person */
    apps?: Bundle[]
    waiting?: Bundle[]
    here: Picked & { eid: string }
    /** the page shown, whose address a change of space keeps */
    place: Pick<SidePlace, 'at' | 'current' | 'setting' | 'app'>
    env: Deployment
    go: (href: string) => void
    /** given what opens the list of spaces */
    picker: { current: () => void }
  },
) => {
  let { styles } = useStyles()
  let { drawing, mounted } = useDrawing()
  let room = useSafeAreaInsets()
  let account = useRows(person, ACCOUNT)
  let binned = useRows(person, here.owner ? spaceTrash(here.eid) : null)
  let tree = useMemo((): Drawn => ({
    brand: brand(APEX),
    home: homePath(env, here.slug),
    label: 'Menu',
    ...sideTree(
      env,
      {
        person,
        // yaks.app takes sellers.
        shops: true,
        ...factsOf(here.eid, { spaces, apps, account, waiting, binned }),
      },
      { here, space: here.eid, ...place },
    ),
    // Every space's Updates are a tab of their own here (updates.tsx).
    personal: undefined,
  }), [person, spaces, apps, account, waiting, binned, here, place, env])
  let held = useRef<ReturnType<typeof telling> | null>(null)
  held.current ??= telling(tree)
  useEffect(() => held.current!.tell(tree), [tree])
  useEffect(() => {
    picker.current = () => held.current!.pick()
  }, [])
  let going = useRef(go)
  going.current = go
  let [node, setNode] = useState<Node | null>(null)
  useEffect(() =>
    mounted.current = mount(
      h(Drawing, { held: held.current! }),
      drawing,
      (n) => setNode(within(within(n))),
      { fell: report, follow: (href) => going.current(href) },
    ), [])
  return (
    <Host.Provider value={{ base: APEX }}>
      <ScrollView
        contentContainerStyle={[styles.side, {
          paddingTop: room.top,
          paddingBottom: room.bottom + 12,
        }]}
      >
        {node ? <Draw node={node} /> : null}
      </ScrollView>
    </Host.Provider>
  )
}

/** The page over its side, which it slides away to show. */
export let Drawer = (
  { open, set, swipes, side, children }: {
    open: boolean
    /** whether a swipe opens it: an app and a web page keep their own */
    swipes: boolean
    set: (open: boolean) => void
    side: ReactNode
    children: ReactNode
  },
) => {
  let { styles } = useStyles()
  let width = Math.min(useWindowDimensions().width * 0.84, 340)
  let x = useRef(new Animated.Value(open ? width : 0)).current
  let still = useRef(false)
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then((on) => still.current = on)
    let heard = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (on) => still.current = on,
    )
    return () => heard.remove()
  }, [])
  let settle = (to: boolean) =>
    Animated.timing(x, {
      toValue: to ? width : 0,
      duration: still.current ? 0 : 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start()
  useEffect(() => {
    if (open) Keyboard.dismiss()
    settle(open)
  }, [open, width])
  // The gesture is made once and reads what stands now.
  let now = useRef({ open, width, set, swipes, settle })
  now.current = { open, width, set, swipes, settle }
  let drag = useRef(PanResponder.create({
    // A field being typed in keeps its touches, to place the caret.
    onMoveShouldSetPanResponderCapture: (e, { dx, dy }) =>
      !covered() && axis(dx, dy) == 'x' && dx < 0 == now.current.open &&
      (now.current.open || now.current.swipes) &&
      (e.target as unknown) !== TextInput.State.currentlyFocusedInput(),
    onPanResponderTerminationRequest: () => false,
    onPanResponderMove: (_, { dx }) => {
      let { open, width } = now.current
      x.setValue(width + placed('left', width, open, dx))
    },
    onPanResponderRelease: (_, { dx, vx }) => {
      let { open, width, set, settle } = now.current
      let to = settles('left', width, placed('left', width, open, dx), vx)
      settle(to)
      if (to != open) set(to)
    },
    onPanResponderTerminate: () => now.current.settle(now.current.open),
  })).current
  return (
    <View style={styles.under} {...drag.panHandlers}>
      <View
        style={[styles.beneath, { width }]}
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open}
      >
        {side}
      </View>
      <Animated.View
        style={[styles.over, { transform: [{ translateX: x }] }]}
      >
        <Paper />
        <View style={styles.page} accessibilityElementsHidden={open}>
          {children}
        </View>
        {open
          ? (
            <Pressable
              style={StyleSheet.absoluteFill}
              accessibilityRole='button'
              accessibilityLabel='Close the menu'
              onPress={() => set(false)}
            />
          )
          : null}
      </Animated.View>
    </View>
  )
}

let useStyles = styled(({ colors }) =>
  StyleSheet.create({
    page: { flex: 1 },
    under: { flex: 1, backgroundColor: colors.surface },
    beneath: { position: 'absolute', top: 0, bottom: 0, left: 0 },
    side: { flexGrow: 1 },
    over: {
      flex: 1,
      backgroundColor: colors.bg,
      shadowColor: '#000',
      shadowOpacity: .18,
      shadowRadius: 12,
      shadowOffset: { width: -2, height: 0 },
    },
  })
)
