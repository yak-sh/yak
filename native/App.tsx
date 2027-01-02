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
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { WebView } from 'react-native-webview'
import { useContext } from 'react'
import { Edge, Glass, Icon, Kit, Offers, Room } from './kit.tsx'
import { Appearance, styled, Text } from './appearance.tsx'
import chat from 'lucide/dist/esm/icons/message-circle.mjs'
import apps from 'lucide/dist/esm/icons/layout-grid.mjs'
import right from 'lucide/dist/esm/icons/chevron-right.mjs'
import back from 'lucide/dist/esm/icons/chevron-left.mjs'
import menu from 'lucide/dist/esm/icons/menu.mjs'
import inbox from 'lucide/dist/esm/icons/inbox.mjs'
import type { Bundle } from '@yaks/graph'
import { countOf } from '@yaks/dashboard/places'
import { SIDE_SPACES, sideApps } from '@yaks/dashboard/side-rows'
import { UPDATE_WAITING, waitingCounts } from '@yaks/dashboard/update-waiting'
import type { Apps as Linked, Spot } from '@yaks/dashboard/updates-view'
import { spaceHost } from '@yaks/platform/host'
import {
  ACCOUNT_VIEWS,
  appMark,
  chatPath,
  fill,
  letter,
  SPACE_VIEWS,
  talkPath,
} from '@yaks/platform/routes'
import { going, placed, updateIn } from './going.ts'
import { Drawer, Side, useRows } from './side.tsx'
import { Operator } from './operator.tsx'
import { TabBar } from './tabs.tsx'
import { Updates } from './updates.tsx'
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

type Tab = 'operator' | 'apps' | 'updates'

let Web = ({ url }: { url: string }) => {
  let { styles, refresh } = useStyles()
  let room = useContext(Room)
  useEffect(() => url.startsWith(`${APEX}/manage/`) ? refresh : undefined, [
    url,
    refresh,
  ])
  // A web page lays itself out to its window, so it is given the room between
  // what floats, not run under it.
  return (
    <WebView
      source={{ uri: url }}
      style={styles.page}
      containerStyle={{ marginTop: room.top, marginBottom: room.bottom }}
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

// An app's own icon, over its letter on its colour until the icon comes, or
// where it has none: the web's mark (@yaks/platform/routes `appMark`).
let Mark = ({ app }: { app: AppRow }) => {
  let { styles } = useStyles()
  let [none, setNone] = useState(false)
  return (
    <View style={[styles.mark, { backgroundColor: fill(app.eid) }]}>
      <Text style={styles.markText}>{letter(app.title || app.slug)}</Text>
      {none ? null : (
        <Image
          source={{ uri: appMark(app.url.replace(/\/$/, ''), app) }}
          style={StyleSheet.absoluteFill}
          onError={() => setNone(true)}
        />
      )}
    </View>
  )
}

// The space's apps, as the rows of one list.
let Apps = (
  { apps, open }: { apps: AppRow[]; open: (app: AppRow) => void },
) => {
  let { colors, styles } = useStyles()
  let room = useContext(Room)
  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={{
        paddingTop: room.top + 8,
        paddingBottom: room.bottom + 8,
        paddingHorizontal: 16,
      }}
      scrollIndicatorInsets={room}
      data={apps}
      keyExtractor={(a) => a.slug}
      ItemSeparatorComponent={() => <View style={styles.rowLine} />}
      renderItem={({ item, index }) => (
        <Pressable
          onPress={() => open(item)}
          style={({ pressed }) => [
            styles.row,
            index == 0 && styles.rowFirst,
            index == apps.length - 1 && styles.rowLast,
            pressed && { backgroundColor: colors.surface },
          ]}
        >
          <Mark app={item} />
          <Text style={[styles.rowTitle, { flex: 1 }]} numberOfLines={1}>
            {item.title || item.slug}
          </Text>
          <Icon of={right} color={colors.muted} size={16} />
        </Pressable>
      )}
    />
  )
}

let tabs = (space: Space, count?: number) =>
  [
    ['operator', space.operator ?? 'Operator', chat],
    ['apps', 'Apps', apps],
    ['updates', 'Updates', inbox, count],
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
  // What waits on the person in the spaces this variant shows.
  let count = waiting &&
    countOf(
      new Map(
        [...waitingCounts(waiting)].filter(([slug]) =>
          all.some((s) => s.slug == slug)
        ),
      ),
    )
  let [tab, setTab] = useState<Tab>('operator')
  let [open, setOpen] = useState<Open>(null)
  let [side, setSide] = useState(false)
  let picker = useRef(() => {})
  // The update a notification is about, which Updates goes to.
  let [about, setAbout] = useState({ eid: '', n: 0 })
  // Updates stays drawn once shown, under what is opened from it, so the person
  // comes back to where they were in it.
  let [listed, setListed] = useState(false)
  useEffect(() => {
    if (tab == 'updates') setListed(true)
  }, [tab])
  // A notification pressed opens its space's Operator, or Updates at the one it
  // is about, which belong to no one space.
  usePush(space, (url) => {
    setSide(false)
    setOpen(null)
    let eid = updateIn(url)
    if (eid != null) {
      setAbout(({ n }) => ({ eid, n: n + 1 }))
      return setTab('updates')
    }
    let at = spaceAt(url, all)
    if (at) setSlug(at.slug)
    setTab('operator')
  })
  useEffect(() => {
    look(tab == 'operator' && !open ? space.slug : null)
  }, [space.slug, tab, open])
  useEffect(() => {
    went(
      open
        ? 'app' in open ? open.app.url : open.url
        : tab == 'updates'
        ? `${APEX}${talkPath('updates')}`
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
    setTab('updates' in to ? 'updates' : 'operator')
    setOpen(null)
  }
  // A link pressed in an update puts the person in the update's space, over
  // the list they pressed it in.
  let lead = (href: string, { slug }: Spot, linked: Linked) => {
    let to = new URL(href, APEX)
    let { host } = new URL(APEX)
    if (to.host != host && !to.host.endsWith(`.${host}`)) {
      return void Linking.openURL(to.href).catch(report)
    }
    setSlug(slug)
    let app = linked.find((a) =>
      to.href == `https://${spaceHost({}, slug)}/${a.slug}/`
    )
    if (app) return setOpen({ app: { ...app, url: to.href } })
    go(to.href)
  }
  let place = useMemo(() => {
    let at = chatPath(space.slug)
    return open
      ? 'app' in open ? { at, app: open.app.slug } : placed(open.url)
      : tab == 'apps'
      ? { at, setting: 'apps' as const }
      : tab == 'updates'
      ? { at, current: ['all' as const] }
      : { at }
  }, [space.slug, tab, open])
  let across = tab == 'updates' && !open
  let title = open && 'app' in open
    ? open.app.title || open.app.slug
    : across
    ? 'All updates'
    : space.title || space.slug
  let body = open
    ? 'app' in open ? <Opened app={open.app} /> : <Web url={open.url} />
    : tab == 'operator'
    ? (
      <Operator
        key={space.slug}
        person={person}
        space={space}
        name={space.operator ?? 'Operator'}
      />
    )
    : tab == 'apps'
    ? <Apps apps={shelf} open={(app) => setOpen({ app })} />
    : null
  let many = all.length > 1 && !open && !across
  // Where the buttons and the tab bar float, and the room a page leaves its
  // ends to clear them. The bar sits low, beside the home indicator.
  let inset = useSafeAreaInsets()
  let low = Math.max(inset.bottom - 14, 8)
  let room = useMemo(
    () => ({ top: inset.top + 4 + 44 + 8, bottom: low + 56 + 8 }),
    [inset.top, low],
  )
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
      {
        /* The page runs the whole height of the screen. Its buttons and its
          tabs float over it, and its ends clear them (`Room`). */
      }
      <Room.Provider value={room}>
        <View style={styles.page}>
          {listed || across
            ? (
              // Kept laid out while hidden, which keeps its scroll.
              <View
                style={[StyleSheet.absoluteFill, !across && styles.behind]}
                pointerEvents={across ? 'auto' : 'none'}
                accessibilityElementsHidden={!across}
              >
                <Updates
                  person={person}
                  spaces={all}
                  shown={across}
                  about={about}
                  open={lead}
                  history={() =>
                    setOpen({
                      url: `${APEX}${
                        talkPath('updates')
                      }?dismissed&in=${space.slug}`,
                    })}
                />
              </View>
            )
            : null}
          {body}
        </View>
        <Edge at='top' size={room.top + 12} />
        <Edge at='bottom' size={room.bottom + 12} />
        <View
          style={[styles.bar, { top: inset.top + 4 }]}
          pointerEvents='box-none'
        >
          <View style={styles.ends}>
            <Glass interactive style={styles.round}>
              <Pressable
                accessibilityRole='button'
                accessibilityLabel='Menu'
                onPress={() => setSide(true)}
                style={styles.press}
              >
                <Icon of={menu} color={colors.text} size={22} />
              </Pressable>
            </Glass>
            {open
              ? (
                <Glass interactive style={styles.round}>
                  <Pressable
                    accessibilityRole='button'
                    accessibilityLabel='Back'
                    onPress={() => setOpen(null)}
                    style={styles.press}
                  >
                    <Icon of={back} color={colors.text} size={24} />
                  </Pressable>
                </Glass>
              )
              : null}
          </View>
          <Glass interactive={many} style={styles.brand}>
            {space.logo && !open && !across
              ? (
                <Image
                  source={{ uri: new URL(space.logo, APEX).href }}
                  style={styles.logo}
                />
              )
              : null}
            {many
              ? (
                // iOS's own menu of the person's spaces, which grows out of
                // the name.
                <Offers
                  fit
                  label={title}
                  trail='chevron.down'
                  ink={colors.heading}
                  items={all.map((s) => ({
                    words: s.title || s.slug,
                    on: s.slug == space.slug,
                    press: () => setSlug(s.slug),
                  }))}
                />
              )
              : <Text style={styles.barTitle} numberOfLines={1}>{title}</Text>}
          </Glass>
          <View style={styles.ends} />
        </View>
        <View style={[styles.tabs, { bottom: low }]} pointerEvents='box-none'>
          <TabBar
            tabs={tabs(space, count)}
            on={tab}
            pick={(t) => {
              setTab(t)
              setOpen(null)
            }}
          />
        </View>
      </Room.Provider>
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
      position: 'absolute',
      left: 12,
      right: 12,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    tabs: { position: 'absolute', left: 0, right: 0 },
    brand: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      paddingHorizontal: 12,
      borderRadius: 22,
    },
    ends: { width: 96, flexDirection: 'row', alignItems: 'center', gap: 8 },
    round: { width: 44, height: 44, borderRadius: 22 },
    press: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
    },
    behind: { opacity: 0 },
    logo: { width: 26, height: 26, borderRadius: 7 },
    barTitle: {
      flexShrink: 1,
      color: colors.heading,
      fontSize: 17,
      fontWeight: '700',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minHeight: 56,
      paddingHorizontal: 14,
      backgroundColor: colors.card,
    },
    rowFirst: { borderTopLeftRadius: 16, borderTopRightRadius: 16 },
    rowLast: { borderBottomLeftRadius: 16, borderBottomRightRadius: 16 },
    rowLine: {
      height: StyleSheet.hairlineWidth,
      marginLeft: 62,
      backgroundColor: colors.border,
    },
    mark: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
      overflow: 'hidden',
    },
    markText: { fontWeight: '700', fontSize: 18, color: '#fff' },
    rowTitle: { color: colors.heading, fontSize: 17, fontWeight: '600' },
  })
)
