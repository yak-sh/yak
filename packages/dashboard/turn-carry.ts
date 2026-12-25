export let turnKey = (space: string, person: string, request: string) =>
  `operator-turn:${space}:${person}:${request}`

/** Carry Send through a same-origin navigation in this tab. */
export let keepTurn = (
  win: Pick<Window, 'sessionStorage'>,
  space: string,
  person: string,
  request: string,
  at: number,
): void => {
  try {
    win.sessionStorage.setItem(turnKey(space, person, request), String(at))
  } catch { /* Timing is optional when the tab disallows storage. */ }
}
