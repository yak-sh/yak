import { equal, test, throws } from '@yaks/testing'
import { type Target, targets, update } from './native-update.ts'

let named = ({ channel, go }: Target) => `${channel}${go ? ' go' : ''}`

// Expo serving `bundles` by target; `down` refuses a publish.
let expo = (bundles: Record<string, string>, down?: string) => ({
  served: (to: Target) => Promise.resolve(bundles[named(to)]),
  publish: (to: Target, bundle: string) => {
    if (named(to) == down) return Promise.reject(Error(`${down} is down`))
    bundles[named(to)] = bundle
    return Promise.resolve()
  },
})

test('a changed bundle goes to each channel that serves another', async () => {
  let bundles: Record<string, string> = { main: 'new', checks: 'old' }
  let sent = await update(expo(bundles), 'new', targets())
  equal(sent.map(named), ['main go', 'checks', 'checks go'])
  equal(await update(expo(bundles), 'new', targets()), [])
})

test('a publish that fails leaves the others published, and throws', async () => {
  let bundles: Record<string, string> = {}
  await throws(() => update(expo(bundles, 'main'), 'new', targets()))
  equal(Object.keys(bundles), ['main go', 'checks', 'checks go'])
})
