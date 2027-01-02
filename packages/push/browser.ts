// Push on the device a person is holding: allowing a browser's
// notifications and subscribing it, the installed app's icon count, and
// taking away the notifications on this device whose thing was handled.

/** The browser cannot be subscribed, for a reason its person can act on;
 * its message says what to do. */
export class Unallowed extends Error {
  override name = 'Unallowed'
}

let appleMobile = (): boolean => {
  let { userAgent, maxTouchPoints } = navigator
  return /iPhone|iPad|iPod/.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
}

/** Whether this iPhone or iPad is outside its Home Screen web app. */
export let needsHomeScreen = (): boolean =>
  appleMobile() &&
  !globalThis.matchMedia?.('(display-mode: standalone)').matches &&
  !(navigator as { standalone?: boolean }).standalone

/** The browser's ability to receive push and the subscription it holds. */
export type Device =
  | { state: 'install' | 'unsupported' | 'blocked' }
  | { state: 'ready'; endpoint?: string }

let permission = (): Device['state'] =>
  needsHomeScreen()
    ? 'install'
    : !navigator.serviceWorker || !('PushManager' in globalThis) ||
        !('Notification' in globalThis)
    ? 'unsupported'
    : Notification!.permission == 'denied'
    ? 'blocked'
    : 'ready'

/** The root worker's subscription on this device, without prompting. */
export let device = async (): Promise<Device> => {
  let state = permission()
  if (state != 'ready') return { state }
  if (Notification!.permission != 'granted') return { state }
  let worker = await navigator.serviceWorker.getRegistration('/')
  let sub = await worker?.pushManager?.getSubscription()
  return { state, endpoint: sub?.endpoint }
}

/** What the person can do when this device cannot be subscribed. */
export let pushHelp = (state: Exclude<Device['state'], 'ready'>): string => {
  if (state == 'install') {
    return 'On iPhone or iPad, use Share → Add to Home Screen, then open the app from its icon to turn on notifications.'
  }
  if (state == 'unsupported') {
    return 'This browser cannot show notifications. Choose another way to receive alerts.'
  }
  return appleMobile()
    ? 'Notifications are blocked. Open iPhone or iPad Settings → Notifications, select the Home Screen app, and turn on Allow Notifications.'
    : 'Notifications are blocked. Allow notifications for this site in your browser settings, then try again.'
}

/** The subscription as sent to the host, including declarative support. */
export let subscriptionJSON = (sub: PushSubscription) => ({
  ...sub.toJSON(),
  declarative: 'pushManager' in globalThis,
})

// How long to wait before each new try when the browser's push service
// refuses a subscription.
let WAITS = [10_000, 60_000, 300_000]

/** Runs `attempt` again, after each of `waits`, while the browser's push
 * service refuses it. Chrome answers `AbortError` ("Registration failed -
 * push service error") when its push service cannot register the browser for
 * a while; a bad key would be an `InvalidAccessError` instead. `waiting` is
 * called once, at the first refusal, so the page can say it will try again. */
export let persist = async <T>(
  attempt: () => Promise<T>,
  {
    waits = WAITS,
    sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms)),
    waiting,
  }: {
    waits?: number[]
    sleep?: (ms: number) => Promise<void>
    waiting?: () => void
  } = {},
): Promise<T> => {
  for (let i = 0;; i++) {
    try {
      return await attempt()
    } catch (error) {
      if ((error as Error)?.name != 'AbortError') throw error
      if (i == waits.length) {
        throw new Unallowed(
          "This browser's push service is not answering. Try again later.",
        )
      }
      if (i == 0) waiting?.()
      await sleep(waits[i])
    }
  }
}

/** Allows notifications on this browser and subscribes it: asks its
 * permission, registers the service worker at `worker` (worker.js, served
 * by the host) and subscribes with the site's public VAPID `key`. Call it
 * from a press: a browser asks only then. While the push service refuses,
 * it tries again later (`persist`), calling `waiting` once. */
export let subscribe = async (
  key: string,
  { worker = '/push.js', waiting, replace }: {
    worker?: string
    waiting?: () => void
    replace?: (endpoint: string) => boolean
  } = {},
): Promise<PushSubscription> => {
  let state = permission()
  if (state != 'ready') throw new Unallowed(pushHelp(state))
  if (
    Notification!.permission != 'granted' &&
    await Notification!.requestPermission() != 'granted'
  ) {
    throw new Unallowed(
      Notification!.permission == 'denied'
        ? pushHelp('blocked')
        : 'Allow notifications when prompted to turn them on.',
    )
  }
  let registered = await navigator.serviceWorker.register(worker)
  await navigator.serviceWorker.ready
  let server = Uint8Array.from(
    atob(key.replaceAll('-', '+').replaceAll('_', '/')),
    (c) => c.charCodeAt(0),
  )
  let current = await registered.pushManager!.getSubscription()
  if (current) {
    let old = current.options.applicationServerKey
    let changed = old && (old.byteLength != server.length ||
      new Uint8Array(old).some((byte, i) => byte != server[i]))
    if (!changed && !replace?.(current.endpoint)) return current
    await current.unsubscribe()
  }
  return await persist(() =>
    registered.pushManager!.subscribe({
      userVisibleOnly: true,
      applicationServerKey: server,
    }), { waiting })
}

/** The installed app's icon shows `count` things waiting, or none. */
export let badge = (count: number) => {
  let shown = count > 0
    ? navigator.setAppBadge?.(count)
    : navigator.clearAppBadge?.()
  shown?.catch(() => {})
}

/** Takes away this device's notifications whose thing was read or
 * answered since they came: `handled` is asked which of the tags shown are,
 * and those close. A page calls it as it is seen to clear any stale tagged
 * notifications still on the device. A browser that keeps no notifications
 * (Chrome on an iPhone) has none to tidy. */
export let tidy = async (
  handled: (tags: string[]) => Promise<string[]>,
): Promise<void> => {
  if (!('serviceWorker' in navigator)) return
  let registered = await navigator.serviceWorker.getRegistration('/')
  let shown = (await registered?.getNotifications?.() ?? []).filter((n) =>
    n.tag
  )
  if (!shown.length) return
  let gone = new Set(await handled([...new Set(shown.map((n) => n.tag))]))
  shown.filter((n) => gone.has(n.tag)).forEach((n) => n.close())
}
