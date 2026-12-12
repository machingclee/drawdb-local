# Spec and diagram JSON

The skill uses two files:

1. **Spec** — the small, human-facing model. You write this.
2. **Diagram** — the app's portable JSON. The generator writes this.

The spec deliberately has no coordinates, sizes, colors, or ids. The generator
assigns them and then verifies the result with the editor's router.

## 1. Spec

```json
{
  "name": "Shop schema",
  "database": "generic",
  "areas": ["Sales", "Catalog"],
  "tables": [
    { "name": "orders", "area": "Sales", "rows": ["id", "customer_id"] }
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

### Top level

| Field            | Required | Meaning                                                                   |
| ---------------- | -------- | ------------------------------------------------------------------------- |
| `name`           | no       | Diagram title; also drives the default filename. Default `Schema design`. |
| `database`       | no       | `generic` (default) or a drawDB database token such as `postgresql`.      |
| `areas`          | no       | Array of names or `{ "name": "Sales" }` objects.                          |
| `tables`         | **yes**  | At least one table.                                                       |
| `associations`   | no       | Row-to-row foreign-key references.                                        |
| `classRelations` | no       | Composition, aggregation, inheritance.                                    |
| `notes`          | no       | Sticky notes, optionally inside an area.                                  |

### Tables and rows

```json
{
  "name": "orders",
  "area": "Sales",
  "rows": ["id", "customer_id", "placed_at"]
}
```

A row may be a string or:

```json
{
  "name": "id",
  "type": "INT",
  "primary": true,
  "unique": false,
  "notNull": true,
  "increment": true,
  "default": "",
  "check": ""
}
```

- `name` is required and must be unique among tables.
- `area` is optional and must name a declared area.
- `rows` is required; names must be unique within the table.
- `type` is optional. Names that are `id` or end in `_id` become `INT`; other
  rows become `TEXT`. The card UI shows only names; these values are for SQL
  round-tripping.
- `primary` is optional; the first row is primary by default.
- `unique`, `notNull`, `increment` are optional booleans (default `false`).
- `default` may be a string, number, or boolean; `check` is a string.
- `comment` on a table or row is **ignored with a warning**. Comments change the
  measured card height. SQL imports automatically collect table/column comments
  into one free note.
- `note` is an optional string of markdown stored on the table. It does not
  change the card's size. Omit it, or use `""`, when the table has no note.
  Free-floating notes in the `notes` array are unchanged.

The generator assigns table ids `t1`, `t2`, ... and field ids
`<tableId>.f1`, `<tableId>.f2`, .... References in the spec always use names,
never ids.

### Associations

```json
{
  "from": "orders.customer_id",
  "to": "customers.id",
  "cardinality": "many_to_one"
}
```

`from` and `to` accept either `"table.row"` or `{ "table": "...", "row": "..." }`.

| Field         | Required | Meaning                                                                  |
| ------------- | -------- | ------------------------------------------------------------------------ |
| `from`        | **yes**  | Table and row that holds the foreign key.                                |
| `to`          | **yes**  | Referenced table and row. The arrowhead lands here.                      |
| `pairs`       | no       | Additional column pairs for a composite foreign key.                     |
| `cardinality` | no       | `many_to_one` (default) or `none`. See below.                            |
| `onDelete`    | no       | `No action` (default), `Restrict`, `Cascade`, `Set null`, `Set default`. |
| `onUpdate`    | no       | Same values as `onDelete`.                                               |
| `name`        | no       | Constraint name; generated from the endpoints otherwise.                 |

For a composite foreign key, list every column pair:

```json
{
  "from": { "table": "order_items" },
  "to": { "table": "orders" },
  "pairs": [
    { "from": "order_id", "to": "id" },
    { "from": "line_no", "to": "line_no" }
  ]
}
```

When `pairs` is present, `from`/`to` identify the tables and their rows may be
omitted. The first pair becomes `startFieldId`/`endFieldId`; all pairs go into
the relationship's `fields` array, which the editor draws as one fork.

A self-reference is allowed when `from.row` and `to.row` differ, for example
`employees.manager_id -> employees.id`.

Many-to-many associations are not drawn as one line. Model the join table
explicitly and emit two many-to-one associations.

The editor stores two foreign-key cardinalities. The line runs from the
referencing table to the referenced table.

| Value         | Picture                                                                      | When import sets it                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `many_to_one` | Crow's foot on the referencing table. Default when `cardinality` is omitted. | The referencing columns are not uniquely constrained.                                                                                 |
| `none`        | Plain arrow.                                                                 | The referencing column is unique, the foreign key is the whole primary key, or those columns are a unique constraint or unique index. |

`one_to_one` is accepted and stored as `none`. `one_to_many` is accepted and
stored as `many_to_one`. Export does not read this field: uniqueness stays on
the column. Class relations still store `cardinality: "one_to_one"`; that
placeholder is not folded.

### Class relations

```json
{
  "kind": "composition",
  "whole": "orders",
  "part": "order_items",
  "wholeMultiplicity": "1",
  "partMultiplicity": "0..*"
}
```

| Field                  | Required | Meaning                                         |
| ---------------------- | -------- | ----------------------------------------------- |
| `kind`                 | **yes**  | `composition`, `aggregation`, or `inheritance`. |
| `part` / `subclass`    | **yes**  | Contained side or child class.                  |
| `whole` / `superclass` | **yes**  | Container or parent class.                      |
| `partMultiplicity`     | no       | `0..1`, `1`, `0..*`, `1..*`, or empty.          |
| `wholeMultiplicity`    | no       | Same set.                                       |
| `name`                 | no       | Relation name; generated otherwise.             |

`from`/`to` are accepted as aliases for `part`/`whole`, but the named form is
clearer.

**Direction matters.** The renderer draws the diamond or triangle at
`endTableId`. The generator therefore emits:

| Spec                      | Emitted `start` | Emitted `end` | Marker at                     |
| ------------------------- | --------------- | ------------- | ----------------------------- |
| composition / aggregation | `part`          | `whole`       | whole (filled/hollow diamond) |
| inheritance               | `subclass`      | `superclass`  | superclass (hollow triangle)  |

Multiplicity labels travel with their ends: `partMultiplicity` is drawn near the
part/subclass, `wholeMultiplicity` near the whole/superclass.

`part` and `whole` (or `subclass` and `superclass`) may name the same table.
That is a self-reference, for a tree or a recursive whole/part. The connector
is drawn as a loop that leaves one side of the card and re-enters through the
top, with the marker still at the top edge.

The Relationships side panel currently calls the start end "Whole" and the end
"Part", which is the reverse of what is drawn. Ignore that wording when checking
a diagram; look at the marker.

### Notes

```json
{
  "area": "Sales",
  "title": "Checkout",
  "content": "One order owns its items.",
  "width": 240
}
```

- `title` defaults to `Note`; `content` defaults to empty.
- `area` is optional. A note without an area is placed in a right-hand column.
- `width` is clamped to 180–360.
- Notes inside an area are placed below that area's tables and widen/heighten the
  frame as needed.

### Areas

Areas are frames, not routing obstacles. They are emitted around their member
tables; notes assigned to the area sit inside the frame. An area with notes but
no tables is still rendered. An area with no tables or notes is dropped.

## 2. Diagram JSON

The generated file is the portable shape the editor hydrates from disk:

```json
{
  "formatVersion": 1,
  "app": "drawdb-local",
  "diagramId": "…",
  "database": "generic",
  "name": "Shop schema",
  "lastModified": "2026-12-02T00:00:00.000Z",
  "tables": [],
  "relationships": [],
  "notes": [],
  "subjectAreas": [],
  "views": [],
  "sqlHeader": "",
  "pan": { "x": 0, "y": 0 },
  "zoom": 1,
  "enums": [],
  "types": []
}
```

### Table

```json
{
  "id": "t1",
  "name": "orders",
  "x": 40,
  "y": 40,
  "width": 300,
  "fields": [
    {
      "id": "t1.f1",
      "name": "id",
      "type": "INT",
      "default": "",
      "check": "",
      "primary": true,
      "unique": false,
      "notNull": false,
      "increment": false,
      "comment": ""
    }
  ],
  "comment": "",
  "note": "",
  "indices": [],
  "uniqueConstraints": [],
  "color": "#175e7a",
  "areaId": "area1"
}
```

Card geometry is fixed and must not be edited:

- width `300`
- header height `44`
- each row `44`
- height `44 + 44 × rows`

`comment` is always empty. The layout depends on this; a non-empty table comment
would make the app's measured card taller than the one the router checked.
`note` is markdown attached to the table. It does not change card height. The
canvas shows it from a note icon on the table name; the icon is fully opaque
only when `note` is a non-empty string. `areaId` is present only when the table
belongs to an area.

### Foreign-key relationship

```json
{
  "id": "r1",
  "name": "fk_orders_customer_id_customers",
  "startTableId": "t1",
  "startFieldId": "t1.f2",
  "endTableId": "t2",
  "endFieldId": "t2.f1",
  "fields": [{ "startFieldId": "t1.f2", "endFieldId": "t2.f1" }],
  "cardinality": "many_to_one",
  "updateConstraint": "No action",
  "deleteConstraint": "No action",
  "color": "#808080"
}
```

`start` is the referencing side; `end` is referenced. The arrowhead is drawn at
`end`. `fields` holds every column pair; with more than one pair the editor
draws a composite fork. The validator checks those forks too.

### Class relationship

```json
{
  "id": "c1",
  "name": "composition_order_items_orders",
  "kind": "composition",
  "startTableId": "t3",
  "endTableId": "t2",
  "cardinality": "one_to_one",
  "fields": [],
  "startFieldId": "",
  "endFieldId": "",
  "startLabel": "0..*",
  "endLabel": "1",
  "updateConstraint": "No action",
  "deleteConstraint": "No action",
  "color": "#d1b765"
}
```

`startFieldId`/`endFieldId` are empty strings because class relations attach to
cards, not rows. They are present so the file also satisfies the editor's import
schema. `startLabel`/`endLabel` hold the multiplicities.

### Note

```json
{
  "id": 1,
  "areaId": "area1",
  "x": 72,
  "y": 609,
  "title": "Checkout",
  "content": "One order owns its line items.",
  "color": "#fcf7ac",
  "height": 120,
  "width": 240
}
```

Note ids are integers. `areaId` is omitted for a free note.

### Area

```json
{
  "id": "area1",
  "name": "Sales",
  "x": 40,
  "y": 40,
  "width": 904,
  "height": 721,
  "color": "#f2fcf7"
}
```

The frame must contain its member tables and notes; the generator computes it
from their final positions.

## 3. SQL import

`scripts/from-sql.mjs` runs the SQL through the editor's `importSQL()` and the
dialect parsers it already uses:

| SQL                                                                               | Spec                                                           |
| --------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `CREATE TABLE`                                                                    | table with rows                                                |
| column type / `PRIMARY KEY` / `UNIQUE` / `NOT NULL` / `DEFAULT` / `CHECK`         | row `type`, `primary`, `unique`, `notNull`, `default`, `check` |
| table-level or inline `REFERENCES`, `FOREIGN KEY`, `ALTER TABLE … ADD CONSTRAINT` | `associations`, including `pairs` for composite keys           |
| `COMMENT ON TABLE/COLUMN` or inline comments                                      | one free note titled "SQL comments"                            |
| `CREATE VIEW`, `CREATE INDEX`, `CREATE TYPE`, triggers                            | not represented; warning only                                  |

```bash
bun .agents/skills/drawdb-schema-design/scripts/from-sql.mjs \
  schema.sql \
  --database auto \
  --out diagram.json
```

- Dialects: `mysql`, `postgresql`, `sqlite`, `mariadb`, `transactsql`,
  `oraclesql`. `auto` (default) tries them and prefers the interpretation that
  recovers the most tables and foreign keys; syntax hints (backticks,
  `AUTO_INCREMENT`, `SERIAL`, `AUTOINCREMENT`, `IDENTITY`, `VARCHAR2`) break
  ties.
- `GO` and standalone `/` batch separators are stripped before parsing.
- With no `--output-database`, the diagram uses the dialect that parsed, so
  types stay meaningful. Use `--output-database generic` to flatten them.
- Duplicate foreign keys are de-duplicated with a warning.
- `--spec-out spec.json` writes the intermediate spec for editing.
- The bundled parser has gaps for SQL Server `NVARCHAR`/bracket/foreign-key
  forms; prefer PostgreSQL/MySQL/SQLite DDL or simplify those statements.

## 4. Saving and replacing

- The app reads one JSON file per diagram from its workspace folder (commonly
  `DrawDB/` next to the app).
- The filename normally comes from `name`: lowercased, ASCII letters/numbers
  only, spaces/punctuation hyphenated. The generator does the same.
- Replacing an existing file with `--force` preserves its `diagramId`, so the
  editor updates that diagram instead of adding a second one.
- After adding a file to the workspace, relaunch the app (it hydrates on launch)
  or use the app's JSON import.

## 5. What this model deliberately leaves out

- Visible column types, sizes, defaults, checks, nullability, indexes, enums,
  custom types, and views. The schematic card shows names only.
- SQL constraints in the drawing. They are stored on the relationship for SQL
  export but are not rendered.
- Many-to-many lines, and areas that overlap each other. A class relation may
  connect a table to itself; an association may reference its own table when
  the two rows differ.
