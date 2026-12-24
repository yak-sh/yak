// The villagers as this page holds them (villagers.ts says what they are):
// the store's row for each one in the level the hero is in, which everyone
// reads; what they said back to this person, off their conversations; where
// they chose to go; the line a hero says beside one, which asks them to
// answer, told what they hold, what deals stand between them and the hero
// (deals.ts), their job on the notice board, how they feel and where the
// land's people went lately; and the news of a quest handed in. What follows
// their daily rhythm is derived by each page, without a store clock.
//
// A visitor who isn't signed in talks to them too, once they start a
// conversation: what they say is a line of their own transcript and never of
// the open chat, which takes a person signed in (chat.ts). Either way what is
// said to a villager, with the reply, is the speaker's alone to read there.
import type { Watch } from '@yaks/client'
import { EARSHOT, type Line } from './chat.ts'
import type { Conversations } from './conversations.ts'
import type { Deals } from './deals.ts'
import { comp, num, str } from './bundle.ts'
import type { Bundle, Me, Net } from './net.ts'
import type { Frame } from './play.ts'
import type { Spot } from './levels.ts'
import type { Vec } from '@yaks/voxel/mesh'
import type { Vale } from './terrain.ts'
import { notices } from './notices.ts'
import { GIVERS } from './quests.ts'
import { welcomed } from './village-tasks.ts'
import { wares } from './stock.ts'
import {
  aboutOf,
  characterOf,
  CHAT,
  decided,
  deeds,
  eidOf,
  farewell,
  goings,
  greeting,
  GUEST_TOOLS,
  hears,
  looks,
  named,
  neighbours,
  type Person,
  persona,
  said,
  talks,
  TOKENS,
  where,
  WINDOW,
  written,
} from './villagers.ts'

// How far back the deeds a villager has heard of go, in ms.
let LATELY = 60 * 60_000

// How many of the level's villagers' outputs are asked for.
let HEARD = 60

export type Village = ReturnType<typeof village>

/** Only E engagement or a nearby name mention chooses a listener. The nearest
 * named villager hears an open mention when several names were said.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { listener } from './village.ts'
 * let nearby = [
 *   { id: 'bob', name: 'Bob the farmer', near: 9 },
 *   { id: 'wren', name: 'Elder Wren', near: 4 },
 *   { id: 'pip', name: 'Pip', near: 30 },
 * ]
 * assertEquals(listener(null, nearby, 'farm'), null)
 * assertEquals(listener(null, nearby, "Bob's farm"), { id: 'bob', heard: 'mentioned' })
 * assertEquals(listener(null, nearby, 'Bob and Wren'), { id: 'wren', heard: 'mentioned' })
 * assertEquals(listener(null, nearby, 'Pip'), null)
 * assertEquals(listener('bob', nearby, 'hello'), { id: 'bob', heard: 'addressed' })
 * ```
 */
export let listener = (
  engaged: string | null,
  nearby: { id: string; name: string; near: number }[],
  words: string,
): { id: string; heard: 'addressed' | 'mentioned' } | null => {
  if (engaged) return { id: engaged, heard: 'addressed' }
  let mentioned =
    nearby.filter((v) => v.near <= EARSHOT && named(v.name, words))
      .sort((a, b) => a.near - b.near)[0]
  return mentioned ? { id: mentioned.id, heard: 'mentioned' } : null
}

/** The villagers of whatever level the hero is in, over the store; `deal`
 * says what one holds free to give, and what deals stand with the hero;
 * `talk` is this person's conversation with each. */
export let village = (net: Net, deal: Deals, talk: Conversations) => {
  let byId = new Map(GIVERS.map((g) => [g.id, g]))
  let watch = (q: string): Watch | null => {
    try {
      return net.client.watch(q)
    } catch (e) {
      console.warn('mossvale villagers:', e)
      return null
    }
  }
  let rows: Watch | null = null

  // What the level's villagers said back to this person, and what they chose,
  // newest first.
  let level = ''
  let mine = new Map<string, string>()
  let heard: Watch | null = null
  let chosen: Watch | null = null
  let NONE: Bundle[] = []
  let follow = (lv: string) => {
    rows?.close()
    chosen?.close()
    level = lv
    rows = watch(`.villager.level=${JSON.stringify(lv)}&*`)
    let here = GIVERS.filter((g) => g.level == lv)
    chosen = here.length
      ? watch(
        `.going.villager=${
          here.map((g) => eidOf(g.id)).join(',')
        }&?created&.order=-created.at&.limit=${HEARD}`,
      )
      : null
  }
  // What they said to this person, off their conversations, asked again when
  // which those are changes.
  let hearing = ''
  let listen = () => {
    let here = talk.ready() ? GIVERS.filter((g) => g.level == level) : []
    let talking = here.map((g) => talk.of(g.id))
    if (talking.join(',') == hearing) return
    hearing = talking.join(',')
    mine = new Map(talking.map((eid, i) => [eid, here[i].id]))
    heard?.close()
    heard = hearing
      ? watch(
        `.entry.session=${hearing}&.output&?content&?answer&?refusal&?created&.order=-created.at&.limit=${HEARD}`,
      )
      : null
  }
  let read: {
    rows: unknown
    choices: unknown
    out: ReturnType<typeof decided>
  } | null = null
  let told = () => {
    let v = heard?.value ?? NONE, choices = chosen?.value ?? NONE
    if (read?.rows !== v || read?.choices !== choices) {
      let out = decided(v, choices, (s) => mine.get(s) ?? null)
      read = { rows: v, choices, out }
    }
    return read.out
  }

  // A write of its own, which the store may refuse without anything else
  // going down with it, and which never stops the frame that made it.
  let write = async (bundles: Bundle[]) => {
    try {
      await net.client.mutate(bundles)
    } catch (e) {
      console.warn('mossvale villagers:', e)
    }
  }

  let me: Me | null = null
  // Who can be heard: a person, or a visitor's browser.
  let heeded = () => !!(me?.person || me?.via) && me.writes
  // Limits met before this page opened are old news: signing in lifts one.
  let opened = net.now()
  let limits = () => told().spent.filter((s) => s.at >= opened)
  let welcome = new Map<string, boolean>()
  let last: Frame | null = null
  let engaged: string | null = null
  let held = (id: string) =>
    !!rows?.value.some((b) => b.entity.eid == eidOf(id))

  // The level's villagers reach the page a while after the hero does. Until
  // they have, one the hero stands beside is taken to be there.
  let coming = () => !!rows && !rows.ready

  let people = (): Map<string, Person> => {
    let byId = new Map(rows?.value.map((b) => [b.entity.eid, b]) ?? [])
    return new Map(
      GIVERS.filter((g) => g.level == level).map((g) => [
        g.id,
        {
          ...aboutOf(g, comp(byId.get(eidOf(g.id)), 'villager')),
          ...characterOf(comp(byId.get(eidOf(g.id)), 'character')),
        },
      ]),
    )
  }

  // The falls in the level the hero is in, as a villager hears of them.
  let falls = (f: Frame) => {
    let here = new Set(f.mobs.map((m) => m.eid))
    return net.falls().flatMap((b) => {
      let s = comp(b, 'slain')
      if (!here.has(str(s.creature))) return []
      return [{
        by: net.who(str(s.by))?.name ?? 'a hero',
        beast: str(s.beast),
        at: num(s.at),
      }]
    })
  }

  return {
    /** Pip's line follows this hero's completion in the sibling task app. */
    greeting: async (
      id: string,
      line: string,
      seen?: boolean,
    ): Promise<{ words: string; done: boolean | null }> => {
      let hero = net.hero
      if (id != 'pip' || !hero) return { words: line, done: null }
      try {
        let done = await welcomed(hero)
        welcome.set(hero, done)
        return { words: greeting(id, line, done, seen), done }
      } catch (e) {
        console.warn('mossvale village tasks:', e)
        return { words: line, done: null }
      }
    },
    /** who is looking */
    me: (who: Me) => {
      me = who
    },
    /** this frame: follow the hero's level, and whose conversations to read */
    tick: (f: Frame) => {
      last = f
      if (engaged && f.talk?.id != engaged) engaged = null
      if (f.level != level) follow(f.level)
      listen()
    },
    /** E starts a conversation; being nearby alone never does. */
    engage: (id: string) => {
      engaged = last?.talk?.id == id ? id : null
    },
    leave: () => {
      engaged = null
    },
    near: (): string | null => {
      let g = engaged && byId.get(engaged)
      return g && heeded() && (held(g.id) || coming()) ? g.name : null
    },
    /** whether the villagers and the talk with them have reached the page,
     * which a line said to one waits for */
    ready: (): boolean => !!rows?.ready && talk.ready(),
    /** Address the engaged villager, or a nearby villager whose actual name
     * was said aloud: what to write for a chat line so that they hear it, or
     * null where no villager does, which means no model call. A line said to
     * one is theirs and the speaker's; a line that only names one stays in
     * the chat, and their copy of it is the speaker's. A visitor's line is
     * heard only in conversation, and never joins the chat. What it answers
     * is called once `ready`. */
    to: (words: string): ((line: Bundle) => Bundle[]) | null => {
      let f = last
      if (!f || !heeded()) return null
      let guest = !me?.person
      let heard = listener(
        engaged && f.talk?.id == engaged ? engaged : null,
        f.givers,
        words,
      )
      let g = heard && byId.get(heard.id)
      if (!g || !held(g.id) && !coming()) return null
      if (guest && heard!.heard != 'addressed') return null
      return (line) => {
        if (!guest && !held(g.id)) return [line]
        let has = wares(g.level), bag = new Map<string, number>()
        for (let h of f.sheet.bag) {
          if (has.has(h.kind)) bag.set(h.kind, (bag.get(h.kind) ?? 0) + h.n)
        }
        let dealt = deal.standing(f.sheet, g.id)
        // A new offer takes the place of the one not agreed to yet, so what
        // that one promised is theirs to promise again.
        let hold = new Map(deal.holds(g.id))
        for (let v of dealt) {
          if (v.state != 'open') continue
          for (let { kind, n } of v.give) {
            hold.set(kind, (hold.get(kind) ?? 0) + n)
          }
        }
        let instructions = persona(g, {
          hero: { eid: net.hero ?? '', name: f.sheet.name, lvl: f.sheet.lvl },
          talk: talk.of,
          people: people(),
          heard: heard!.heard,
          guest,
          holds: hold,
          bag,
          dealt: dealt.map((v) => ({
            give: v.give,
            take: v.take,
            taken: v.state == 'taken',
            steps: v.steps,
          })),
          board: deal.board(g.id),
          // As the board itself shows them to this hero.
          notices: notices(
            f.sheet.quests,
            g.level,
            {},
            [0, 0],
            deal.posted(f.sheet),
          ),
          quests: f.sheet.quests.filter((q) => q.quest.giver == g.id),
          deeds: deeds(falls(f), net.now() - LATELY),
          here: f.others.map((o) => o.name),
          mood: told().moods.get(g.id),
          goings: goings(g, told().plans, net.now() - LATELY),
          welcomeDone: g.id == 'pip' && welcome.get(net.hero ?? '') == true,
        })
        let ask = {
          entry: { session: talk.of(g.id) },
          content: { body: said(f.sheet.name, words) },
          // By name: a page holds no model rows, so the store places it.
          using: { model: CHAT, effort: 'low' },
          sending: {
            instructions,
            window: WINDOW,
            tokens: TOKENS,
            ...guest ? { tools: GUEST_TOOLS } : {},
          },
        }
        // Their neighbours' conversations too, so that `tell` has somewhere to
        // go.
        let open = talks([g.id, ...neighbours(g).map((n) => n.id)], talk.of)
        if (guest) return [...open, { entity: line.entity, ...ask }]
        return heard!.heard == 'addressed' ? [...open, { ...line, ...ask }] : [
          ...open,
          line,
          { entity: { eid: crypto.randomUUID() }, ...ask },
        ]
      }
    },
    /** a villager hears news without answering it: a quest handed in */
    news: (id: string, text: string) => {
      if (!heeded() || !held(id) || !talk.ready()) return
      write(hears(id, talk.of, text))
    },
    /** what the level's villagers said, oldest first, as lines over their
     * heads */
    lines: (): Line[] => [
      ...told().lines,
      ...limits().map(({ eid, id, at }, i, all) => ({
        eid,
        player: id,
        by: '',
        text: me?.person ? farewell(false) : written(
          byId.get(id)!,
          all.slice(0, i).filter((s) => s.id == id).length,
        ),
        at,
      })),
    ],
    /** the newest answer the player's limit held back, by its row */
    spent: (): string | null => limits().at(-1)?.eid ?? null,
    /** how a villager's feeling shows, when they have decided one */
    looks: (id: string): string | null => {
      let mood = told().moods.get(id)
      return mood ? looks(mood) : null
    },
    /** a villager's name and colour, for the chat's log */
    who: (id: string) => {
      let g = byId.get(id)
      return g ? { name: g.name, tint: g.look.tint } : null
    },
    /** where a villager stands at `now`, given where their home is */
    at: (id: string, home: Spot, now: number, v: Vale): Vec => {
      let g = byId.get(id)
      return g ? where(g, v, told().plans.get(id) ?? [], now) : [
        home[0],
        0,
        home[1],
      ]
    },
  }
}
