// All updates, the tab for what every space's Operator tells or asks the person:
// the web page's own cards over the same live rows (updating.ts), one row of a
// list each. It belongs to no space: a link in a card opens in that card's space
// (`open`), and the shell keeps this drawn beneath, so the person comes back to
// where they were.
import { useContext, useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  AppState,
  FlatList,
  Pressable,
  Share,
  StyleSheet,
  View,
} from 'react-native'
import type { Apps, Spot } from '@yaks/dashboard/updates-view'
import type { Node } from '@yaks/native/paint'
import { managePath } from '@yaks/platform/routes'
import { Draw, Host, Room, useDrawing } from './kit.tsx'
import { styled, Text } from './appearance.tsx'
import { phoneGraph } from './graph.ts'
import { report } from './report.ts'
import { type Row, updating } from './updating.ts'
import { APEX, type Space } from './yaks.ts'

type Open = (href: string, space: Spot, apps: Apps) => void

// What a card's press asks of the page's script on the web: a link to copy is
// handed to iOS's share sheet, which copies it, and a friend's chat is on their
// Friends page.
let pressed = (on: Element, space: Spot, open: Open) => {
  let link = on.closest('[data-link]')?.getAttribute('data-link')
  if (link) {
    return void Share.share({ url: new URL(link, APEX).href }).catch(report)
  }
  if (on.closest('[data-dock-friend]')) open(managePath('friends'), space, [])
}

let Card = ({ row }: { row: Row }) => {
  let { styles } = useStyles()
  let [node, setNode] = useState(row.node)
  useEffect(() => {
    let hear = () => setNode(row.node())
    hear()
    return row.on(hear)
  }, [row])
  // One put away is gone at once, before its space has answered.
  return node
    ? (
      <View style={styles.card}>
        <Draw node={node} />
      </View>
    )
    : null
}

let Nothing = ({ held }: { held: ReturnType<typeof updating> }) => {
  let [node, setNode] = useState<Node | null>(null)
  useEffect(() => held.empty(setNode), [held])
  return node ? <Draw node={node} /> : null
}

export let Updates = (
  { person, spaces, shown, about, open, history }: {
    person: string
    spaces: Space[]
    /** whether it is on screen */
    shown: boolean
    /** the update to go to, by its id or what it is about, `n` counting each
     * asking */
    about: { eid: string; n: number }
    open: Open
    /** opens the search, the snoozed and the archive, on the web */
    history: () => void
  },
) => {
  let { colors, styles } = useStyles()
  let { drawing } = useDrawing()
  let room = useContext(Room)
  let opening = useRef(open)
  opening.current = open
  // The spaces as the cards name them: the same words, the same list.
  let named = JSON.stringify(
    spaces.map(({ eid, slug, title, operator }) => ({
      eid,
      slug,
      title,
      operator: operator ?? 'Operator',
    })),
  )
  let [held, hold] = useState<ReturnType<typeof updating> | null>(null)
  let [now, setNow] = useState<
    ReturnType<ReturnType<typeof updating>['now']>
  >()
  useEffect(() => {
    let lead: Open = (...to) => opening.current(...to)
    let held = updating({
      person,
      spaces: JSON.parse(named) as Spot[],
      apex: new URL(APEX).host,
      graph: phoneGraph(person),
      look: drawing,
      open: lead,
      pressed: (on, space) => pressed(on, space, lead),
      fell: report,
    })
    let off = held.on(() => setNow(held.now()))
    hold(held)
    setNow(held.now())
    return () => {
      off()
      held.close()
    }
  }, [person, named])
  useEffect(() => held?.wear(drawing), [held, drawing])
  let ready = !!now?.ready
  useEffect(() => {
    if (!held || !ready || !shown) return
    held.read()
    let back = AppState.addEventListener('change', (state) => {
      if (state == 'active') held.read()
    })
    return () => back.remove()
  }, [held, ready, shown])

  // The list goes to the update a notification is about once it holds it.
  let list = useRef<FlatList<Row>>(null)
  let gone = useRef(0)
  let rows = now?.rows ?? []
  useEffect(() => {
    if (gone.current == about.n || !about.eid) return
    let index = rows.findIndex((r) => r.is(about.eid))
    if (index < 0) return
    gone.current = about.n
    list.current?.scrollToIndex({ index, animated: false })
  }, [about, rows])

  if (!held || !ready) {
    return (
      <View style={[styles.page, styles.center]}>
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }
  return (
    <Host.Provider value={HERE}>
      <FlatList
        ref={list}
        style={styles.page}
        contentContainerStyle={[styles.content, {
          paddingTop: room.top + 12,
          paddingBottom: room.bottom,
        }]}
        scrollIndicatorInsets={room}
        data={rows}
        keyExtractor={(r) => r.key}
        renderItem={({ item }) => <Card row={item} />}
        initialNumToRender={6}
        windowSize={7}
        keyboardDismissMode='interactive'
        keyboardShouldPersistTaps='handled'
        automaticallyAdjustKeyboardInsets
        // A reader down the list stays at the card they read as others come.
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        // A row not yet measured is gone to by the average, then again.
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          list.current?.scrollToOffset({
            offset: index * averageItemLength,
            animated: false,
          })
          setTimeout(
            () => list.current?.scrollToIndex({ index, animated: false }),
            100,
          )
        }}
        ListEmptyComponent={<Nothing held={held} />}
        ListFooterComponent={
          <View style={styles.foot}>
            {now?.more
              ? (
                <Text style={styles.note}>
                  The newest {rows.length}. Search finds the rest.
                </Text>
              )
              : null}
            <Pressable
              accessibilityRole='link'
              onPress={history}
              style={({ pressed }) => [
                styles.more,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Text style={styles.moreText}>Search and archive</Text>
            </Pressable>
          </View>
        }
      />
    </Host.Provider>
  )
}

let HERE = { base: APEX }

let useStyles = styled(({ colors }) =>
  StyleSheet.create({
    page: { flex: 1 },
    center: { justifyContent: 'center', alignItems: 'center' },
    content: { paddingHorizontal: 12 },
    card: { marginBottom: 12 },
    foot: { alignItems: 'center', paddingBottom: 24 },
    note: { color: colors.muted, fontSize: 14 },
    more: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
    moreText: { color: colors.accent, fontSize: 16 },
  })
)
