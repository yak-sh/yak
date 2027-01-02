// A list a press opens over the page (@yaks/native's `sheet`, such as the
// sidebar's space selector), as iOS's own sheet: it slides up, is dragged
// away, and a long list is searched by typing. The caller draws its rows. An
// item's menu is iOS's action sheet, and a dialog a sheet of what it holds.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  ActionSheetIOS,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native'
import check from 'lucide/dist/esm/icons/check.mjs'
import type {
  Dialog as Held,
  Menu as Offered,
  Node,
  Sheet as Listed,
} from '@yaks/native/paint'
import { Icon } from './kit.tsx'
import { styled, Text } from './appearance.tsx'

// How many a list holds before it is worth searching.
let MANY = 8

// Words as they are searched: no case, no accents.
let plain = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

// How many sheets are up.
let up = 0

/** Whether a sheet is over the page. React hands a touch in one to what holds
 * it in the tree too, so a gesture of the page's asks before taking it. */
export let covered = () => up > 0

/** An item's menu, asked as it opens; picking nothing closes it. */
export let Menu = ({ node }: { node: Offered }) => {
  useEffect(() => {
    let { items, label, close } = node
    let danger = items.findIndex((i) => i.danger)
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: label || undefined,
        options: [...items.map((i) => i.words), 'Cancel'],
        cancelButtonIndex: items.length,
        destructiveButtonIndex: danger < 0 ? undefined : danger,
      },
      (i) => items[i] ? items[i].press() : close(),
    )
  }, [])
  return null
}

/** A dialog: what it holds, on a sheet that is dragged away. */
export let Dialog = (
  { node, draw }: { node: Held; draw: (node: Node) => ReactNode },
) => {
  let { styles } = useStyles()
  useEffect(() => {
    up++
    return () => void up--
  }, [])
  return (
    <Modal
      visible
      animationType='slide'
      presentationStyle='pageSheet'
      allowSwipeDismissal
      onRequestClose={node.close}
    >
      <ScrollView
        style={styles.sheet}
        contentContainerStyle={node.style}
        keyboardShouldPersistTaps='handled'
        automaticallyAdjustKeyboardInsets
      >
        {node.children.map(draw)}
      </ScrollView>
    </Modal>
  )
}

export let Sheet = (
  { node, draw }: { node: Listed; draw: (node: Node) => ReactNode },
) => {
  let { colors, styles, font } = useStyles()
  let [sought, seek] = useState('')
  useEffect(() => {
    if (!node.open) return
    up++
    return () => void up--
  }, [node.open])
  // What it listed stays drawn while it slides away.
  let last = useRef(node.choices)
  if (node.open) last.current = node.choices
  let all = last.current
  let parts = plain(sought).split(/\s+/).filter(Boolean)
  let found = all.filter((c) => {
    let words = plain(c.words)
    return parts.every((p) => words.includes(p))
  })
  return (
    <Modal
      visible={node.open}
      animationType='slide'
      presentationStyle='pageSheet'
      allowSwipeDismissal
      onRequestClose={node.close}
      onDismiss={() => seek('')}
    >
      <View style={styles.sheet}>
        <Text style={styles.ask}>{node.label}</Text>
        {all.length > MANY
          ? (
            <TextInput
              style={[styles.search, { fontFamily: font }]}
              value={sought}
              onChangeText={seek}
              placeholder='Search'
              placeholderTextColor={colors.muted}
              autoCorrect={false}
              autoCapitalize='none'
              clearButtonMode='while-editing'
              returnKeyType='search'
            />
          )
          : null}
        <FlatList
          data={found}
          keyExtractor={(c) => String(c.key)}
          keyboardShouldPersistTaps='handled'
          keyboardDismissMode='on-drag'
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={styles.list}
          ItemSeparatorComponent={() => <View style={styles.line} />}
          renderItem={({ item }) => (
            <View style={styles.row}>
              <View style={styles.choice}>{draw(item.node)}</View>
              {item.chosen
                ? <Icon of={check} color={colors.accent} size={20} />
                : null}
            </View>
          )}
          ListEmptyComponent={
            <Text style={styles.none}>Nothing matches “{sought}”.</Text>
          }
        />
      </View>
    </Modal>
  )
}

let useStyles = styled(({ colors, drawing: { classes } }) =>
  StyleSheet.create({
    sheet: { flex: 1, backgroundColor: colors.bg, paddingTop: 20 },
    ask: {
      paddingHorizontal: 20,
      paddingBottom: 12,
      color: colors.heading,
      fontSize: 19,
      fontWeight: '700',
    },
    search: {
      ...classes.Field,
      marginHorizontal: 16,
      marginBottom: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderWidth: 1,
      fontSize: 17,
    },
    list: { paddingHorizontal: 20, paddingBottom: 40 },
    line: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    choice: { flex: 1 },
    none: { paddingVertical: 20, color: colors.muted, fontSize: 16 },
  })
)
