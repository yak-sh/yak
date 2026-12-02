import { equal, test } from '@yaks/testing'
import {
  chooseLanguage,
  isCopyFile,
  locales,
  localized,
  read,
  type Translate,
  translated,
  translateFiles,
  translationPlan,
} from './mod.ts'

test('translations fall back per key and preserve snippet slots', () => {
  let source = { hero: { title: 'Home', hint: 'Go to %{home}' } }
  let copy = localized(source, { 'hero.title': 'Inicio', 'hero.hint': 'Ir' })
  equal(read(copy, 'hero.title'), 'Inicio')
  equal(read(copy, 'hero.hint'), 'Go to %{home}')
  equal(localized(source, {}), source)
})

test('language precedence is the address, remembered choice, browser, then default', () => {
  let available = ['en', 'es', 'sv', 'pt-BR', 'lg']
  equal(
    chooseLanguage(available, {
      explicit: 'LG',
      remembered: 'sv',
      browser: 'es',
    }),
    'lg',
  )
  equal(
    chooseLanguage(available, {
      explicit: 'bad_tag',
      remembered: 'SV',
      browser: 'es',
    }),
    'sv',
  )
  equal(
    chooseLanguage(available, { browser: 'fr, es-MX;q=0.4, pt;q=0.8, sv;q=0' }),
    'pt-BR',
  )
  equal(chooseLanguage(available, { browser: 'fr, es-MX;q=0.4' }), 'es')
  equal(chooseLanguage(available, { browser: 'fr, es;q=0' }), 'en')
  equal(isCopyFile('copy.locale.json'), true)
  equal(isCopyFile('copy.pt-BR.json'), true)
  equal(isCopyFile('other/copy.sv.json'), false)
})

test('a correction stays until its source changes', () => {
  let origin = { hero: { source: 'Home', human: true } }
  let copy = { hero: 'Mi inicio' }
  let plan = translationPlan({ hero: 'Home', next: 'Next' }, copy, origin)
  equal(plan.pending, { next: 'Next' })
  equal(translated(plan, { hero: 'Inicio', next: 'Siguiente' }), {
    current: { hero: 'Mi inicio', next: 'Siguiente' },
    sources: { ...origin, next: { source: 'Next' } },
  })
  equal(translationPlan({ hero: 'The garden' }, copy, origin).pending, {
    hero: 'The garden',
  })
})

test('one release writes new and stale translations and remembers feedback', async () => {
  let file = 'copy.locale.json' as const
  let source = (title: string, note: string) => JSON.stringify({ title, note })
  let files = {
    'copy.json': source('Hello', 'Edit'),
    [file]: '{"default":"en","languages":{"es":{},"lg":{"label":"Luganda"}}}',
  }
  let calls: Parameters<Translate>[0][] = []
  let machine: Translate = (job) => {
    calls.push(job)
    return Promise.resolve({
      copy: Object.fromEntries(
        Object.entries(job.source).map((
          [key, value],
        ) => [key, `${job.to} ${value}`]),
      ),
      ...job.feedback ? { preference: 'Use the informal form.' } : {},
    })
  }
  let first = { ...files, ...await translateFiles({}, files, machine) }
  equal(locales(first[file])?.languages.lg.label, 'Luganda')
  equal(calls.map(({ to, source }) => [to, Object.keys(source)]), [['es', [
    'title',
    'note',
  ]], ['lg', ['title', 'note']]])
  let fixed = { ...first, 'copy.es.json': source('Hola', 'es Edit') }
  let next = { ...fixed, ...await translateFiles(first, fixed, machine) }
  let attempted = {
    ...next,
    'copy.es.json': source('Machine rewrite', 'es Edit'),
    [file]:
      '{"default":"en","languages":{"es":{"sources":{"title":{"source":"Hello"}}},"lg":{}}}',
  }
  let protectedCopy = await translateFiles(next, attempted, machine)
  equal(JSON.parse(protectedCopy['copy.es.json']).title, 'Hola')
  let edited = { ...next, 'copy.json': source('Hello', 'Write') }
  calls.length = 0
  let released = {
    ...edited,
    ...await translateFiles(next, edited, machine, {
      lang: 'es',
      key: 'title',
      note: 'Use tú',
    }),
  }
  equal(calls.map(({ to, source }) => [to, source]), [
    ['es', { note: 'Write' }],
    ['lg', { note: 'Write' }],
  ])
  equal(JSON.parse(released['copy.es.json']), {
    title: 'Hola',
    note: 'es Write',
  })
  equal(locales(released[file])?.languages.es, {
    sources: {
      title: { source: 'Hello', human: true },
      note: { source: 'Write' },
    },
    preferences: ['Use the informal form.'],
  })
})
