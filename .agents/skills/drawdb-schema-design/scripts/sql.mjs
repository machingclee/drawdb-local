// Converts the editor's imported SQL diagram objects into the compact spec
// used by the layout engine.
import path from "node:path";
import { fkCardinalityFor } from "./lib.mjs";

export function nameFromSqlFile(file) {
  const stem = path
    .basename(String(file), path.extname(String(file)))
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stem) return "Imported schema";
  return stem.charAt(0).toUpperCase() + stem.slice(1);
}

/**
 * @param {object} diagram result of the editor's importSQL()
 * @param {object} options
 * @param {string} options.name diagram title
 * @param {string} options.database output database token
 * @param {boolean} options.comments carry SQL table/column comments into a note
 * @returns {{ spec: object, warnings: string[] }}
 */
export function sqlDiagramToSpec(diagram, { name, database, comments = true }) {
  const warnings = [];
  const tableById = new Map((diagram.tables ?? []).map((table) => [table.id, table]));
  const fieldById = new Map();
  for (const table of diagram.tables ?? []) {
    for (const field of table.fields ?? []) {
      fieldById.set(field.id, { table, field });
    }
  }

  const tables = (diagram.tables ?? []).map((table) => ({
    name: table.name,
    rows: (table.fields ?? []).map((field) => ({
      name: field.name,
      type: field.type,
      primary: Boolean(field.primary),
      unique: Boolean(field.unique),
      notNull: Boolean(field.notNull),
      increment: Boolean(field.increment),
      default: ["string", "number", "boolean"].includes(typeof field.default)
        ? field.default
        : "",
      check: field.check ?? "",
    })),
  }));

  const associations = [];
  const seenPairs = new Set();
  for (const relationship of diagram.relationships ?? []) {
    if (relationship.kind && relationship.kind !== "fk") continue;
    const fromTable = tableById.get(relationship.startTableId);
    const toTable = tableById.get(relationship.endTableId);
    if (!fromTable || !toTable) {
      warnings.push(`Skipped relationship "${relationship.name}" because a table was not found.`);
      continue;
    }
    const rawPairs =
      Array.isArray(relationship.fields) && relationship.fields.length
        ? relationship.fields
        : [
            {
              startFieldId: relationship.startFieldId,
              endFieldId: relationship.endFieldId,
            },
          ];
    const pairs = rawPairs
      .map((pair) => ({
        from: fieldById.get(pair.startFieldId)?.field.name,
        to: fieldById.get(pair.endFieldId)?.field.name,
      }))
      .filter((pair) => pair.from && pair.to);
    if (!pairs.length) {
      warnings.push(`Skipped relationship "${relationship.name}" because its columns did not resolve.`);
      continue;
    }
    const key = `${fromTable.id}:${pairs.map((pair) => `${pair.from}->${pair.to}`).join("|")}`;
    if (seenPairs.has(key)) {
      warnings.push(`Skipped duplicate foreign key "${relationship.name}".`);
      continue;
    }
    seenPairs.add(key);
    associations.push({
      from: { table: fromTable.name, row: pairs[0].from },
      to: { table: toTable.name, row: pairs[0].to },
      pairs,
      name: relationship.name,
      cardinality: fkCardinalityFor(fromTable, pairs.map((pair) => pair.from)),
      onDelete: relationship.deleteConstraint ?? "No action",
      onUpdate: relationship.updateConstraint ?? "No action",
    });
  }

  const notes = [];
  if (comments) {
    const lines = [];
    for (const table of diagram.tables ?? []) {
      if (table.comment) lines.push(`${table.name}: ${table.comment}`);
      for (const field of table.fields ?? []) {
        if (field.comment) lines.push(`${table.name}.${field.name}: ${field.comment}`);
      }
    }
    if (lines.length) {
      const limit = 120;
      const clipped = lines.slice(0, limit);
      if (lines.length > limit) clipped.push(`… ${lines.length - limit} more comment line(s) omitted.`);
      notes.push({
        title: "SQL comments",
        content: clipped.join("\n"),
        width: 280,
      });
    }
  }

  const extraTypes = (diagram.types?.length ?? 0) + (diagram.enums?.length ?? 0);
  if (extraTypes) {
    warnings.push(
      `${extraTypes} SQL enum/custom type definition(s) were returned by the importer; this schematic keeps only the column type names.`,
    );
  }

  return {
    spec: {
      name,
      database,
      tables,
      associations,
      classRelations: [],
      notes,
      areas: [],
    },
    warnings,
  };
}
