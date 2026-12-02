// Install the same overlay stack for the server-rendered page and its islands.
import { foldMenus } from '@yaks/ui/menus-browser'
import { panes } from '@yaks/ui/panes-browser'

foldMenus(document)
panes(document, window)
