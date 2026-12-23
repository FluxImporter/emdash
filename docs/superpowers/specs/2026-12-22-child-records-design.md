# Child records: engine and jobs (EmDash Task 41)

The binding contract is `docs/shared/template-format.md` §13. This page says how the EmDash engine meets it; where the
two disagree, §13 wins.

## The child view

A child is written by the same code as a record. For each map, `engine/children.ts` builds a **child view** of the job:
the job object with `template` replaced by the map's write template (the map's `collection`, `locale`, `key`, `slug`
and `fields`, the template's `rules.mode` and `rules.protectEdited`, its `source` without `filter`, which selects
parent records only (§13.1), no owner, no `missing`, no `updateFields`) and
`targetFields` replaced by the child collection's snapshot, which job creation stores in `Job.children[map]`. The
parent link is one more mapping of the write template: a `reference` mapping (`match: "id"`) under the map's `parent`
field, whose single value is the parent entry's ID. It resolves like any reference (one `findEntry` by ID, cached for
the batch), which also gives the parent's translation group. A dry run's planned parent has no ID: it is resolved up
front (`ResolveContext.fixed`) to an item without one, shown by the parent's key.

`decideRecord` then runs unchanged for the child: rules, protection, the diff, media, the journal, the publish. So a
child has its own import link, fingerprints and journal row, and a changed child updates only that child. The link of
a child also carries `parent` (`<collection>:<locale>:<map>:<parent entry ID>`, indexed) and `parentKey`; any other
write of the entry replaces or clears them. Child expressions evaluate with `$parent` bound to the parent record
(`CompiledExpression.evaluate(input, bindings)`).

## Rows and seqs

A child row's `seq` is `parentSeq + (index + 1) / 1024`, `index` counting the parent's children across its maps in
template order (at most 1,000, so the seq stays below the next record's and is exact in binary). Rows sort after their
parent under the existing `["jobId", "seq"]` indexes, `cursor.seq` still counts records, and the missing phase's
`fromSeq` is unchanged. A child row carries `parentSeq`, `childMap` and `parentKey`. The parent row carries
`children: { pass, maps }`: which maps it read (`read`, or `keyless` when a child had no readable key), and in which
pass (0 for the first, the retry number after).

Counters: a child row counts toward `childrenCreated`, `childrenUpdated` or `childrenRemoved` (a dry run's planned
ones too), toward nothing when unchanged, and toward the job's `failed`, `locked` or `conflict` otherwise.

## Batch sizing and resuming

Each child is one unit of the batch's `limit`, and the batch's budget and lookup budget are checked after each child,
so a batch ends between two children. It then saves `Job.childCursor = { seq, next }` and leaves `cursor` on the
parent. The next batch re-reads the parent record from the staged file, skips the parent (its row and counts are
kept, its hooks don't fire again), and goes on from child `next` with the same `$parent` and parent entry. A child
whose media is deferred ends the batch at that child (`job.deferred.seq` is the child's seq), and the next batch starts
with it. A crash before the batch's save is recovered as records are: rows already saved are counted from storage.
`invalid_children` and `too_many_children` are found before the parent is written, so they fail the parent with
nothing written.

## A failed child

A failed, locked or conflicting child fails its own row only. Its parent and siblings are written as without it. Retry
re-reads the parent record for `$parent` and the parent entry, and re-writes only the rows being retried: the failed
children, or a failed parent with all its children. The parent's row and the rows of children that succeeded keep
their status, changes and counts. `child_key_repeated` reads the job's rows with the key (`["jobId", "sourceKey"]`)
and fails a child when another child row of the same map, at another seq, has it. `child_moved` compares the link's
stored parent with the new one.

## Children that leave the feed

`missing.ts` gains two steps, both run only for real imports and dry runs that aren't agent or rollback jobs:

- **Cascade**, inside the missing phase's act stage. The parent is decided first, at its whole seq `S`. Only once its
  row is `removed` (or `planned` in a dry run) do its children through each map whose `missing` isn't `leave` follow,
  each with the milder of the two actions, under the parent's threshold. A child this job read under another parent
  (moved, its write failed or locked, so its link still names the old parent) is in the feed and stays. A parent left alone (a plugin refuses its
  trash, it changed or is locked) keeps its children untouched, with no rows. The children's rows take seqs just below
  the parent's, `S - 1/64 + (i + 1) / 2^26` (`cascadeSeq`), above any record's children (`childSeq` stays below
  1000/1024), so a rollback, which undoes newest first, restores the parent before its children. A batch may stop
  part way through them, at its limit or without `ACT_RESERVE` left in its budget: `missing.cascade` keeps the parent
  (its seq, key, entry and the next index), and the next batch finishes them before it reads another page. Crash
  repair rebuilds that cursor from the rows a lost release left, and moves a pending cascade's next index past them. Since the parent goes first, a parent that changes
  between two batches of its cascade has already been removed, and its remaining children still follow it.
- **The child step** (`Job.childMissing`), after the missing phase, or after the first pass when there is none, and
  after a retry (which starts a new pass: `Job.childPass` + 1). The job stays in phase `missing` while it runs; a step
  that follows a retry (`childMissing.retry`) ends the job as a finished retry does (phase `import`, a dry run's planned
  terms dropped). For each map with `trash` or `unpublish`, a count stage pages the parent rows read in this pass that
  read the map, then each parent's child links (the `parent` index), and counts the candidates and, as the missing
  phase does, the unseen ones whose entry still exists, one read each. A parent's links are paged, and a stopped batch
  keeps its place in them (`childMissing.linkCursor`), so a parent emptied of 1,000 children is counted across
  batches. Past `maxPercent` it changes nothing, warns, records the map in `childMissing.refused`, and a schedule
  pauses; a dry run still plans the rows, as the missing phase's does. Otherwise an act stage decides each unseen child
  as the missing phase decides an entry, with the same leave-alone codes, never more than the count found. A child
  whose entry is gone (`missing_gone`) loses its link's `parent`, so later runs neither count nor decide it. A map no
  parent of the job listed (`Job.childListed`, kept across retries) is skipped with its warning; a parent with a
  keyless child is skipped with its warning. The rows of the step and of the cascade name the map and the parent key
  but no `parentSeq`, which is how "seen" tells them from the rows a parent's processing wrote.
- **Bounded work.** One batch of the child step shares one count of entries read or decided across its stages and
  maps, within the batch's limit (`missingAct` on Workers, 10). It moves to another stage, and decides each child,
  only with `ACT_RESERVE` left in the lookup budget. The count stage reads parents and their links on the lookup
  budget alone (its reads of unseen entries count toward the batch's limit, its pages of parents and links don't),
  taking another parent only with `COUNT_RESERVE` left: a page of links and one entry read. It records how many
  unseen children it found (`childMissing.unseen`). The act stage takes another parent only with `ACT_RESERVE` left
  for each decide the batch can still make, and no more decides than the unseen children not yet decided
  (`childMissing.decided`), so a feed with few departures scans its parents at the full budget instead of ten
  parents a batch. So a batch stays under D1's 900-query target whatever stages it spans and wherever its departures
  sit. Measured (Task 42, `children.test.ts`, Workers caps 10 and 600, a D1 query model): 400 parents with two
  departures take two count batches and two act batches, peaking at 648 queries; before the change, 600 parents took
  60 count batches and 22 act batches.

"Seen" means a first-pass child row of the same map has the key, so a child that moved to another parent isn't
removed. The missing phase's own seen query now ignores child rows, whose keys live in other collections.

## Rollback

Each child has its journal row (`childMap`, `parent`), at its row's seq, so a rollback deletes created children before
their parent. The rollback job keeps the children snapshot, so restored values and references use the child
collection's fields. A child left alone (changed since) whose parent the job created gets the warning
`rollback_parent_removed` on its row. The rollback reaches the child before the parent, so the warning says the parent
is removed unless it changed since.

## Not in this task

- The re-map step for child maps (§6 says Task 41 writes the `REMAP_REQUIRED` shape). Deferred to a follow-up: a
  saved template whose child collection lost a field fails at job creation with the field problem instead.
- The wizard and run screens (Task 42).
- The "First release" row of §5, filled in by the release.

## Shared cases

`docs/shared/fixtures/children-cases.json` is generated from `tests/fixtures/children-cases.ts`, which runs §13.7's
cases on the engine with the unit tests' fakes; the fixtures README describes its shape.
