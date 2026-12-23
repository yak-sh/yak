import { equal, test } from '@yaks/testing'
import { assertThrows } from '@std/assert'
import { canonical, definition } from './mod.ts'

// Definitions as ./render.ts writes them, each read back to the same text.
let written = [
  `create table "t" ("id" integer primary key autoincrement, "v")`,
  `create table "t" ("entity" integer primary key references "entity"("id") on delete cascade, "kind" text not null default 'a' check ("kind" in ('a', 'it''s')), unique ("kind"), foreign key ("kind") references "k"("id"))`,
  `create table "t" ("a" text, "b" real default -1, primary key ("a", "b")) without rowid`,
  `create unique index "i" on "t" ("a", "b" desc) where ("a" = 'x' and (not ("b" = 1) and ("b" is null or not ("b" glob '*z'))))`,
  `create view "v" as select "t"."id" as "id", iif(("t"."id" % 1024) = 0, '', substr("t"."v", (("t"."id" % 1024) * 10) - 2, 9)) as "part" from "t" as "t" left join "u" as "u" on "u"."id" = "t"."id"`,
  `create view "v" as select "a" from "t" union all select "b" from "u" order by "a" limit 3`,
  `create virtual table "f" using fts5("title", content='v', content_rowid='entity')`,
  `create trigger "g" after update of "a", "b" on "t" when "old"."a" is not "new"."a" begin insert into "n" ("k", "v") values ("new"."a", 1) on conflict ("k") do update set "v" = "v" + -1; delete from "n" where "k" = "old"."a"; end`,
  `create trigger "g" after insert on "t" begin insert or ignore into "n" ("k") select "e"."value" from "u" as "u" cross join "json_each"("new"."a") as "e" where "u"."id" = "new"."id"; end`,
  `create trigger "g" before delete on "t" begin select raise(abort, 'kept'); end`,
]

test('a rendered definition reads back as itself', () => {
  for (let sql of written) equal(canonical(sql), sql)
})

test('a definition means the same however it is spaced, cased and quoted', () => {
  equal(
    canonical(`CREATE TABLE [t] ( -- the rows
      id INTEGER PRIMARY KEY, /* a kind */
      \`kind\` text CHECK(kind IN ('A','b')) , "at" text)`),
    `create table "t" ("id" INTEGER primary key, "kind" text check ("kind" in ('A', 'b')), "at" text)`,
  )
  equal(
    canonical(
      'CREATE TRIGGER g AFTER INSERT ON t FOR EACH ROW BEGIN DELETE FROM n WHERE k == new.id; END',
    ),
    'create trigger "g" after insert on "t" begin delete from "n" where "k" = "new"."id"; end',
  )
})

test('operators keep the precedence they were written with', () => {
  let where = (e: string) =>
    canonical(`create index i on t(a) where ${e}`).split(' where ')[1]
  equal(
    where('a + b * 2 > 1 or not c = 3 and d'),
    where(
      '((a + (b * 2)) > 1) or ((not (c = 3)) and d)',
    ),
  )
  equal(where('a - b - c = 1'), '("a" - "b" - "c") = 1')
  equal(where('a - (b - c) = 1'), '("a" - ("b" - "c")) = 1')
  equal(where('a between 1 and 2'), where('a >= 1 and a <= 2'))
})

test('a definition the nodes cannot say is refused, never remade as another', () => {
  for (
    let sql of [
      'create table t (a text collate nocase)',
      'create table t (a, b generated always as (a) stored)',
      'create table t (a) strict',
      'create table t (a integer references u(id) on update cascade)',
      'create table t (at text default current_timestamp)',
      'create index i on t(a) garbage',
      'drop table t',
      'create table t (a); drop table u',
    ]
  ) assertThrows(() => definition(sql), Error, 'cannot read')
})
