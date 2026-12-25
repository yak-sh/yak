// This app's pages ask for the kit's look from @yaks/ui: its sheet goes ahead
// of the app's own (theme.css), so the theme wins over it.
import { wearStock } from '@yaks/ui/stock'

await wearStock()
