// How the app paints in a terminal: the kit's parts and the dashboard's.
import { composition, sheet } from '@yaks/ui'
import { kits } from '@yaks/dashboard/ui'

export let painted: ReturnType<typeof sheet> = sheet({
  ...composition,
  kits: { ...composition.kits, ...kits },
})
