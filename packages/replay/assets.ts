// The files a site serves beside the viewer's script (./view.ts): the
// player's stylesheet, as rrweb-player ships it.

/** rrweb-player's stylesheet. */
export let playerStyle: URL = new URL(
  import.meta.resolve('rrweb-player/dist/style.css'),
)
