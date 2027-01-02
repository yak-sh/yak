// A kit-built app drawn natively: its view (loaded from the app by
// @yaks/native/remote) renders through Preact into the in-memory DOM,
// @yaks/native paints that as plain nodes, and this file is the one place
// they become React Native views. Each feels as iOS's own does: a field
// brings up the keyboard its entry takes and stays up while a list is added
// to, a pick is an action sheet, a switch and a pick tick under the finger,
// the page scrolls with momentum, the keyboard is dragged away with it, and a
// pull refreshes it. What only a browser draws, or a view that breaks, says
// so and opens the app's web page.
import {
  Component,
  type ComponentType,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AccessibilityInfo,
  ActionSheetIOS,
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect'
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
  Text as SvgText,
} from 'react-native-svg'
import { h } from 'preact'
import {
  type Drawing,
  type Field,
  mount,
  type Mounted,
  type Node,
  partIn,
  type Pick,
  type Run,
  type Shape,
} from '@yaks/native/paint'
import { type Claim, claims } from '@yaks/native/ios'
import { type NativeView, store } from '@yaks/native/remote'
import type { App } from './yaks.ts'
import { styled, Text, usePaint } from './appearance.tsx'
import type { IconNode } from 'lucide'
import paperclip from 'lucide/dist/esm/icons/paperclip.mjs'
import { report } from './report.ts'
import { Dialog, Menu, Sheet } from './sheet.tsx'

/** What a drawing knows of the page it is on: the address its relative
 * links and pictures are read against, and how to open it on the web. */
export let Host = createContext<
  { base: string; web?: (url: string) => void }
>({
  base: '',
})

// A native text view takes the words' style; a press around it takes the box.
let WORDS = new Set([
  'color',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'textAlign',
])
let split = (style: object) => {
  let words: Record<string, unknown> = {}, box: Record<string, unknown> = {}
  for (let [k, v] of Object.entries(style)) (WORDS.has(k) ? words : box)[k] = v
  return { words, box }
}

// The touch iOS gives a switch and a picker's wheel as they move.
let tick = () => Haptics.selectionAsync().catch(() => {})

let dimmed = ({ pressed }: { pressed: boolean }) => ({
  opacity: pressed ? 0.6 : 1,
})

let run = (r: Run, i: number) =>
  typeof r == 'string' ? r : (
    <Text key={r.key ?? i} style={r.style} onPress={r.press}>
      {r.runs.map(run)}
    </Text>
  )

// A field that takes a day, as a pick of the next two weeks. iOS's own calendar
// is a native module, which the shell does not carry.
let DAYS = 14
let dayPick = (node: Field): Pick => ({
  kind: 'pick',
  key: node.key,
  style: node.style,
  value: node.value,
  placeholder: 'Choose a day',
  disabled: node.traits.editable === false,
  options: Array.from({ length: DAYS }, (_, i) => {
    let now = new Date()
    let day = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + i + 1,
    )
    let two = (n: number) => String(n).padStart(2, '0')
    return {
      value: `${day.getFullYear()}-${two(day.getMonth() + 1)}-${
        two(day.getDate())
      }`,
      label: day.toLocaleDateString(undefined, {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
      }),
    }
  }),
  choose: node.type,
})

// A pick opens iOS's action sheet of its options, the chosen one marked.
let choose = (node: Pick) => {
  let labels = node.options.map((o) =>
    o.value == node.value ? `${o.label} ✓` : o.label
  )
  let chosen = (i: number) => {
    if (i >= node.options.length) return
    tick()
    node.choose(node.options[i].value)
  }
  if (Platform.OS == 'ios') {
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...labels, 'Cancel'], cancelButtonIndex: labels.length },
      chosen,
    )
  } else {
    Alert.alert(
      '',
      '',
      labels.map((text, i) => ({ text, onPress: () => chosen(i) })),
    )
  }
}

// A drawing's shapes as react-native-svg's, its attributes and its look in
// their names: `stroke-width` as `strokeWidth`, the DOM's lowercased
// `viewbox` as `viewBox`.
let SHAPES: Record<string, ComponentType<Record<string, unknown>>> = {
  circle: Circle,
  ellipse: Ellipse,
  g: G,
  line: Line,
  path: Path,
  polygon: Polygon,
  polyline: Polyline,
  rect: Rect,
  text: SvgText,
}
let CASED: Record<string, string> = {
  viewbox: 'viewBox',
  preserveaspectratio: 'preserveAspectRatio',
}
let PAINT = new Set([
  'fill',
  'fillOpacity',
  'opacity',
  'stroke',
  'strokeDasharray',
  'strokeLinecap',
  'strokeLinejoin',
  'strokeOpacity',
  'strokeWidth',
])
let propsOf = (attrs: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(attrs).filter(([k]) =>
      !['class', 'style', 'aria-hidden', 'focusable', 'role'].includes(k)
    ).map(([k, v]) => [
      CASED[k] ?? k.replace(/-(\w)/g, (_, c) => c.toUpperCase()),
      v,
    ]),
  )
let paintOf = (style: object) => {
  let paint: Record<string, unknown> = {}, rest: Record<string, unknown> = {}
  for (let [k, v] of Object.entries(style)) {
    ;(PAINT.has(k) ? paint : rest)[k] = v
  }
  return { paint, rest }
}

let shaped = (s: Shape, i: number): ReactNode => {
  let Of = SHAPES[s.tag]
  if (!Of) return null
  return (
    <Of key={i} {...propsOf(s.attrs)} {...paintOf(s.style).paint}>
      {s.tag == 'text' ? null : s.shapes.map(shaped)}
    </Of>
  )
}

// A drawing as tall as its look says, or across the width it is given at
// the shape its viewBox has.
let Drawn = ({ node }: { node: Drawing }) => {
  let { color, ...style } = node.style as Record<string, unknown>
  let { paint, rest } = paintOf(style)
  let props = propsOf(node.attrs)
  let [, , w, h] = String(props.viewBox ?? '0 0 24 24').split(/[\s,]+/)
    .map(Number)
  let sized = rest.width != null || rest.height != null
  // Its look sizes it where that says; an attribute may be in a browser's ems.
  if (sized) {
    delete props.width
    delete props.height
  }
  return (
    <View
      style={[sized ? null : { width: '100%', aspectRatio: w / h || 1 }, rest]}
    >
      <Svg
        width='100%'
        height='100%'
        color={color as string}
        {...props}
        {...paint}
      >
        {node.shapes.map(shaped)}
      </Svg>
    </View>
  )
}

/** A Lucide mark, drawn with the kit's Icon stroke. */
export let Icon = (
  { of, color, size = 22 }: { of: IconNode; color: string; size?: number },
) => {
  let { drawing } = useStyles()
  return (
    <Drawn
      node={{
        kind: 'drawing',
        key: 0,
        style: { ...drawing.classes.Icon, color, width: size, height: size },
        attrs: { viewBox: '0 0 24 24' },
        shapes: of.map(([tag, attrs]) => ({
          tag,
          attrs: Object.fromEntries(
            Object.entries(attrs).map(([k, v]) => [k, String(v)]),
          ),
          style: {},
          shapes: [],
        })),
      }}
    />
  )
}

// What the shell cannot draw, said as such, with the app's page a press away.
let Elsewhere = ({ words }: { words: string }) => {
  let { base, web } = useContext(Host)
  let { styles } = useStyles()
  return (
    <Pressable
      onPress={web && (() => web(base))}
      style={(s) => [styles.elsewhere, dimmed(s)]}
    >
      <Text style={styles.elsewhereText}>
        This part shows on the app’s web page{words ? `: ${words}` : ''}.
      </Text>
      {web ? <Text style={styles.elsewhereGo}>Open it on the web</Text> : null}
    </Pressable>
  )
}

// What a claimed part is made of, found in what it holds.
let fieldIn = (n: Node): Field | undefined =>
  n.kind == 'field'
    ? n
    : n.kind == 'box'
    ? n.children.reduce<Field | undefined>((f, c) => f ?? fieldIn(c), undefined)
    : undefined
let holds = (n: Node, inner?: Node): boolean =>
  !!inner &&
  (n == inner || n.kind == 'box' && n.children.some((c) => holds(c, inner)))
let pressOf = (n?: Node) => n && 'press' in n ? n.press : undefined
let said = (n?: Node): string =>
  n?.kind == 'text'
    ? n.runs.map((r) => typeof r == 'string' ? r : said(r)).join('')
    : n?.kind == 'box'
    ? n.children.map(said).join(' ').trim()
    : ''

// The kit's Composer as iOS's own message box: the press that adds files, a
// text view that grows with its lines, what it holds under them, and Send.
// What is typed is held here as it is typed and told to the part's field, so
// a keystroke waits on no repaint; words that come from elsewhere (a draft
// typed in a browser, the box emptied by a send) are taken up as they are
// painted. The phone's box has no Stop.
let Written = ({ node }: { node: Node }) => {
  let { colors, styles } = useStyles()
  let field = fieldIn(node)
  let attach = partIn(node, 'Composer_Attach')
  let send = partIn(node, 'Composer_Send')
  let stop = partIn(node, 'Composer_Stop')
  let well = partIn(node, 'Composer_Well')
  let value = field?.value ?? ''
  let [words, setWords] = useState(value)
  // What was typed here and is not yet painted back: a paint of one of these
  // is this box's own echo, never a reason to move the caret.
  let typed = useRef<string[]>([])
  useEffect(() => {
    let at = typed.current.indexOf(value)
    typed.current = typed.current.slice(at + 1)
    if (at >= 0) return
    typed.current = []
    setWords(value)
  }, [value])
  let type = (text: string) => {
    typed.current.push(text)
    setWords(text)
    field?.type(text)
  }
  let own = [field, attach, send, stop]
  let rest = (of: Node | undefined, but: (Node | undefined)[]) =>
    (of?.kind == 'box' ? of.children : []).filter((c) =>
      !but.some((b) => holds(c, b))
    ).map((c) => <Draw key={c.key} node={c} />)
  let tools = node.kind == 'box'
    ? node.children.find((c) => c != send && holds(c, send))
    : undefined
  let go = pressOf(send)
  let add = pressOf(attach)
  return (
    <View style={styles.written}>
      {rest(node, [...own, well, tools])}
      <View style={styles.writtenRow}>
        {attach
          ? (
            <Pressable
              onPress={add}
              accessibilityLabel={said(attach)}
              style={styles.writtenAdd}
            >
              <Icon of={paperclip} color={colors.accent} size={24} />
            </Pressable>
          )
          : null}
        <View style={styles.writtenWell}>
          {field
            ? (
              <TextInput
                style={styles.writtenField}
                value={words}
                onChangeText={type}
                placeholder={field.placeholder}
                placeholderTextColor={colors.muted}
                multiline={field.lines}
                textAlignVertical='top'
                onSubmitEditing={field.lines ? undefined : field.submit}
              />
            )
            : null}
          {rest(well, [field])}
        </View>
        {rest(tools, [send, stop])}
        {send
          ? (
            <Pressable
              onPress={go}
              style={(s) => [styles.writtenSend, dimmed(s)]}
            >
              <Text style={styles.writtenSendText}>{said(send)}</Text>
            </Pressable>
          )
          : null}
      </View>
    </View>
  )
}

// Whether this phone draws Liquid Glass (iOS 26 and later).
let GLASS = (() => {
  try {
    return isLiquidGlassAvailable()
  } catch {
    return false
  }
})()

/** Whether a part is drawn in Liquid Glass: where the phone has it, and the
 * person has not asked iOS to reduce transparency. */
export let useGlass = () => {
  let [clear, setClear] = useState(GLASS)
  useEffect(() => {
    if (!GLASS) return
    AccessibilityInfo.isReduceTransparencyEnabled().then(
      (reduced) => setClear(!reduced),
      () => {},
    )
    let heard = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (reduced) => setClear(!reduced),
    )
    return () => heard.remove()
  }, [])
  return clear
}

// The kit's Tabs as iOS's tab bar: each tab its icon over its word, the one
// that is on in the accent. In Liquid Glass the bar floats as one capsule of
// glass that answers the finger; without it, a plain bar under a hairline.
let Tabbed = ({ node }: { node: Node }) => {
  let { colors, styles } = useStyles()
  let glass = useGlass()
  let tabs = node.kind == 'box' ? node.children : []
  let row = tabs.map((tab) => {
    let on = !!tab.parts?.includes('Tabs_Tab-on')
    let ink = on ? colors.accent : glass ? colors.text : colors.muted
    let mark = tab.kind == 'box'
      ? tab.children.find((c): c is Drawing => c.kind == 'drawing')
      : undefined
    let press = pressOf(tab)
    let badge = partIn(tab, 'Tabs_Badge')
    let count = said(badge)
    let label = tab.kind == 'box'
      ? tab.children.filter((c) => c != badge).map(said).join(' ').trim()
      : said(tab)
    return (
      <Pressable
        key={tab.key}
        accessibilityRole='tab'
        accessibilityLabel={count ? `${label}, ${count} waiting` : label}
        accessibilityState={{ selected: on }}
        onPress={press && (() => {
          if (!on) tick()
          press!()
        })}
        style={(s) => [
          styles.tab,
          glass
            ? on && styles.tabLit
            : [split(tab.style).box, on && styles.tabRaised],
          dimmed(s),
        ]}
      >
        {mark
          ? (
            <Drawn
              node={{
                ...mark,
                style: { ...mark.style, color: ink, width: 22, height: 22 },
              }}
            />
          )
          : null}
        <Text numberOfLines={1} style={[styles.tabText, { color: ink }]}>
          {label}
        </Text>
        {count ? <Text style={styles.tabCount}>{count}</Text> : null}
      </Pressable>
    )
  })
  return glass
    ? (
      <View style={styles.tabsFloat}>
        <GlassView
          glassEffectStyle='regular'
          isInteractive
          style={styles.tabsGlass}
        >
          {row}
        </GlassView>
      </View>
    )
    : <View style={styles.tabs}>{row}</View>
}

// The kit parts iOS has a control of its own for, by the part's name, each
// drawn from the node painted for it (@yaks/native/ios `claims` lists them).
// A part with none is drawn as painted.
let OWN: Record<Claim, ComponentType<{ node: Node }>> = {
  Composer: Written,
  Tabs: Tabbed,
}

/** The look a tree is mounted in, claiming the parts drawn here. A skin or
 * system change repaints the mounted tree without losing its state. */
export let useDrawing = () => {
  let { drawing: worn } = usePaint()
  let drawing = useMemo(() => ({ ...worn, claims }), [worn])
  let mounted = useRef<Mounted | null>(null)
  useEffect(() => mounted.current?.wear(drawing), [drawing])
  return { drawing, mounted }
}

/** A painted node as React Native views; a part claimed in `OWN`, as iOS's
 * own. */
export let Draw = ({ node }: { node: Node }) => {
  let { base } = useContext(Host)
  let { colors, styles, font } = useStyles()
  let Own = node.as && OWN[node.as as Claim]
  if (Own) return <Own node={node} />
  switch (node.kind) {
    case 'text': {
      if (!node.press) {
        return <Text style={node.style}>{node.runs.map(run)}</Text>
      }
      let { words, box } = split(node.style)
      return (
        <Pressable onPress={node.press} style={(s) => [box, dimmed(s)]}>
          <Text style={words}>{node.runs.map(run)}</Text>
        </Pressable>
      )
    }
    case 'field':
      if (node.date) return <Draw node={dayPick(node)} />
      return (
        <TextInput
          {
            // An `autocomplete` iOS does not know is one it ignores.
            ...node.traits as TextInputProps
          }
          style={[{ fontFamily: font }, node.style]}
          value={node.value}
          placeholder={node.placeholder}
          placeholderTextColor={colors.muted}
          multiline={node.lines}
          onChangeText={node.type}
          onSubmitEditing={node.submit}
        />
      )
    case 'toggle': {
      let { words, box } = split(node.style)
      let flip = () => {
        tick()
        node.flip()
      }
      return (
        <Pressable
          onPress={flip}
          style={[box, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}
        >
          <Switch
            value={node.on}
            onValueChange={flip}
            trackColor={{ true: colors.accent }}
          />
          <Text style={[words, { flex: 1 }]}>{node.label.map(run)}</Text>
        </Pressable>
      )
    }
    case 'pick': {
      let { words, box } = split(node.style)
      let label = node.options.find((o) => o.value == node.value)?.label ??
        node.placeholder ?? ''
      return (
        <Pressable
          disabled={node.disabled}
          onPress={() => choose(node)}
          style={(s) => [box, styles.pick, dimmed(s)]}
        >
          <Text style={[words, { flex: 1 }]}>{label}</Text>
          <Text style={[words, { color: colors.dim }]}>⌄</Text>
        </Pressable>
      )
    }
    case 'drawing':
      return <Drawn node={node} />
    case 'image':
      return (
        <Image
          source={{ uri: new URL(node.uri, base || undefined).href }}
          accessibilityLabel={node.alt}
          style={node.style}
          resizeMode='cover'
        />
      )
    case 'sheet':
      return <Sheet node={node} draw={(n) => <Draw node={n} />} />
    case 'menu':
      return <Menu node={node} />
    case 'dialog':
      return <Dialog node={node} draw={(n) => <Draw key={n.key} node={n} />} />
    case 'web':
      return <Elsewhere words={node.words} />
    case 'box': {
      let kids = node.children.map((c) => <Draw key={c.key} node={c} />)
      return node.press
        ? (
          <Pressable
            style={(s) => [node.style, dimmed(s)]}
            onPress={node.press}
          >
            {kids}
          </Pressable>
        )
        : <View style={node.style}>{kids}</View>
    }
  }
}

// A drawing that throws shows the app's web page a press away, rather than
// taking the shell down.
class Caught extends Component<{ children: ReactNode }, { fault?: string }> {
  override state: { fault?: string } = {}
  static getDerivedStateFromError(e: Error) {
    return { fault: e.message }
  }
  override componentDidCatch(e: Error) {
    report(e)
  }
  override render() {
    return this.state.fault != null
      ? <Elsewhere words={this.state.fault} />
      : this.props.children
  }
}

/** One kit-built app, drawn natively; `web` opens a page of it on the web. */
export let Kit = (
  { app, view, web }: {
    app: App
    view: NativeView
    web: (url: string) => void
  },
) => {
  let { colors, styles } = useStyles()
  let { drawing, mounted } = useDrawing()
  let [node, setNode] = useState<Node | null>(null)
  // A pull mounts the view again, which reads its rows afresh.
  let [round, setRound] = useState(0)
  let [pulled, setPulled] = useState(false)
  useEffect(() => {
    let home = new URL(app.url)
    return mounted.current = mount(
      h(view, { store: store(`${app.url}api`) }),
      drawing,
      (n) => {
        setNode(n)
        setPulled(false)
      },
      {
        fell: report,
        // A link within the app opens its page; any other, the browser.
        follow: (href) => {
          let to = new URL(href, home)
          if (to.origin == home.origin) web(to.href)
          else Linking.openURL(to.href)
        },
      },
    )
  }, [app.url, view, round])
  return (
    <Host.Provider value={{ base: app.url, web }}>
      <ScrollView
        style={styles.page}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='interactive'
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            tintColor={colors.muted}
            onRefresh={() => {
              setPulled(true)
              setRound((r) => r + 1)
            }}
          />
        }
      >
        <Caught key={round}>{node ? <Draw node={node} /> : null}</Caught>
      </ScrollView>
    </Host.Provider>
  )
}

let useStyles = styled(({ colors, drawing: { classes }, font }) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.bg },
    written: { paddingHorizontal: 12, paddingVertical: 8, gap: 6 },
    writtenRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
    writtenAdd: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    writtenWell: {
      flex: 1,
      ...classes.Field,
      minHeight: 44,
      borderWidth: 1,
    },
    writtenField: {
      maxHeight: 140,
      color: colors.text,
      fontFamily: font,
      fontSize: 16,
      paddingHorizontal: 14,
      paddingTop: 9,
      paddingBottom: 9,
    },
    writtenSend: {
      ...classes.Button,
      ...classes['Button-go'],
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 9,
    },
    writtenSendText: { color: colors.bg, fontSize: 16, fontWeight: '600' },
    content: { paddingBottom: 48 },
    tabs: {
      flexDirection: 'row',
      gap: 10,
      paddingTop: 7,
      paddingHorizontal: 5,
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    tabsFloat: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: 2 },
    tabsGlass: {
      flexDirection: 'row',
      gap: 4,
      padding: 4,
      borderRadius: 32,
      overflow: 'hidden',
    },
    tab: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 48,
      paddingVertical: 6,
      gap: 2,
    },
    tabLit: { borderRadius: 28, backgroundColor: colors.accent + '24' },
    tabRaised: {
      shadowColor: colors.text,
      shadowOpacity: .1,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
    },
    tabText: { fontSize: 13, fontWeight: '600' },
    tabCount: {
      ...classes.Badge,
      position: 'absolute',
      top: 2,
      left: '50%',
      marginLeft: 6,
    },
    pick: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    elsewhere: {
      borderColor: colors.border2,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderRadius: 14,
      padding: 16,
      gap: 6,
    },
    elsewhereText: { color: colors.muted, fontSize: 15 },
    elsewhereGo: { color: colors.link, fontSize: 15, fontWeight: '600' },
  })
)
