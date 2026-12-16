/** The attribute naming the menu an item opens. */
export let ITEM = 'data-context-menu'

/** What an item whose menu is not on the page is sent as it wants it, as a
 * bubbling event naming the menu (`detail`): a list of many like items draws
 * each one's menu only then, rather than all of them with the page. The
 * script that draws the list answers it by putting the menu on the page
 * before the event returns. */
export let WANTED = 'yak-menu-wanted'

/** How long a finger rests on an item before its menu opens, ms. */
export let HOLD = 500
/** How far a finger may wander and still be holding, px. */
export let SLOP = 10

/** Whether a key opens the focused item's menu: the menu key, or Shift+F10. */
export let opensMenu = (e: { key: string; shiftKey: boolean }): boolean =>
  e.key == 'ContextMenu' || (e.key == 'F10' && e.shiftKey)

/** Where the arrow keys, Home and End move from item `at` of `n`, wrapping
 * at either end, or undefined for a key that does not move. */
export let moved = (
  key: string,
  at: number,
  n: number,
): number | undefined =>
  !n ? undefined : {
    ArrowDown: (at + 1) % n,
    ArrowUp: (at - 1 + n) % n,
    Home: 0,
    End: n - 1,
  }[key]
