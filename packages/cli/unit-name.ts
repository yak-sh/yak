/** The template and instance of a unit such as `yak-web@<id>.service`. */
export let instanceOf = (unit: string): [string, string] | undefined => {
  let found = unit.match(/^(.+)@(.+)\.service$/)
  return found ? [found[1], found[2]] : undefined
}
