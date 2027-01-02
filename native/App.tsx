// The shell, as the app its variant makes it (variants.ts): sign in once, then
// the space's Operator, its apps, and its pages, under the space's brand. The
// Operator (operator.tsx) and a kit-built app (kit.tsx) are drawn natively;
// every other app and the space's pages open as their web pages in a web view
// that holds the same session.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { WebView } from 'react-native-webview'
import { Icon, Kit } from './kit.tsx'
import { Appearance, styled, Text } from './appearance.tsx'
import chat from 'lucide/dist/esm/icons/message-circle.mjs'
import apps from 'lucide/dist/esm/icons/layout-grid.mjs'
import right from 'lucide/dist/esm/icons/chevron-right.mjs'
import down from 'lucide/dist/esm/icons/chevron-down.mjs'
import back from 'lucide/dist/esm/icons/chevron-left.mjs'
import menu from 'lucide/dist/esm/icons/menu.mjs'
import type { Bundle } from '@yaks/graph'
import { countOf } from '@yaks/dashboard/places'
import { SIDE_SPACES, sideApps } from '@yaks/dashboard/side-rows'
import { UPDATE_WAITING, waitingCounts } from '@yaks/dashboard/update-waiting'
import { ACCOUNT_VIEWS, chatPath, SPACE_VIEWS } from '@yaks/platform/routes'
import { going, placed } from './going.ts'
import { Drawer, Side, useRows } from './side.tsx'
import { Operator } from './operator.tsx'
import { nativeOf, type NativeView, viewAt } from '@yaks/native/remote'
import { carried } from './remote.ts'
import { look, spaceAt, usePush } from './push.ts'
import { report, went } from './report.ts'
import { opening, shown } from './variants.ts'
import {
  APEX,
  type App as AppRow,
  appsIn,
  ask,
  follow,
  passIn,
  SignedOut,
  type Space,
  spacesOf,
  spend,
  tool,
  variant,
  whoami,
} from './yaks.ts'

type Tab = 'operator' | 'apps'

let Web = ({ url }: { url: string }) => {
  let { styles, refresh } = useStyles()
  useEffect(() => url.startsWith(`${APEX}/manage/`) ? refresh : undefined, [
    url,
    refresh,
  ])
  return (
    <WebView
      source={{ uri: url }}
      style={styles.page}
      sharedCookiesEnabled
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      mediaCapturePermissionGrantType='grant'
      allowsBackForwardNavigationGestures
    />
  )
}

let Button = (
  { title, onPress, quiet }: {
    title: string
    onPress: () => void
    quiet?: boolean
  },
) => {
  let { styles } = useStyles()
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        quiet ? styles.quiet : styles.go,
        { opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <Text style={quiet ? styles.quietText : styles.goText}>{title}</Text>
    </Pressable>
  )
}

// The sign-in card, as the web's: an address, then the code sent to it.
let SignIn = ({ done }: { done: () => void }) => {
  let { colors, styles } = useStyles()
  let [address, setAddress] = useState('')
  let [code, setCode] = useState('')
  let [sent, setSent] = useState(false)
  let [trouble, setTrouble] = useState('')
  let [busy, setBusy] = useState(false)
  let act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true)
    setTrouble('')
    try {
      await fn()
    } catch (e) {
      setTrouble(
        e instanceof SignedOut
          ? 'That code did not sign you in. Check it and try again.'
          : String((e as Error).message),
      )
    }
    setBusy(false)
  }
  return (
    <View style={styles.card}>
      <Text style={styles.h1}>{variant.name}</Text>
      <Text style={styles.p}>
        {sent
          ? `Type the code sent to ${address}.`
          : 'Sign in with your email address or phone number.'}
      </Text>
      {sent
        ? (
          <TextInput
            style={styles.input}
            value={code}
            onChangeText={setCode}
            placeholder='six digits'
            placeholderTextColor={colors.muted}
            keyboardType='number-pad'
            textContentType='oneTimeCode'
            autoFocus
          />
        )
        : (
          <TextInput
            style={styles.input}
            value={address}
            onChangeText={setAddress}
            placeholder='you@example.com'
            placeholderTextColor={colors.muted}
            autoCapitalize='none'
            autoComplete='email'
            keyboardType='email-address'
            autoFocus
          />
        )}
      {busy ? <ActivityIndicator color={colors.accent} /> : (
        <Button
          title={sent ? 'Sign in' : 'Send me a code'}
          onPress={act(async () => {
            if (!sent) {
              await ask(address.trim())
              setSent(true)
            } else {
              await spend(address.trim(), code.trim())
              done()
            }
          })}
        />
      )}
      {sent
        ? (
          <Button
            quiet
            title='Use another address'
            onPress={() => setSent(false)}
          />
        )
        : null}
      {trouble ? <Text style={styles.trouble}>{trouble}</Text> : null}
    </View>
  )
}

let Apps = (
  { apps, open }: { apps: AppRow[]; open: (app: AppRow) => void },
) => {
  let { colors, styles } = useStyles()
  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={{ padding: 16, gap: 8 }}
      data={apps}
      keyExtractor={(a) => a.slug}
      renderItem={({ item }) => (
        <Pressable
          onPress={() => open(item)}
          style={({ pressed }) => [styles.row, { opacity: pressed ? 0.6 : 1 }]}
        >
          <View style={styles.mark}>
            <Text style={styles.markText}>{item.title.slice(0, 1)}</Text>
          </View>
          <Text style={[styles.rowTitle, { flex: 1 }]}>{item.title}</Text>
          <Icon of={right} color={colors.muted} size={16} />
        </Pressable>
      )}
    />
  )
}

let tabs = (space: Space) =>
  [
    ['operator', space.operator ?? 'Operator', chat],
    ['apps', 'Apps', apps],
  ] as const

// An app, drawn natively when its page names a native view the shell can
// load, and as its web page otherwise, or when the view opens one of its
// pages there.
let Opened = ({ app }: { app: AppRow }) => {
  let { colors, styles } = useStyles()
  let [view, setView] = useState<NativeView | null | 'web'>(null)
  let [page, setPage] = useState<string | null>(null)
  useEffect(() => {
    setView(null)
    setPage(null)
    let load = async () => {
      let url = await nativeOf(app.url)
      return url ? await viewAt(url, carried) : 'web' as const
    }
    // A view is a component, which a state setter given it would call as an
    // updater: it is set as what an updater answers.
    // One that would not load opens on the web, and is reported, on the app's
    // page (`went`).
    load().then((v) => setView(() => v), (e) => {
      report(e)
      setView('web')
    })
  }, [app.url])
  if (view == null) {
    return (
      <View style={[styles.page, styles.center]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  if (page) return <Web url={page} />
  return view == 'web'
    ? <Web url={app.url} />
    : <Kit app={app} view={view} web={setPage} />
}

// What a tab has open over it: an app, or one of the space's pages.
type Open = { app: AppRow } | { url: string } | null

// Where the slug of the space opened last is kept.
let OPENED = 'yaks:opened'

// The pages yaks.app serves the phone: a variant of one space makes no other.
let env = variant.space
  ? {
    pages: [...SPACE_VIEWS, ...ACCOUNT_VIEWS].filter((v) => v != 'space'),
  }
  : {}

let Shell = (
  { person, all, rows }: { person: string; all: Space[]; rows: Bundle[] },
) => {
  // The space opened last, looked up again in each listing read
  // (variants.ts `opening`).
  let { colors, styles } = useStyles()
  let [slug, setSlug] = useState(() => localStorage.getItem(OPENED))
  let space = opening(all, slug)!
  useEffect(() => localStorage.setItem(OPENED, space.slug), [space.slug])
  let appRows = useRows(person, sideApps(space.eid))
  let shelf = useMemo(
    () =>
      shown(variant, [{
        slug: space.slug,
        apps: appRows ? appsIn(appRows, space) : [],
      }]).flatMap((s) => s.apps),
    [appRows, space.eid],
  )
  // The rows of the spaces this variant shows.
  let mine = useMemo(
    () =>
      rows.filter((r) =>
        all.some((s) => s.eid == (r.sideSpace as { space?: string })?.space)
      ),
    [rows, all],
  )
  let waiting = useRows(person, UPDATE_WAITING)
  let count = waiting && countOf(waitingCounts(waiting))
  let [tab, setTab] = useState<Tab>('operator')
  let [open, setOpen] = useState<Open>(null)
  let [side, setSide] = useState(false)
  let picker = useRef(() => {})
  // A notification pressed opens its space's Operator, or the page it is
  // about (their Updates) over it.
  usePush(space, (url) => {
    let at = spaceAt(url, all)
    if (at) setSlug(at.slug)
    setSide(false)
    setTab('operator')
    setOpen(new URL(url).pathname.endsWith('/updates') ? { url } : null)
  })
  useEffect(() => {
    look(tab == 'operator' && !open ? space.slug : null)
  }, [space.slug, tab, open])
  useEffect(() => {
    went(
      open
        ? 'app' in open ? open.app.url : open.url
        : `${APEX}/manage/${space.slug}/${tab}`,
    )
  }, [space.slug, tab, open])
  // A link pressed in the sidebar: a space picked is the one shown at once.
  let go = (href: string) => {
    let to = going(href)
    setSide(false)
    if (to.space && all.some((s) => s.slug == to.space)) setSlug(to.space)
    let app = 'app' in to && shelf.find((a) => a.slug == to.app)
    if (app) return setOpen({ app })
    if ('url' in to) return setOpen({ url: to.url })
    setTab('operator')
    setOpen(null)
  }
  let place = useMemo(() => {
    let at = chatPath(space.slug)
    return open
      ? 'app' in open ? { at, app: open.app.slug } : placed(open.url)
      : tab == 'apps'
      ? { at, setting: 'apps' as const }
      : { at }
  }, [space.slug, tab, open])
  let title = open && 'app' in open
    ? open.app.title || open.app.slug
    : space.title || space.slug
  let body = open
    ? 'app' in open ? <Opened app={open.app} /> : <Web url={open.url} />
    : tab == 'operator'
    ? (
      <Operator
        key={space.slug}
        space={space}
        name={space.operator ?? 'Operator'}
      />
    )
    : <Apps apps={shelf} open={(app) => setOpen({ app })} />
  let many = all.length > 1 && !open
  return (
    <Drawer
      open={side}
      set={setSide}
      swipes={!open}
      side={
        <Side
          person={person}
          spaces={mine}
          apps={appRows}
          waiting={waiting}
          here={space}
          place={place}
          env={env}
          go={go}
          picker={picker}
        />
      }
    >
      <SafeAreaView style={styles.page} edges={['top', 'bottom']}>
        <View style={styles.bar}>
          <View style={styles.ends}>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={count ? `Menu, ${count} updates` : 'Menu'}
              onPress={() => setSide(true)}
              style={styles.press}
            >
              <Icon of={menu} color={colors.text} size={24} />
              {count
                ? (
                  <Text style={[styles.badge, styles.count]}>
                    {count > 99 ? '99+' : count}
                  </Text>
                )
                : null}
            </Pressable>
            {open
              ? (
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel='Back'
                  onPress={() => setOpen(null)}
                  style={styles.press}
                >
                  <Icon of={back} color={colors.accent} size={26} />
                </Pressable>
              )
              : null}
          </View>
          <Pressable
            accessibilityRole={many ? 'button' : undefined}
            accessibilityHint={many ? 'Chooses another space' : undefined}
            onPress={many ? () => picker.current() : undefined}
            style={styles.brand}
          >
            {space.logo && !open
              ? (
                <Image
                  source={{ uri: new URL(space.logo, APEX).href }}
                  style={styles.logo}
                />
              )
              : null}
            <Text style={styles.barTitle} numberOfLines={1}>{title}</Text>
            {many ? <Icon of={down} color={colors.muted} size={16} /> : null}
          </Pressable>
          <View style={styles.ends} />
        </View>
        <View style={styles.page}>{body}</View>
        <View style={styles.tabs}>
          {tabs(space).map(([t, label, icon]) => (
            <Pressable
              key={t}
              accessibilityRole='tab'
              accessibilityState={{ selected: t == tab }}
              style={[styles.tab, t == tab && styles.tabOn]}
              onPress={() => {
                setTab(t)
                setOpen(null)
              }}
            >
              <Icon of={icon} color={t == tab ? colors.accent : colors.muted} />
              <Text
                numberOfLines={1}
                style={[styles.tabText, t == tab && styles.tabTextOn]}
              >
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </SafeAreaView>
    </Drawer>
  )
}

// Who signed in last, kept on the phone, so the shell opens at once on the
// rows it last had (side.tsx `useRows`) and asks again behind.
let PERSON = 'yaks:person'

export default function App() {
  return (
    <Appearance>
      <Session />
    </Appearance>
  )
}

let Session = () => {
  let { colors, styles, refresh } = useStyles()
  let [person, setPerson] = useState(() => localStorage.getItem(PERSON))
  let [out, setOut] = useState(false)
  let rows = useRows(person, SIDE_SPACES)
  let all = useMemo(
    () =>
      rows && shown(variant, spacesOf(rows).map((s) => ({ ...s, apps: [] }))),
    [rows],
  )
  // Someone with no space gains their own as their spaces are listed.
  useEffect(() => {
    if (rows && !rows.length) {
      tool('app_list').catch((e) => e instanceof TypeError || report(e))
    }
  }, [rows])
  let load = () =>
    whoami().then((who) => {
      localStorage.setItem(PERSON, who)
      setPerson(who)
      setOut(false)
    }, (e) => {
      // Signed out, the card; with no network, what was kept stands.
      if (e instanceof SignedOut) {
        localStorage.removeItem(PERSON)
        setPerson(null)
      } else if (!(e instanceof TypeError)) report(e)
      setOut(!localStorage.getItem(PERSON))
    })
  let signedIn = () => {
    refresh()
    return load()
  }
  // A sign-in link opened in the shell, as it opens or while it runs, signs it
  // in as the link's own page would.
  useEffect(() => {
    let opened = (url: string | null) => {
      let pass = url && passIn(url)
      if (pass) follow(pass).then(signedIn, report)
    }
    load()
    Linking.getInitialURL().then(opened, report)
    let heard = Linking.addEventListener('url', ({ url }) => opened(url))
    return () => heard.remove()
  }, [])
  return (
    <SafeAreaProvider>
      <StatusBar style='auto' />
      {!out && !(person && all)
        ? (
          <View style={[styles.page, styles.center]}>
            <ActivityIndicator color={colors.accent} />
          </View>
        )
        : out || !person || !all || !rows
        ? (
          <SafeAreaView style={styles.page}>
            {/* The card rises above the keyboard, its button in reach. */}
            <KeyboardAvoidingView
              style={[styles.page, styles.center]}
              behavior='padding'
            >
              <SignIn done={signedIn} />
            </KeyboardAvoidingView>
          </SafeAreaView>
        )
        : all.length
        ? <Shell person={person} all={all} rows={rows} />
        : (
          <SafeAreaView style={[styles.page, styles.center]}>
            <Text style={[styles.p, styles.card]}>
              {variant.name} opens a space you are not in yet.
            </Text>
          </SafeAreaView>
        )}
    </SafeAreaProvider>
  )
}

let useStyles = styled(({ colors, drawing: { classes }, font }) =>
  StyleSheet.create({
    page: { flex: 1 },
    center: { justifyContent: 'center', alignItems: 'center' },
    card: { width: '86%', gap: 14 },
    h1: { fontSize: 32, fontWeight: '700', color: colors.heading },
    p: { fontSize: 16, color: colors.muted },
    input: {
      ...classes.Field,
      fontFamily: font,
      fontSize: 18,
      borderWidth: 1,
      padding: 12,
    },
    go: {
      ...classes.Button,
      ...classes['Button-go'],
      padding: 12,
      alignItems: 'center',
    },
    goText: { color: colors.bg, fontSize: 17, fontWeight: '600' },
    quiet: { padding: 8 },
    quietText: { color: colors.accent, fontSize: 16 },
    trouble: { color: colors.negative, fontSize: 15 },
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 8,
      height: 50,
      borderBottomColor: colors.border,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    brand: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    ends: { width: 88, flexDirection: 'row', alignItems: 'center' },
    press: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    badge: classes.Badge ?? {},
    count: { position: 'absolute', top: 2, right: 0 },
    logo: { width: 24, height: 24, borderRadius: 6 },
    barTitle: {
      flexShrink: 1,
      color: colors.heading,
      fontSize: 19,
      fontWeight: '700',
    },
    row: {
      ...classes.Card,
      flexDirection: 'row',
      alignItems: 'center',
      padding: 14,
    },
    mark: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surface,
      borderRadius: 10,
    },
    markText: { fontWeight: '700', fontSize: 19, color: colors.accent },
    rowTitle: { color: colors.heading, fontSize: 17, fontWeight: '700' },
    tabs: {
      flexDirection: 'row',
      gap: 10,
      paddingTop: 7,
      paddingHorizontal: 5,
      borderTopColor: colors.border,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    tab: {
      ...classes.Tabs_Tab,
      flex: 1,
      alignItems: 'center',
      paddingVertical: 6,
      gap: 2,
    },
    tabOn: {
      ...classes['Tabs_Tab-on'],
      shadowColor: colors.text,
      shadowOpacity: .1,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
    },
    tabText: { color: colors.muted, fontSize: 13, fontWeight: '600' },
    tabTextOn: { color: colors.accent },
  })
)
