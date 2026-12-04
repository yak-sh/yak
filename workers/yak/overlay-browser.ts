// Install the same overlay stack for the server-rendered page and its islands,
// and give the page's own script what puts up a layer no kit part draws.
import { foldMenus } from '@yaks/ui/menus-browser'
import { panes } from '@yaks/ui/panes-browser'
import { contextMenus } from '@yaks/ux/context-menu-browser'
export { layer } from '@yaks/ux/keys'

foldMenus(document)
contextMenus(document)
panes(document, window)
