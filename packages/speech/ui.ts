// The `@yaks/speech/ui` facet: where a persona's people pick how it speaks
// on a call (`speech{}`, ./vocab.json), and where the host's admin picks the
// model that answers every call, drawn from the kit's parts. What each offers
// is its host's, which knows the providers it has keys for, and so is where
// its fields and its samples are sent.
import { createElement as h, type JSX } from 'react'
import { Card, Check, Form, IconButton, More, Rows } from '@yaks/ui/parts'
// @ts-types="@yaks/ui/lucide"
import Play from 'lucide/dist/esm/icons/play.mjs'
import type { Voice } from './mod.ts'

/** One of a few to pick, in the words a person reads it in. */
export type Choice = { id: string; name: string; about: string }

/** A voice offered, and what it is like, said beside its name. */
export type Offered = Voice & { like?: string }

/** How a call may be answered: the model, and what choosing it means. */
export type Way = { model: string; about: string }

/** Who takes a hard request a call's model hands off, and what choosing it
 * means. */
export type Backend = { id: string; about: string }

/** What a voice card offers, each list holding the one picked now (`setup`),
 * by the ids `speech{voice, pace}` holds. */
export type Offer = {
  setup: { voice: string; pace: string }
  voices: Offered[]
  /** the rest of the voices, folded under "More voices" */
  more?: Offered[]
  /** the voices of other languages, folded after those, by language tag
   * (`''` for the multilingual) */
  others?: { language: string; voices: Offered[] }[]
  paces: Choice[]
}

/** What the calls card offers, each list holding the one picked now
 * (`setup`), by the ids `speech{model, backend, speaker}` holds: `speakers`
 * are the models that say a model's answers aloud, where a voice's provider
 * has several, and none where no provider does. */
export type Calls = {
  setup: { model: string; backend: string; speaker: string }
  ways: Way[]
  backends: Backend[]
  speakers: Way[]
}

// One of a few to pick, as a radio: its name in bold, what it means beside
// it, `also` on its input.
let choice = (
  name: string,
  o: Choice,
  checked: boolean,
  also: Record<string, unknown> = {},
  more = '',
) =>
  h(
    Check,
    null,
    h(Check.Input, { type: 'radio', name, value: o.id, checked, ...also }),
    h(
      'span',
      null,
      h('b', null, o.name),
      more,
      ' ',
      h(Check.Note, null, o.about),
    ),
  )

// A field of few to pick one from, its label over them.
let choices = (
  id: string,
  label: string,
  name: string,
  offers: Choice[],
  picked: string,
) =>
  h(
    Form.Field,
    { role: 'radiogroup', 'aria-labelledby': id },
    h(Form.Label, { id }, label),
    offers.map((o) => choice(name, o, o.id == picked)),
  )

// What a voice is like: its provider's words, then how it sounds in our words.
let described = (v: Offered) =>
  [
    v.about,
    v.sounds && `Sounds ${v.sounds}`,
  ].filter(Boolean).join('. ')

// A voice's row: its choice beside a button that plays its sample.
let voiceRow = (
  v: Offered,
  picked: string,
  sample: (voice: string) => string,
) =>
  h(
    Rows.Item,
    { key: v.id, 'data-key': v.id },
    h(
      Rows.Main,
      null,
      choice(
        'voice',
        { ...v, about: described(v) },
        v.id == picked,
        {},
        v.like ? ` (like ${v.like})` : '',
      ),
    ),
    h(
      Rows.Actions,
      { mod: 'compact' },
      h(IconButton, {
        'data-sample': sample(v.id),
        of: Play,
        label: `Play ${v.name}`,
        'aria-label': `Play ${v.name}`,
      }),
    ),
  )

// A language's name in English, `Spanish (Argentina)`; the multilingual are
// those naming none.
let languageName = (tag: string) =>
  tag
    ? new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag
    : 'Multilingual'

/** Where the people of `name` pick its voice from those offered, each played
 * from `sample(id)`, the rest and those of other languages folded under "More
 * voices", and how fast it speaks folded under another line. It posts `voice`
 * and `voice_speed`. */
export let VoiceCard = (
  { name, offer: { setup, voices, more = [], others = [], paces }, sample }: {
    name: string
    offer: Offer
    sample: (voice: string) => string
  },
): JSX.Element =>
  h(
    Card,
    {
      title: 'Voice',
      subtitle:
        `How ${name} sounds when you call. Play a few voices and pick one.`,
    },
    h(Rows, null, voices.map((v) => voiceRow(v, setup.voice, sample))),
    more.length || others.length
      ? h(
        More,
        null,
        h(More.Summary, null, 'More voices'),
        h(
          More.Body,
          null,
          more.length
            ? h(Rows, null, more.map((v) => voiceRow(v, setup.voice, sample)))
            : null,
          others.map(({ language, voices }) =>
            h(
              'div',
              { key: language },
              h(Form.Label, null, languageName(language)),
              h(
                Rows,
                null,
                voices.map((v) => voiceRow(v, setup.voice, sample)),
              ),
            )
          ),
        ),
      )
      : null,
    h(
      More,
      null,
      h(More.Summary, null, 'Speed'),
      h(
        More.Body,
        null,
        choices('voice-speed', 'Speed', 'voice_speed', paces, setup.pace),
      ),
    ),
  )

/** Where the host's admin picks how every persona's calls are answered: the
 * model that answers, who takes a hard request it hands off, and the model
 * that says the answers aloud where several could, each named by its id over
 * what choosing it means. It posts `voice_model`, `voice_backend` and, where
 * any are offered, `voice_speaker`. */
export let CallsCard = (
  { offer: { setup, ways, backends, speakers } }: { offer: Calls },
): JSX.Element =>
  h(
    Card,
    {
      title: 'Calls',
      subtitle:
        'How every Operator answers a call. Each person picks only the voice and its speed.',
    },
    choices(
      'voice-answers',
      'Answers',
      'voice_model',
      ways.map((w) => ({ id: w.model, name: w.model, about: w.about })),
      setup.model,
    ),
    choices(
      'voice-backend',
      'Hard requests',
      'voice_backend',
      backends.map((b) => ({ ...b, name: b.id })),
      setup.backend,
    ),
    speakers.length
      ? choices(
        'voice-speaker',
        'Spoken by',
        'voice_speaker',
        speakers.map((s) => ({ id: s.model, name: s.model, about: s.about })),
        setup.speaker,
      )
      : null,
  )
