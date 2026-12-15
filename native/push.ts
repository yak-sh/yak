// Notifications on the phone: what the person's Operators tell them while the
// shell is away, as yaks.app tells a browser (workers/yak/operator-alerts.ts).
// The phone's Expo push token is said to yaks.app on every launch, again
// whenever iOS hands the app a new one, and again on each return to the
// foreground until it was taken, so a token never goes stale on the server.
// yaks.app keeps it on the person (`push_device`) and pushes through Expo; a
// token Expo says is gone is dropped there and the person told how to turn
// notifications back on. Pressing a notification opens what it is about.
import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'
import Constants from 'expo-constants'
import * as Notifications from 'expo-notifications'
import { report } from './report.ts'
import { APEX, type Space, variant } from './yaks.ts'

// The space whose Operator is on screen, while the shell is in front: a
// reply to it is drawn as it arrives, so its banner would only repeat it.
let looking: string | null = null

/** Say which space's Operator is on screen, or none. */
export let look = (space: string | null) => void (looking = space)

/** The space a notification's page is of: the one whose slug is a segment of
 * its address, as yaks.app's addresses name it (`/<slug>`,
 * `/manage/<slug>/…`). */
export let spaceAt = <S extends Pick<Space, 'slug'>>(url: string, all: S[]) => {
  let parts = new URL(url).pathname.split('/')
  return all.find((s) => parts.includes(s.slug))
}

// What a notification says it opens, from its push's `data`.
let urlOf = (n: Notifications.Notification) => {
  let url = (n.request.content.data as { url?: unknown } | null)?.url
  return typeof url == 'string' ? url : null
}

Notifications.setNotificationHandler({
  handleNotification: (n) => {
    let url = urlOf(n)
    let here = AppState.currentState == 'active' && looking && url &&
      new URL(url).pathname.split('/').includes(looking)
    return Promise.resolve({
      shouldShowBanner: !here,
      shouldShowList: !here,
      shouldPlaySound: !here,
      shouldSetBadge: true,
    })
  },
})

/** Whether the phone allows notifications now, asking once where it never
 * has; `fresh` where the person just allowed them. */
let allowed = async () => {
  let held = await Notifications.getPermissionsAsync()
  if (held.granted) return { granted: true, fresh: false }
  if (!held.canAskAgain) return { granted: false, fresh: false }
  let asked = await Notifications.requestPermissionsAsync()
  return { granted: asked.granted, fresh: asked.granted }
}

let projectId = () =>
  Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId

/** Say this phone's push token to yaks.app for the signed-in person, through
 * `space`'s Operator door (any space of theirs: the token is the person's).
 * Where they just allowed notifications, they also choose them as how their
 * Operators reach them. `device` is the token iOS handed the shell, asked
 * for where none is given. Answers the device token yaks.app took, or null
 * where the phone does not allow notifications. */
export let register = async (
  space: Space,
  device?: Notifications.DevicePushToken,
): Promise<string | null> => {
  let { granted, fresh } = await allowed()
  if (!granted) return null
  device ??= await Notifications.getDevicePushTokenAsync()
  let { data: token } = await Notifications.getExpoPushTokenAsync({
    projectId: projectId(),
    devicePushToken: device,
  })
  let door = `${APEX}/manage/${space.slug}/operator`
  let r = await fetch(`${door}?push=1`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      token,
      app: `${variant.key} ${Constants.expoConfig?.version ?? ''}`.trim(),
    }),
  })
  if (!r.ok) {
    throw new Error(`yaks.app did not keep this phone's push token`, {
      cause: `${r.status}: ${(await r.text()).slice(0, 200)}`,
    })
  }
  if (fresh) {
    let form = new FormData()
    form.append('channel', 'push')
    let chose = await fetch(`${door}?alerts=1`, { method: 'POST', body: form })
    if (!chose.ok) {
      throw new Error('yaks.app did not keep push as how Operators reach you', {
        cause: `${chose.status}: ${(await chose.text()).slice(0, 200)}`,
      })
    }
  }
  return String(device.data)
}

/**
 * Keep the phone's push token said to yaks.app while the shell runs, through
 * the space it opened on: at once,
 * whenever iOS changes it, and on each return to the foreground until it was
 * taken. Each failure is reported (a phone offline is not, report.ts).
 * `open` is called with the address of a notification the person pressed,
 * the one that launched the shell included.
 */
export let usePush = (space: Space, open: (url: string) => void) => {
  let taken = useRef(false)
  let opened = Notifications.useLastNotificationResponse()
  useEffect(() => {
    // The device token yaks.app took, and the saying under way.
    let said: string | null = null
    let saying: Promise<void> | null = null
    let say = (device?: Notifications.DevicePushToken) =>
      saying ??= register(space, device).then(
        (token) => {
          said = token
          taken.current = token != null
        },
        (e) => {
          taken.current = false
          report(e)
        },
      ).finally(() => void (saying = null))
    say()
    // iOS tells this listener every token it hands out, the one each saying
    // asks for included, so only a token unlike the one taken is said again,
    // and said as given, which asks iOS for none. Live, each saying's own
    // token said it again, thousands of directory writes in minutes while the
    // shell was in front (bug 73244693, 2026-12-15 02:10 UTC).
    let changed = Notifications.addPushTokenListener(async (device) => {
      await saying
      if (String(device.data) != said) say(device)
    })
    let back = AppState.addEventListener('change', (state) => {
      if (state == 'active' && !taken.current) say()
    })
    return () => {
      changed.remove()
      back.remove()
    }
  }, [])
  useEffect(() => {
    if (!opened) return
    let url = urlOf(opened.notification)
    Notifications.clearLastNotificationResponse()
    if (url) open(url)
  }, [opened])
}
