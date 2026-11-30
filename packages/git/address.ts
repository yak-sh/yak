/** The two addresses smart HTTP knocks on, under a name wearing `.git`. */
export let DOORS: RegExp =
  /^\/([^/.]*)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/

/** The advertisement asked for at the name's own address, where a clone of
 * the browser's URL begins. */
export let BARE: RegExp = /^\/([^/.]+)\/info\/refs$/

/// knocks('/recipes.git/info/refs') -> true
/// knocks('/recipes/info/refs') -> true
/// knocks('/recipes/') -> false
/** Whether a path is one a clone knocks on, which a host answers with
 * {@link door} ahead of whatever else it serves there. */
export let knocks = (path: string): boolean =>
  DOORS.test(path) || BARE.test(path)
