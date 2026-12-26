---
name: search-and-embeddings
description: >
  Use for full-text search, .near, embeddings, vectors, similarity, neighbours,
  recall, ranking, search/embed vocabulary flags, embedder configuration and
  re-embedding, or missing/slow results. Covers @yaks/fts and @yaks/embedding.
  Query syntax is query-grammar.
---

# Search

Search is how people find what they already said: the task they filed last
week, the memory that answers today's question, the duplicate about to be
filed. The graph finds things two ways, by words and by meaning, and both read
one list of what is searchable. The persona's invariant (M-17876, "Search is a
text predicate") is the contract; this is how it works and what we've learned.

The posture here is an experimenter's. Every choice in this corner, which
model, how wide, where the floor sits, has a number behind it, measured on our
own data on the machine that serves it. Intuition about embeddings is cheap and
often wrong; a benchmark run is nearly as cheap, and it tells you. What we're
proud of is a change that came with its table. What makes us wince is a model
swapped because it sounded faster, or a threshold carried from one model to
another.

## Two kinds of search

- **Words:** a bare word in any query is a text match over @yaks/fts's FTS5
  indexes, one index per component (packages/fts/README.md). Words match by
  prefix, unstemmed; `bm25` ranks (lower is better), below one tier: a hit
  whose stored text is exactly the words (a title that is the name searched)
  comes first. In a query, words filter: a row holds every one. A ranked search
  (`find()`, the `search` tool) answers the rows holding every word first, then
  fills its page with the rows holding most of the distinctive ones. `.order=search` orders by it, and so does a window (`.limit`,
  `.after`) of any query with words that states no other order. Hits carry a computed `rank` and snippets marked
  `\x01…\x02`, never HTML.
- **Substrings:** `~=` matches a substring, which no word index finds alone. A
  property marked `contains: true` (`content.body`) keeps an FTS5 trigram index
  (@yaks/fts "Substring indexes"); a needle it finds in at most 4,000 rows reads
  only those. Past that, a word index on the property finds the texts holding
  the needle's whole words in order, and reads only those where they are few
  (an `entry`-scoped one only for a read requiring `.entry`). A commoner needle
  reads in order and stops at its page, reading only the rows the index found.
- **Meaning:** `.near=<entity>` ranks entities by cosine similarity of stored
  vectors to that entity's vector, among whatever the rest of the query admits;
  `.order=similar` orders by it (packages/embedding/README.md, "How `.near`
  compiles"). A target with no vector yet selects nothing.

How either is written in a query is `query-grammar`'s; how the archetype index
answers the rest of the query is `graph-reads-and-writes`'.

## A whole found by its parts

`entry.session` says `part: true`, so a session is found by what was said in
it. `search` / `search` answers one hit per session, its best matching
entries under it (`hit.parts`, each labelled input, output or result; a tool
result ranks at half). In a query, naming the whole reads its parts:
`.session telnyx voice .limit=5`, `.near=T-1 .session .order=similar`. The
matched entries are the second call: `(telnyx|voice) .entry.session=S-12` (`|`,
since the words may sit in different entries), or `.near=T-1
.entry.session=S-12`.
A query that does not name `.session` finds only each row's own text.

## What is searchable

Whether a component is searchable is a vocabulary decision (`vocabulary`), and
these are the words for it:

- `search: true` on a string property indexes it for words and embeds it for
  meaning. A component's `search` list names text it is found by on another
  component: `entry` is found by `content.body`, so tool results wearing
  `content` are not. What a bare word finds, `.near` finds too.
- `embed: false` on a component keeps its entities out of the vectors while
  they stay findable by words: tool results (`result`, packages/tools) and
  drafts. Text nobody looks up by meaning costs vectors, index time and lookup
  time for nothing.
- `found: false` on a component keeps its entities out of every search, by
  words and by meaning, while a read naming the component still answers them.
  @yaks/kernel's `quarantined` is one, so a quarantined entity of any kind is
  out of the `search` tool, a bare word in a query, `.near` and memory recall
  at once: @yaks/fts tests each match's owner against it, and @yaks/embedding
  makes no vector of it.
- Vectors are derived data: per store, never synced, never backed up, rebuilt
  from the text. So yak.sh and a yaks.app store may use different models.

## The tools

- **@yaks/fts**: `fields(vocab)` picks the text, `heal()` rebuilds an index
  that disagrees with its rows, `adopt()` brings an existing database into the
  generated layout (packages/fts/README.md, "Maintaining existing indexes").
- **@yaks/embedding's embedders** ("The embedder is yours"): `remote()` for
  Ollama or any OpenAI-compatible endpoint, `workersAi()` for a Worker's `AI`
  binding, an in-process Model2Vec model (@yaks/model2vec), and `hashEmbedder()`
  for a test that needs vectors without a model.
- **`vector_check`** says whether yak.sh's index is built and current,
  and names the cases where every search reads every vector.
- **The benchmark**: duplicate-task MRR and comment-to-task MRR, with the
  tables, in T-45558's and T-59058's comments. It's what a candidate model is
  run through.

## On yak.sh

- **Provider and model are rows**, the way chat models are (M-36709):
  `provider{name, base, api}` with a `serves{name}` edge to a `model{name}` row
  (@yaks/model). ~/.yak/yak.json's `@yaks/embedding` entry names the provider
  and the model, so switching either is a write, not a release. Today:
  provider `ollama.yak.sh`, model `granite-embedding-30m-english`, 384 wide,
  on the GPU's Ollama container.
- **The sweep:** triggers queue every written entity in `embedding_owed`, and
  the plugin's service drains it in batches (packages/embedding/README.md,
  "The sweep"). Writes never wait on embedding.
- **The index:** a vector's row in `embedding` is its int8 codes, and
  sqlite-vector scans them in place (packages/embedding/native.ts). A selective
  screen reads only the rows it admits. Float rows another writer left, or
  mixed models, are read row by row until the sweep turns floats into codes
  (packages/embedding/coded.ts).
- **The search tool's halves:** words (@yaks/fts) and meaning each read the
  store alone, so `yak serve` runs them on its two read lanes at once and
  says the hit lines in a worker (packages/cli/searching.ts).
- **Neighbours on write:** a tool call that creates a task, memory or comment
  answers its three nearest of the same kind ("A write answers what it is
  near"). The doc view's similar-task twins cut at `FLOOR` in
  packages/browse/twin.ts. @yaks/memory answers the same call with the
  person's earlier words and answered decisions near what it made
  (packages/memory/README.md, "Earlier words beside a write").

## In yaks.app stores

- A Durable Object can't load sqlite-vector, so workers/yak/embedding.ts embeds
  through Workers AI (Qwen3-Embedding, full 1024 wide), keeps float32 in the
  store's SQLite, and holds the vectors as int8 in the object's memory
  (packages/embedding/held.ts). A search scans the int8 copy and ranks the best
  `RESCORE` (100) by their float rows: the scan alone finds ~99.4% of the exact
  top 8, the re-scored answer all of them. Copies share `HELD` (48 MB) per
  isolate; past it a store reads every row.
- A write that queues a text owes an `embed_texts` run
  (packages/embedding/effects.ts), unless one is still to start. yak-steps claims
  an app store's and yak-upkeep the directory's; the kernel asks Workers AI for a
  batch over the store's door (workers/yak/embedding-work.ts), and the store keeps
  the vectors. Workers AI out past the embedder's retries is an outage the runs
  ride out, logged, with the texts still owed; only texts waiting past
  `OVERDUE` (15 minutes) report, once (packages/embedding/outage.ts). The
  store itself is `yaks-app`'s.
- The Operator's own store (operator-store.ts `Vectors`, lent by
  operator-vectors.ts) still drains its queue itself, after each commit and from
  its alarm, with @yaks/embedding `sleeper` (sleeper.ts). Both kinds of store
  compose @yaks/embedding's graph facet, as yak.sh does, and lend it an embedder
  by name; the facet hooks the commit and offers `host.meaning`. Both set `reply: false`, since neighbours are read with no
  reader's scope. The Operator's recall before each turn passes it to
  @yaks/session `recall`, as yak.sh does, with the floors workers/yak/embedding.json gives Qwen3 (memories .60, words .50,
  where @yaks/memory's own `FLOOR` .75 and `QUOTED` .65 are granite's).

## Words ranked by meaning

A host ranks words by meaning through `host.meaning` (@yaks/host): words and
a filter line in, the entities nearest them among what the line admits out. On
every stack @yaks/embedding's graph facet offers it, over the embedder the host
lends (Workers AI in a yaks.app store) or its config names. Memory recall is its consumer
(@yaks/memory `memory_recall`): `said` ranks a space's memories by meaning,
and the store then reads the ones it names, so the ranking never decides what
a caller may read. The `search` tool merges it with full-text hits.

## What we've learned

- **Lookup cost matters more than embedding cost.** The owner, verbatim
  (T-59058): "i care more about indexed embedding lookup than i do how long the
  embedding itself takes." A vector is made once and searched every time. So
  the number to measure is the indexed `.near` at the live vector count, on the
  server. On the box a request to Ollama costs 40–80 ms whatever the model, so
  a small model buys little embed time; width is what moves lookup time.
- **Provider and model are two choices.** The owner, verbatim (T-59058): "two
  different things: using ollama (or any provider; build it generically), and
  then which model the provider uses." Which server answers is data; which
  model it runs is measured. A problem with one is fixed in that one.
- **Quality is a number.** A switch to a faster model once dropped
  duplicate-finding MRR from .843 to .711, and the owner asked for the remote
  model back (T-59058). Any candidate goes through the same benchmark.
- **Keep the width; quantize instead of cutting.** Cutting a vector's
  dimensions loses quality nothing recovers; int8 loses less, and re-scoring
  the top candidates from float wins it back (T-61474, with sources).
- **A similarity floor belongs to its model's space.** A threshold measured on
  one model means something else on another, so a new model means measuring
  the floor again (twin.ts says how it was measured).
- **A long text is near everything.** In granite-embedding-30m-english a
  prompt's unrelated neighbours stop at about .64, but a whole task or comment
  sits at .70 to .80 from dozens of the person's words: over 73 writes the
  third-nearest was at .74 in the median. A floor is measured for the length of
  text it is keyed on, and a rank among long texts says little (T-161252).
- **Changing the model or width is a migration** (`data-migration`). Every
  vector is made again. On yak.sh, while two models share the table no index
  is built and every search reads every vector; in a store, `.near` answers
  only from what is done until the sweep finishes. Back up ~/.yak/yak.json
  first and prove it on a `bin/copy-db` copy.
- **A page of a search reads a page.** A store bills each row a cursor hands
  back, not FTS5's own reads, so `order by rank limit N` inside the index
  costs about N where materializing every hit's bm25 costs every hit. Ranking
  all matches for a 2-row window took a broad fixture search from 18,027 rows
  to 51,075; ranking each index's best N and reading only those took it to
  2,073 (T-131858). Check ranking decisions through the in-process search
  interface; observe billing from the live platform after deployment.
- **Read chosen rows by key, never by matching again.** Any FTS5 match merges
  every posting of every word, whichever rows it is kept to. Snippets and word
  counts for about a hundred ranked rows took 6 s of a 700-character search;
  their text is read by key in milliseconds and matched in memory
  (packages/fts/texts.ts, snippet.ts). To compare old and new code on the live
  graph, run both in one read transaction, since rows arrive between runs
  (T-156073).
- **bm25 over a question's words is the floor.** FTS5 counts the 6,411
  transcript rows holding all of "what is it that we would have done if all
  of them were out there" in 56 ms and ranks them in about 0.5 s, walking
  every instance of every word in rows of 20k tokens (median). No word is in
  half the rows, so every one moves the order: ranking by the distinctive
  words alone kept 4 of the top 21 (T-134349). Cut elsewhere, not the rank.
- **Rank first, then ask which rows are live.** Testing every match against
  yak.sh's 4M tombstones and its quarantine took longer than ranking them. An
  unscreened CPU sort ranks two rows for each place and tests only those,
  reading every match when too few are live: `session` went from 1,227 to 516
  ms of CPU with the same hits (T-33757). Ranking only the newest matches is no
  substitute: 30,000 of them kept 14 of that word's top 60.
- **A `.near` read is three reads.** The anchor's vector, the ranking among
  the screen, and the statement over the few owners it named; any of them can
  be the slow one. Time each statement on a `bin/copy-db` copy before choosing.
  The last read the eight by key only because `.near` is one of the
  extension's `few` clauses (@yaks/sql `Extension.few`); without it,
  `(!entry|.created.by.person)` beside it selected millions of owners to find
  the eight among them, 7 s warm. A ranked first page of words is a `few`
  clause too: the write's related list by words took 17 s on the box before
  it was (T-3861).
- **A disjunction's screen is read whole.** SQLite cannot seek a union of
  candidates by owner, so asking whether any of its owners carries an index's
  component read it through, 3.7 s per index beside 1.9M entries. That ask
  stops at `PROVE` owners (@yaks/fts), and a wider screen opens the index.
- **Open:** 1-bit codes for yak.sh's scan (T-59519), `.near` on D1 (T-59333),
  embedding calls spending from an account's budget (T-59279).

When this skill is wrong or missing something, fix it in the same change.
