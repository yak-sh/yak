// The app, its Operator and every kit view wear the same kit composition.
// Only the host knows the system appearance, fonts and tiled backdrop.
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react'
import {
  ImageBackground,
  StyleSheet,
  Text as Label,
  type TextProps,
  useColorScheme,
} from 'react-native'
import { useFonts } from 'expo-font'
import { Nunito_400Regular } from '@expo-google-fonts/nunito/400Regular'
import { Nunito_700Bold } from '@expo-google-fonts/nunito/700Bold'
import { type Colors, look, type Mounted } from '@yaks/native'
import { clover, cloverLight, cloverSkin, kits } from '@yaks/ui'
import { report } from './report.ts'

let paint = (colors: Colors) => ({
  colors,
  drawing: look(colors, { kits, theme: clover, skin: cloverSkin }),
})
let light = paint(cloverLight), dark = paint(clover.colors)
let Palette = createContext({
  ...light,
  font: undefined as string | undefined,
})

export let Appearance = ({ children }: { children: ReactNode }) => {
  let scheme = useColorScheme()
  let [loaded, error] = useFonts({
    Nunito: Nunito_400Regular,
    NunitoBold: Nunito_700Bold,
  })
  useEffect(() => {
    if (error) report(error)
  }, [error])
  let value = useMemo(() => ({
    ...scheme === 'dark' ? dark : light,
    font: loaded ? 'Nunito' : undefined,
  }), [scheme, loaded])
  return (
    <Palette.Provider value={value}>
      <ImageBackground
        source={require('../packages/ui/pencil/paper.webp')}
        resizeMode='repeat'
        style={{ flex: 1, backgroundColor: value.colors.bg }}
      >
        {children}
      </ImageBackground>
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
