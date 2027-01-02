// The app, its Operator and every kit view wear the same kit composition.
// Only the host knows the system appearance, fonts and tiled backdrop.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AppState,
  Image,
  StyleSheet,
  Text as Label,
  type TextProps,
  useColorScheme,
  View,
} from 'react-native'
import { useFonts } from 'expo-font'
import { Nunito_400Regular } from '@expo-google-fonts/nunito/400Regular'
import { Nunito_700Bold } from '@expo-google-fonts/nunito/700Bold'
import NetInfo from '@react-native-community/netinfo'
import { drawing, type Mounted } from '@yaks/native/paint'
import { keptSkin, skinReader } from './skin.ts'
import { APEX } from './yaks.ts'
import { report } from './report.ts'

// A first launch with no saved skin can still show the sign-in card and
// errors while the network is away.
let plain = (bg: string, text: string) => ({
  colors: {
    bg,
    text,
    heading: text,
    muted: text,
    dim: text,
    literal: text,
    link: text,
    accent: text,
    negative: text,
    border: text,
    border2: text,
    surface: bg,
    card: bg,
  },
  classes: {
    'Button-go': { backgroundColor: text },
    Field: { color: text, borderColor: text },
  },
})
// The kit parts iOS has a control of its own for, which kit.tsx draws that
// way in every tree (@yaks/native `claims`): the message box and its presses.
let CLAIMS = [
  'Composer',
  'Composer_Attach',
  'Composer_Send',
  'Composer_Stop',
  'Composer_Well',
]
let worn = (...given: Parameters<typeof drawing>) => ({
  ...drawing(...given),
  claims: CLAIMS,
})
let light = plain('white', 'black')
let dark = plain('black', 'white')
let Palette = createContext({
  colors: light.colors,
  drawing: worn(light.colors, light.classes),
  font: undefined as string | undefined,
  refresh: () => {},
})

/** The linen every page lies on. */
export let Paper = () => (
  <Image
    source={require('../packages/ui/pencil/paper.webp')}
    resizeMode='repeat'
    style={[StyleSheet.absoluteFill, { width: '100%', height: '100%' }]}
  />
)

export let Appearance = ({ children }: { children: ReactNode }) => {
  let scheme = useColorScheme()
  let [loaded, error] = useFonts({
    Nunito: Nunito_400Regular,
    NunitoBold: Nunito_700Bold,
  })
  useEffect(() => {
    if (error) report(error)
  }, [error])
  let [skin, wear] = useState(() => {
    try {
      return keptSkin(localStorage)
    } catch (e) {
      report(e)
      return null
    }
  })
  let refresh = useMemo(() => {
    let check = skinReader(APEX, localStorage, wear)
    return () => {
      check().catch(report)
    }
  }, [])
  useEffect(() => {
    let state = AppState.addEventListener('change', (state) => {
      if (state == 'active') refresh()
    })
    // Also called on subscription, including the first launch.
    let off = NetInfo.addEventListener((n) => n.isConnected && refresh())
    return () => {
      state.remove()
      off()
    }
  }, [refresh])
  let value = useMemo(() => {
    let { colors, classes } = scheme == 'dark'
      ? skin?.dark ?? dark
      : skin?.light ?? light
    return {
      colors,
      drawing: worn(colors, classes),
      font: loaded ? 'Nunito' : undefined,
      refresh,
    }
  }, [scheme, skin, loaded, refresh])
  return (
    <Palette.Provider value={value}>
      <View style={{ flex: 1, backgroundColor: value.colors.bg }}>
        <Paper />
        {children}
      </View>
    </Palette.Provider>
  )
}

export let usePaint = () => useContext(Palette)

// A host sheet is built once for the active appearance, shared by every row.
export let styled = <T,>(
  create: (paint: ReturnType<typeof usePaint>) => T,
) => {
  let sheets = new WeakMap<ReturnType<typeof usePaint>, T>()
  return () => {
    let paint = usePaint()
    let styles = sheets.get(paint)
    if (!styles) sheets.set(paint, styles = create(paint))
    return { ...paint, styles }
  }
}

// Native labels and runs use Nunito, unless a part asks for its own face.
export let Text = ({ style, ...props }: TextProps) => {
  let { font } = usePaint()
  let weight = StyleSheet.flatten(style)?.fontWeight
  let bold = weight === 'bold' || Number(weight) >= 600
  let fontFamily = font && (bold ? 'NunitoBold' : font)
  return <Label {...props} style={[{ fontFamily }, style]} />
}

// A skin or system change repaints the mounted tree without losing its state.
export let useDrawing = () => {
  let { drawing } = usePaint()
  let mounted = useRef<Mounted | null>(null)
  useEffect(() => mounted.current?.wear(drawing), [drawing])
  return { drawing, mounted }
}
