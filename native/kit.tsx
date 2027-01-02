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
  Keyboard,
  LayoutAnimation,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Switch,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from 'react-native'
import * as Haptics from 'expo-haptics'
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect'
import { BlurView } from 'expo-blur'
import MaskedView from '@react-native-masked-view/masked-view'
import {
  Button as Offer,
  Host as Swift,
  HStack,
  Image as Symbol,
  Menu as Grown,
  Text as Said,
} from '@expo/ui/swift-ui'
import {
  accessibilityLabel,
  font as faced,
  foregroundStyle,
  lineLimit,
  padding,
} from '@expo/ui/swift-ui/modifiers'
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Polyline,
  Rect,
  Stop,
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
import arrowUp from 'lucide/dist/esm/icons/arrow-up.mjs'
import { report } from './report.ts'
import { Dialog, Menu, Sheet } from './sheet.tsx'

/** What a drawing knows of the page it is on: the address its relative
 * links and pictures are read against, and how to open it on the web. */
/** How far a page's content is inset so its ends clear what floats over it:
 * the shell's buttons above and its tab bar below. A page scrolls the whole
 * height of the screen and pads its content by this. */
export let Room = createContext({ top: 0, bottom: 0 })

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
  // At rest it is one pill: the press that adds files, the words cut to one
  // line, and Send. With the caret in it the same shape grows into a rounded
  // box: the words take its whole width over as many lines as they need, and
  // the presses sit in a row beneath them. The presses stay at its bottom
  // corners throughout, so nothing is drawn anew and the caret is kept.
  let [open, setOpen] = useState(false)
  let [ends, setEnds] = useState(44)
  let still = useStill()
  let grow = (to: boolean) => {
    if (!still.current) {
      LayoutAnimation.configureNext(
        LayoutAnimation.create(220, 'easeInEaseOut', 'opacity'),
      )
    }
    setOpen(to)
  }
  return (
    <View style={styles.written}>
      {rest(node, [...own, well, tools])}
      <Glass style={[styles.writtenRow, open && styles.writtenOpen]}>
        <View
          style={[
            styles.writtenWell,
            open ? { marginBottom: 48 } : {
              marginLeft: attach ? 48 : 8,
              marginRight: ends + 4,
            },
          ]}
        >
          {field
            ? (
              <TextInput
                style={[styles.writtenField, !open && styles.writtenOne]}
                value={words}
                onChangeText={type}
                onFocus={() => grow(true)}
                onBlur={() => grow(false)}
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
        {attach
          ? attach.offers
            ? (
              <View style={styles.writtenAdd}>
                <Offers
                  symbol='plus'
                  says={attach.offers.label || said(attach) || 'Attach a file'}
                  items={attach.offers.items}
                />
              </View>
            )
            : (
              <Pressable
                onPress={add}
                accessibilityLabel={said(attach) || 'Attach a file'}
                style={styles.writtenAdd}
              >
                <Icon of={paperclip} color={colors.text} size={22} />
              </Pressable>
            )
          : null}
        <View
          style={styles.writtenEnds}
          onLayout={(e) => setEnds(e.nativeEvent.layout.width)}
        >
          {rest(tools, [send, stop])}
          {send
            ? (
              <Pressable
                onPress={go}
                accessibilityRole='button'
                accessibilityLabel={said(send) || 'Send'}
                style={(s) => [styles.writtenSend, dimmed(s)]}
              >
                <Icon of={arrowUp} color={colors.bg} size={20} />
              </Pressable>
            )
            : null}
        </View>
      </Glass>
    </View>
  )
}

// Whether the person has asked iOS to reduce motion, read as a change is made.
let useStill = () => {
  let still = useRef(false)
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(
      (on) => still.current = on,
      () => {},
    )
    let heard = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (on) => still.current = on,
    )
    return () => heard.remove()
  }, [])
  return still
}

// Whether this phone draws Liquid Glass (iOS 26 and later).
let GLASS = (() => {
  try {
    return isLiquidGlassAvailable()
  } catch {
    return false
  }
})()

/** What floats over a page is made of: Liquid Glass where the phone has it,
 * iOS's blurred material before iOS 26, and a plain card where the person has
 * asked iOS to reduce transparency. */
export type Material = 'glass' | 'blur' | 'solid'

export let useMaterial = (): Material => {
  let [reduced, setReduced] = useState(false)
  useEffect(() => {
    AccessibilityInfo.isReduceTransparencyEnabled().then(setReduced, () => {})
    let heard = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduced,
    )
    return () => heard.remove()
  }, [])
  return reduced ? 'solid' : GLASS ? 'glass' : 'blur'
}

/** Whether a part is drawn in Liquid Glass: where the phone has it, and the
 * person has not asked iOS to reduce transparency. */
export let useGlass = () => useMaterial() == 'glass'

/** A surface that floats over the page, in the phone's own material; its
 * shape is its `style`'s. `interactive` glass answers the finger. */
export let Glass = (
  { style, interactive, children }: {
    style?: StyleProp<ViewStyle>
    interactive?: boolean
    children?: ReactNode
  },
) => {
  let { styles } = useStyles()
  let material = useMaterial()
  return material == 'glass'
    ? (
      <GlassView
        glassEffectStyle='regular'
        isInteractive={interactive}
        style={[styles.glass, style]}
      >
        {children}
      </GlassView>
    )
    : material == 'blur'
    ? (
      <BlurView
        tint='systemChromeMaterial'
        intensity={90}
        style={[styles.glass, styles.frost, style]}
      >
        {children}
      </BlurView>
    )
    : <View style={[styles.glass, styles.solid, style]}>{children}</View>
}

/** Where a page's content meets the top or bottom of the screen: it blurs
 * and fades away under what floats there, over `size` points. With reduced
 * transparency it fades into the page's ground alone. */
export let Edge = ({ at, size }: { at: 'top' | 'bottom'; size: number }) => {
  let { colors } = useStyles()
  let material = useMaterial()
  let [from, to] = at == 'top' ? ['0', '1'] : ['1', '0']
  return (
    <MaskedView
      pointerEvents='none'
      style={{ position: 'absolute', left: 0, right: 0, [at]: 0, height: size }}
      maskElement={
        <Svg width='100%' height='100%'>
          <Defs>
            <LinearGradient id={`edge-${at}`} x1='0' y1={from} x2='0' y2={to}>
              <Stop offset='0' stopColor='#000' stopOpacity='1' />
              <Stop offset='0.5' stopColor='#000' stopOpacity='0.8' />
              <Stop offset='1' stopColor='#000' stopOpacity='0' />
            </LinearGradient>
          </Defs>
          <Rect width='100%' height='100%' fill={`url(#edge-${at})`} />
        </Svg>
      }
    >
      {material == 'solid' ? null : (
        <BlurView
          tint='default'
          intensity={16}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View
        style={[StyleSheet.absoluteFill, {
          backgroundColor: colors.bg,
          opacity: material == 'solid' ? 1 : 0.55,
        }]}
      />
    </MaskedView>
  )
}

/** Whether the keyboard is up, or on its way. */
export let useTyping = () => {
  let [up, setUp] = useState(false)
  useEffect(() => {
    let heard = [
      Keyboard.addListener('keyboardWillShow', () => setUp(true)),
      Keyboard.addListener('keyboardWillHide', () => setUp(false)),
    ]
    return () => heard.forEach((h) => h.remove())
  }, [])
  return up
}

/** One thing a menu offers. */
export type Offered = {
  words: string
  danger?: boolean
  /** it is the one chosen now */
  on?: boolean
  press: () => void
}

/** A press that opens iOS's own menu, which grows out of it and goes back
 * into it: its words, or an SF Symbol where it has none, and what it offers.
 * `trail` is a symbol after the words, and `fit` keeps long words within the
 * room its parent has. */
export let Offers = (
  { label, symbol, trail, says, items, ink, fit }: {
    label?: string
    symbol?: 'plus' | 'ellipsis'
    trail?: 'chevron.down' | 'chevron.up.chevron.down'
    /** what VoiceOver reads for a symbol */
    says?: string
    items: Offered[]
    ink?: string
    fit?: boolean
  },
) => {
  let { colors, font } = useStyles()
  let color = ink ?? colors.text
  return (
    <Swift {...fit ? { fitContents: true } : { matchContents: true }}>
      <Grown
        label={
          <HStack
            spacing={6}
            modifiers={[
              padding({ horizontal: 6, vertical: 8 }),
              ...says ? [accessibilityLabel(says)] : [],
            ]}
          >
            {symbol
              ? <Symbol systemName={symbol} size={20} color={color} />
              : null}
            {label
              ? (
                <Said
                  modifiers={[
                    faced({
                      family: font ? 'NunitoBold' : undefined,
                      size: 17,
                      weight: 'bold',
                    }),
                    foregroundStyle(color),
                    lineLimit(1),
                  ]}
                >
                  {label}
                </Said>
              )
              : null}
            {trail
              ? <Symbol systemName={trail} size={12} color={colors.muted} />
              : null}
          </HStack>
        }
      >
        {items.map((item, i) => (
          <Offer
            key={i}
            label={item.words}
            systemImage={item.on ? 'checkmark' : undefined}
            role={item.danger ? 'destructive' : undefined}
            onPress={() => {
              tick()
              item.press()
            }}
          />
        ))}
      </Grown>
    </Swift>
  )
}

// The kit's Tabs as iOS's tab bar: each tab its icon over its word, the one
// that is on in the accent, on one capsule that floats over the page in the
// phone's material (`Glass`).
let Tabbed = ({ node }: { node: Node }) => {
  let { colors, styles } = useStyles()
  let tabs = node.kind == 'box' ? node.children : []
  let row = tabs.map((tab) => {
    let on = !!tab.parts?.includes('Tabs_Tab-on')
    let ink = on ? colors.accent : colors.text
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
          on && styles.tabLit,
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
  return (
    <View style={styles.tabsFloat}>
      <Glass interactive style={styles.tabsGlass}>{row}</Glass>
    </View>
  )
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
  // A press that opens a menu is iOS's own, which grows out of it.
  if (node.offers) {
    let label = said(node)
    return (
      <Offers
        label={label}
        symbol={label ? undefined : 'ellipsis'}
        says={node.offers.label}
        items={node.offers.items}
        ink={colors.accent}
      />
    )
  }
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
      // iOS's menu of its options grows out of the pick, the chosen one
      // marked.
      if (Platform.OS == 'ios' && !node.disabled) {
        return (
          <View style={[box, styles.pick]}>
            <Offers
              fit
              label={label}
              trail='chevron.up.chevron.down'
              ink={words.color as string | undefined}
              items={node.options.map((o) => ({
                words: o.label,
                on: o.value == node.value,
                press: () => node.choose(o.value),
              }))}
            />
          </View>
        )
      }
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
  let room = useContext(Room)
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
        contentContainerStyle={{
          paddingTop: room.top,
          paddingBottom: room.bottom + 48,
        }}
        scrollIndicatorInsets={room}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='interactive'
        automaticallyAdjustKeyboardInsets
        refreshControl={
          <RefreshControl
            refreshing={pulled}
            tintColor={colors.muted}
            progressViewOffset={room.top}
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
    glass: { overflow: 'hidden' },
    frost: {
      borderColor: colors.border,
      borderWidth: StyleSheet.hairlineWidth,
    },
    solid: {
      backgroundColor: colors.card,
      borderColor: colors.border2,
      borderWidth: StyleSheet.hairlineWidth,
    },
    written: { paddingHorizontal: 12, paddingVertical: 6, gap: 6 },
    writtenRow: { padding: 5, borderRadius: 27 },
    writtenOpen: { borderRadius: 24, paddingTop: 8, paddingHorizontal: 10 },
    writtenEnds: {
      position: 'absolute',
      right: 5,
      bottom: 5,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    writtenOne: { maxHeight: 44 },
    writtenAdd: {
      position: 'absolute',
      left: 5,
      bottom: 5,
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    writtenWell: { minHeight: 44, justifyContent: 'center' },
    writtenField: {
      maxHeight: 140,
      color: colors.text,
      fontFamily: font,
      fontSize: 17,
      paddingHorizontal: 6,
      paddingTop: 11,
      paddingBottom: 11,
    },
    writtenSend: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.accent,
    },
    tabsFloat: { paddingHorizontal: 20 },
    tabsGlass: {
      flexDirection: 'row',
      gap: 4,
      padding: 4,
      borderRadius: 32,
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
