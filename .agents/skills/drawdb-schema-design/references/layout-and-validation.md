# Layout and validation

The promise is narrow and checkable: **no relationship segment may pass through
a table card**. This is not a visual approximation. The generator routes the
diagram with the editor's own code and tests every segment against every card
before it writes the file.

## Why the check is exact

From the drawdb-local checkout, the scripts load:

- `src/utils/relationshipRouting.js` → `routeAllRelationships`
- `src/utils/routeChannels.js` → `segmentsOfPoints`, `segmentCrossesRect`
- `src/utils/utils.js` → `getTableHeight`, `getTableWidth`,
  `getRelatedFieldKeysByTable`
- `src/utils/validateSchema.js` → the editor's import schema
- `src/utils/relationshipGeometry.js` → `buildRelationshipGeometry`
- `src/utils/calcPath.js` → `calcCompositePath` (composite forks)
- `src/utils/importSQL/index.js` → the editor's SQL importer, for `from-sql.mjs`

`routeAllRelationships` is the same function the canvas uses for foreign keys
and class connectors. `segmentCrossesRect` ignores a segment that only touches a
card edge (a stub leaving the card) and reports one that enters the card's
interior. The generator counts those reports; zero is the only acceptable
result.

Composite foreign keys need one extra step. `routeAllRelationships` reserves
their fork in the occupancy map but deliberately returns no route for them — the
renderer calls `calcCompositePath()` itself. The validator therefore computes
the same fork with the same geometry and checks each branch and trunk against
every card. Without that step a composite line could cross a card unnoticed.

Because the app recomputes routes on render from the same tables, fields,
`width`, and `comment` values, the verified layout is what the user sees. There
are no stored path/waypoint fields to drift.

## What the generator does

1. Normalizes the spec and assigns ids, field types, and defaults.
2. Builds app table objects with width `300` and height
   `44 + 44 × rows` (via `getTableHeight`).
3. Tries a deterministic set of layouts:
   - **grid**: rows of 2–4 cards, with horizontal gaps of 540 or 680 and row
     gaps of 90 or 150.
   - **waterfall**: one card per row band, in 1–3 columns.
   - four orderings: breadth-first by connectivity, class-hierarchy depth-first,
     degree, and spec order.
   - an exploded pass with 900/260 gaps for dense graphs.
4. Routes each candidate and scores it. Card crossings are a hard failure
   (`1e7` weight); among zero-crossing candidates it prefers compact bounds, a
   landscape-ish aspect ratio, shorter connectors, fewer line-to-line crossings,
   and fewer line overlaps.
5. If no candidate reaches zero, runs a repair pass: moves one card at a time
   (vertical and horizontal offsets), then scales all coordinates by 1.5/1.4.
   Every move is re-routed. If repair still reports a crossing, the script exits
   non-zero and writes nothing.
6. Places notes, rebuilds area frames around their final members, translates
   everything positive, re-routes, and validates the import schema.
7. Writes the JSON only after all checks pass.

`from-sql.mjs` feeds the editor's imported tables/relationships into the same
steps 1–7. It never lays out the parser's throwaway coordinates.

## Why table comments are empty

`getTableHeight` measures a table comment with the DOM (`canvas.measureText`).
The generator runs in Bun, without a DOM. Rather than guessing the height and
risking a card taller than the one that was routed, the generator always writes
`comment: ""`. A table or row comment in the spec is reported as a warning and
ignored. Use a note for prose.

The SQL path does this automatically: `COMMENT ON TABLE/COLUMN` and inline
column comments become one free note titled "SQL comments". The note is outside
the card, so it cannot change the measured height.

## SQL path

`from-sql.mjs` parses the script with the same packages and `importSQL()` the
editor uses. Supported source dialects are MySQL, PostgreSQL, SQLite, MariaDB,
SQL Server (`transactsql`), and Oracle. `--database auto` tries them and scores
each successful interpretation by table count, foreign-key count, and field
count; syntax hints (backticks, `AUTO_INCREMENT`, `SERIAL`, `AUTOINCREMENT`,
`IDENTITY`, `VARCHAR2`) break ties. This matters because one dialect can parse a
script but silently drop inline `REFERENCES` clauses.

`GO` lines and standalone `/` lines are stripped before parsing because they are
client batch separators, not SQL. `GO` inside a statement is not touched (the
pattern is line-anchored).

By default the output diagram uses the dialect that parsed, so column types stay
specific (`SERIAL`, `TIMESTAMPTZ`, `NVARCHAR`). `--output-database generic`
flattens them. Duplicate foreign keys are removed with a warning. Views, indexes,
enums/custom types, and triggers are reported and ignored because the schematic
has no element for them.

The bundled SQL Server parser rejects some `NVARCHAR`, bracketed-name, and
foreign-key forms; that is an upstream parser gap, not a layout failure. Prefer
PostgreSQL/MySQL/SQLite DDL, or simplify the SQL Server statements.

## Why Bun

The editor's modules import each other without file extensions
(`"../data/constants"`). Vite and Bun resolve that; plain Node does not. Run the
scripts with `bun`.

## Finding the checkout

The skill lives in the project at `.agents/skills/drawdb-schema-design`, but it
does not assume a fixed checkout location. The runtime finds the checkout in
this order:

1. `--repo /path/to/drawdb-local`
2. `DRAWDB_REPO=/path/to/drawdb-local`
3. the current working directory
4. each ancestor of the current working directory

It checks for `src/utils/relationshipRouting.js`,
`src/utils/routeChannels.js`, and `src/utils/validateSchema.js`. If none is
found, the script stops with instructions instead of validating against a stale
copy. In normal use, run the scripts from the repository root and the current
directory is chosen automatically.

## Reading the reports

`generate.mjs` and `from-sql.mjs` print:

```text
  lines through cards 0
  line crossings      N
  line overlaps       M
```

- **lines through cards** must be `0`.
- **line crossings** are two connectors crossing each other. The router tries to
  avoid them but does not guarantee it; they are legal for this task.
- **line overlaps** are parallel runs closer than the router's separation. They
  are legal but usually mean many relationships converge on one row.

`validate.mjs` re-runs the same check on any diagram file and exits `1` if a
line crosses a card. Use it after manual edits or to audit an existing workspace
file.

## When no zero-crossing layout exists

The usual cause is a dense class-relationship graph: many cards with several
composition/aggregation links, cycles, or several class links into the same card.
The class router always enters a target from the top; in a crowded hierarchy the
only remaining approach can cut a card.

Fixes, in order:

1. Turn class links that are really foreign keys into ordinary associations.
2. Make each composition/aggregation hierarchy a tree (one whole per part).
3. Split the design into several areas or diagrams.
4. Shorten the hierarchy by removing redundant links.

Do not move cards by hand and call it fixed: the app re-routes, and the validator
will disagree.

## Manual edits

Changing `x`, `y`, `width`, `comment`, the number of rows, or adding a
relationship invalidates the verified layout. Re-run the generator with the
updated spec, or run `validate.mjs` after the edit. The validator cannot repair;
it only reports.
