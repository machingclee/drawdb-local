---
name: drawdb-schema-design
description: Translate a plain-language schema, a domain description, or an existing SQL DDL script into a drawDB Local diagram JSON (tables with row names, associations, notes, subject areas, and composition/aggregation/inheritance class relations) whose layout is verified so no relationship line crosses a table card. Use when asked to design, sketch, import, generate, or lay out an ER/domain/UML-style schema for this app, or when the request mentions drawDB, SQL schema import, tables and rows, associations, composition, aggregation, inheritance, or subject areas.
---

# DrawDB schema design

Turn a human description or an existing SQL DDL script into the **diagram JSON**
the app reads. Coordinates are computed by the bundled generator and checked with
drawDB's own router. Never hand-place cards or hand-write coordinates.

## What the result must satisfy

- Every table has a name and rows. The card shows only row names; SQL imports
  may also carry types, primary/unique/null flags, defaults, and checks for
  export/round-tripping.
- An association is a row-to-row reference. The arrow points at the referenced
  row; the referencing table holds the foreign key. Composite foreign keys keep
  all their column pairs.
- A class relation is composition, aggregation, or inheritance. Multiplicities
  are limited to `0..1`, `1`, `0..*`, `1..*`.
- A note is free text. An area is a frame that encloses tables and notes.
- **No association or class-relation line crosses a table card.** The generator
  refuses to write a file unless this is true.

## Workflow

### 1. Extract the facts

List the nouns the user wants as tables, and the row names they explicitly give.
Do not invent business attributes: if a table is named without rows, use `id`
plus the foreign-key rows implied by the associations. Put assumptions in a
note instead of silently adding columns.

Infer associations from ownership and lookup language:

| The user says                             | Emit                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| "orders belong to a customer"             | `orders.customer_id -> customers.id`, `many_to_one`                            |
| "an order has many items"                 | `order_items.order_id -> orders.id`, `many_to_one`                             |
| "one-to-one" / "each X has exactly one Y" | `none`, and mark the referencing column `unique`                               |
| "many-to-many"                            | two `many_to_one` associations through a join table; do not draw a direct line |

Use a class relation only when the user describes a UML whole/part or is-a
relationship, not for every foreign key.

### 2. Write the spec

Create `<name>.spec.json` next to the output (or in a scratch folder). Minimal
shape:

```json
{
  "name": "Shop schema",
  "database": "generic",
  "areas": ["Sales", "Catalog"],
  "tables": [
    {
      "name": "orders",
      "area": "Sales",
      "rows": ["id", "customer_id", "placed_at"]
    },
    { "name": "customers", "area": "Sales", "rows": ["id", "email"] }
  ],
  "associations": [{ "from": "orders.customer_id", "to": "customers.id" }],
  "classRelations": [
    {
      "kind": "composition",
      "whole": "orders",
      "part": "order_items",
      "wholeMultiplicity": "1",
      "partMultiplicity": "0..*"
    }
  ],
  "notes": [
    {
      "area": "Sales",
      "title": "Checkout",
      "content": "One order owns its items."
    }
  ]
}
```

Rows may also be objects when a type or explicit primary flag is needed:
`{ "name": "id", "type": "INT", "primary": true }`. Otherwise the first row is
primary and names containing `id`/`_id` are emitted as `INT`, the rest `TEXT`.
Full field reference: [references/diagram-json.md](references/diagram-json.md).

### 3. Generate

Run with Bun from the repository root (the app's modules use extensionless ESM
imports, so Node cannot load them):

```bash
bun .agents/skills/drawdb-schema-design/scripts/generate.mjs \
  "$PWD/shop.spec.json" \
  --out "$HOME/DrawDB/shop-schema.json"
```

The script finds the drawdb-local checkout from the current directory or an
ancestor. From elsewhere, add `--repo /path/to/drawdb-local` or set
`DRAWDB_REPO`. Use `--force` to replace an existing diagram; it keeps the old
`diagramId` so the editor updates that diagram instead of creating a duplicate.

The success report ends with:

```text
  lines through cards 0
  line crossings      N
  line overlaps       M
```

Only `lines through cards 0` is mandatory. Line-to-line crossings are legal;
the script minimises them but does not fail on them.

### 4. If it refuses

- **Spec problems** (`does not exist`, `must be one of ...`): fix the names and
  rows; nothing was written.
- **Could not find a layout with zero crossings**: the class-relation graph is
  too dense or cyclic (many cards with several composition/aggregation links).
  Remove the class links that are really ordinary foreign keys, split the
  hierarchy into a tree, or split the design into several diagrams/areas. Do
  not hand-edit coordinates to work around it.

### 5. Validate and deliver

```bash
bun .agents/skills/drawdb-schema-design/scripts/validate.mjs \
  "$HOME/DrawDB/shop-schema.json"
```

Report the output path, table/association/class counts, and `lines through
cards 0`. The app loads a workspace folder on launch; put the file in the
workspace's `DrawDB/` folder (or the folder the user names) and relaunch, or use
the app's JSON import. Do not paste the whole diagram JSON unless asked.

## Existing SQL scripts

Do not hand-convert SQL into cards. Use the SQL entry point; it reuses the
editor's own `importSQL()` and the same dialect parsers the editor uses:

```bash
bun .agents/skills/drawdb-schema-design/scripts/from-sql.mjs \
  "$PWD/schema.sql" \
  --out "$HOME/DrawDB/shop-schema.json"
```

- `--database auto` (default) tries the supported dialects and picks the
  interpretation that recovers the most tables and foreign keys. Pass
  `--database postgresql`, `mysql`, `sqlite`, `mariadb`, `transactsql`, or
  `oraclesql` to force one.
- With no `--output-database`, the diagram uses the dialect that parsed, so
  types such as `SERIAL`, `TIMESTAMPTZ`, or `NVARCHAR` stay meaningful. Pass
  `--output-database generic` to flatten to the generic type set.
- `CREATE TABLE`, `ALTER TABLE … ADD CONSTRAINT`, inline `REFERENCES`, primary
  keys, unique/not-null/default/check flags, and composite foreign keys are
  carried over. Duplicate foreign keys are de-duplicated with a warning.
- Table and column comments become one free **note** titled "SQL comments";
  they are not written into card comments because comments change card height.
  Use `--no-comments` to drop them.
- `--spec-out spec.json` writes the intermediate spec. Edit that file and use
  `generate.mjs` if you want to add areas, class relations, or notes before
  layout.
- Views, indexes, enums/custom types, and triggers have no element in this
  schematic; the importer reports them as warnings and ignores them.
- SQL Server support is limited by the bundled parser; some `NVARCHAR` /
  bracketed / foreign-key forms are rejected. Prefer PostgreSQL/MySQL/SQLite
  DDL, or simplify the script and pass `--database transactsql`.

The SQL path goes through the same layout search and the same zero-card-crossing
check as the language path, so the resulting file has the same guarantee.

## Direction and multiplicity rules

These follow what the current renderer actually draws, not the Relationships
side-panel wording.

- **Association**: `from` = table/row holding the foreign key (the "many" side
  by default), `to` = referenced table/row. The arrowhead is at `to`.
- **Composition / aggregation**: `part` = the contained side, `whole` = the
  container. The diamond is drawn at `whole`.
- **Inheritance**: `subclass` = the child, `superclass` = the parent. The hollow
  triangle is drawn at `superclass`.
- **Multiplicities**: `wholeMultiplicity` is the label at the whole end (how
  many wholes per part); `partMultiplicity` is the label at the part end (how
  many parts per whole). For a normal "one order has many items", use
  `wholeMultiplicity: "1"`, `partMultiplicity: "0..*"`.
- **Self-reference**: `part` and `whole` (or `subclass` and `superclass`) may
  be the same table. The editor draws that as a loop on the card. Use it for
  a recursive whole/part or a tree, not as a substitute for a foreign key.

> The current Relationships panel labels the start end "Whole" and the end
> "Part", which is the reverse of the drawing. Trust the picture: the marker is
> always at the end table. The generator therefore emits `start = part/subclass`
> and `end = whole/superclass`.

## Hard rules

- Do not invent rows, constraints, or SQL types just to fill space. Names only.
- Do not put table or row comments in the spec; comments change card height and
  would invalidate the measured layout. Use a note.
- Do not edit `x`, `y`, `width`, or `height` by hand. Regenerate instead.
- Do not claim "no crossings" without the generator/validator output.
- Keep names short enough for a 300px card (roughly 26 characters); the script
  warns about long names but does not wrap them.
- One spec produces one diagram. A large domain should be split into areas or
  several diagrams, not squeezed into one.

## References

- [references/diagram-json.md](references/diagram-json.md) — full spec and output
  JSON shapes, ids, notes, areas, and direction details.
- [references/layout-and-validation.md](references/layout-and-validation.md) —
  how the layout is searched, why the check is exact, and how to read failures.
- [examples/shop-schema.spec.json](examples/shop-schema.spec.json) and
  [examples/shop-schema.json](examples/shop-schema.json) — a complete worked
  language example.
- [examples/shop-schema.sql](examples/shop-schema.sql) and
  [examples/shop-schema-sql.json](examples/shop-schema-sql.json) — a complete
  worked SQL import example.
