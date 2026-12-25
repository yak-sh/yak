// The shell keeps one person's selected skin, both appearances together,
// so relaunch and changes to the system appearance work offline.
import type { Colors, Native } from '@yaks/ui'
import { ACCOUNT, accountOf } from '@yaks/dashboard/account-rows'
import { REACH } from '@yaks/platform/names'
import { nativeSkin } from '@yaks/identity/skins'

export type Skin = Record<
  'light' | 'dark',
  { colors: Colors; classes: Native }
>

let KEY = 'yaks:skin'
let parse = (text: string): Skin => {
  let value = JSON.parse(text)
  if (
    !value?.light?.colors?.bg || !value.dark?.colors?.bg ||
    !value.light.classes || !value.dark.classes
  ) throw Error('Invalid skin')
  return value
}

export let keptSkin = (storage: Pick<Storage, 'getItem'>): Skin | null => {
  let saved = storage.getItem(KEY)
  return saved ? parse(saved) : null
}

// Check on launch, sign-in, a return from settings or the app coming back
// online. If one check overtakes another, only the latest may change the look.
export let skinReader = (
  apex: string,
  storage: Pick<Storage, 'setItem'>,
  wear: (skin: Skin) => void,
  read: (url: string) => Promise<Response> = fetch,
) => {
  let current = '', latest = 0
  return async () => {
    let request = ++latest
    let account = await read(`${apex}${REACH}/query?q=${ACCOUNT}`)
    if (!account.ok && account.status != 401) {
      throw Error(`Account answered ${account.status}`)
    }
    let person = account.ok ? accountOf(await account.json()) : undefined
    let asset = nativeSkin(person?.skin)
    if (request != latest || asset == current) return
    let sheet = await read(`${apex}/${asset}`)
    if (!sheet.ok) throw Error(`${asset} answered ${sheet.status}`)
    let text = await sheet.text()
    if (request != latest) return
    wear(parse(text))
    current = asset
    storage.setItem(KEY, text)
  }
}
