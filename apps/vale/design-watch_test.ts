import { watchDesigns } from './design-watch.ts'

Deno.test('shared answers install and update only the affected design family', () => {
  type Row = { entity: { eid: string }; theme?: string; building?: string }
  let listeners: (() => void)[] = []
  let watch = {
    ready: false,
    value: [] as Row[],
    subscribe: (fn: () => void) => listeners.push(fn),
  }
  let seen: string[] = []
  for (let name of ['theme', 'building'] as const) {
    watchDesigns(
      watch,
      [name],
      (rows) => seen.push(`${name}:${rows.map((r) => r[name]).join()}`),
      (rows) => rows.filter((r) => r[name] != null),
    )
  }
  let send = () => listeners.forEach((fn) => fn())
  let theme = { entity: { eid: 't' }, theme: 'green' }
  let house = { entity: { eid: 'b' }, building: 'inn' }
  watch.value = [theme, house]
  send()
  watch.ready = true
  send()
  watch.value = [house, theme]
  send()
  watch.value = [theme, { ...house, building: 'smith' }]
  send()
  watch.value = [watch.value[1]]
  send()
  let expected = 'theme:green|building:inn|building:smith|theme:'
  if (seen.join('|') !== expected) throw new Error(seen.join('|'))
})
