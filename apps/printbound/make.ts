// What the app makes as it is released (packages/admin/push.ts `maker`): the
// storefront's product pictures, drawn from the sample cover it shows.
import { shots } from '@yaks/print/shots'
import { SHOTS } from './site/shots.ts'

export default shots(Object.values(SHOTS))
