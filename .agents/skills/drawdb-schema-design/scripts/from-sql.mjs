#!/usr/bin/env bun
// Usage:
//   bun from-sql.mjs schema.sql [--database auto|mysql|postgresql|sqlite|mariadb|transactsql|oraclesql]
//                               [--output-database generic|...] [--name "Title"]
//                               [--out diagram.json] [--out-dir DIR] [--spec-out spec.json]
//                               [--repo DIR] [--force] [--no-comments] [--now ISO] [--json]
//
// Reuses the editor's importSQL() and its dialect parsers, then runs the same
// layout and route validation as generate.mjs.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime, normalizeDialect } from "./runtime.mjs";
import { normalizeSpec, fileNameFor } from "./lib.mjs";
import { writeDiagram } from "./build.mjs";
import { sqlDiagramToSpec, nameFromSqlFile } from "./sql.mjs";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      flags[key] = next;
      index += 1;
    } else {
      flags[key] = true;
    }
  }
  return { positional, flags };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const { positional, flags } = parseArgs(process.argv.slice(2));
const sqlPath = positional[0];
if (!sqlPath) {
  fail(
    [
      "Usage: bun from-sql.mjs <schema.sql> [--database auto|postgresql|mysql|sqlite|mariadb|transactsql|oraclesql]",
      "       [--output-database generic] [--out diagram.json] [--name \"Title\"] [--repo DIR] [--force]",
    ].join("\n"),
  );
}

const repoRoot = findRepoRoot(flags.repo);
if (!repoRoot) {
  fail(
    [
      "Could not find the drawdb-local checkout.",
      "Run this from inside the checkout, set DRAWDB_REPO=/path/to/drawdb-local,",
      "or pass --repo /path/to/drawdb-local.",
    ].join("\n"),
  );
}

const sourceDialect = normalizeDialect(flags.database ?? flags.dialect ?? "auto");
if (!sourceDialect) {
  fail(
    `Unknown SQL dialect "${flags.database ?? flags.dialect}". Use auto, mysql, postgresql, sqlite, mariadb, transactsql, or oraclesql.`,
  );
}

// With no --output-database, use the dialect that actually parsed. That keeps
// SQL types (SERIAL, TIMESTAMPTZ, …) meaningful instead of flattening them to
// the generic type set.
let outputDatabase = null;
if (flags["output-database"] !== undefined) {
  outputDatabase =
    String(flags["output-database"]).trim() === "generic"
      ? "generic"
      : normalizeDialect(flags["output-database"], { allowAuto: false });
  if (!outputDatabase) {
    fail(`Unknown output database "${flags["output-database"]}".`);
  }
}

let sql;
try {
  sql = fs.readFileSync(path.resolve(sqlPath), "utf8").replace(/^\uFEFF/, "");
} catch (error) {
  fail(`Could not read ${sqlPath}: ${error.message}`);
}
if (!sql.trim()) fail(`${sqlPath} is empty.`);

const now = flags.now ? new Date(String(flags.now)) : new Date();
if (Number.isNaN(now.getTime())) fail(`--now is not a valid date: ${flags.now}`);

const name = String(flags.name ?? "").trim() || nameFromSqlFile(sqlPath);
const outPath = path.resolve(
  String(flags.out ?? path.join(String(flags["out-dir"] ?? "."), fileNameFor(name))),
);
if (fs.existsSync(outPath) && !flags.force) {
  fail(`Refusing to overwrite ${outPath}. Pass --force if that is intended.`);
}

const rt = await loadRuntime(repoRoot);

let parsed;
try {
  parsed = rt.parseSql(sql, sourceDialect, outputDatabase ?? "auto");
} catch (error) {
  fail(error.message);
}
const finalDatabase = outputDatabase ?? parsed.dialect;

const { spec, warnings } = sqlDiagramToSpec(parsed.diagram, {
  name,
  database: finalDatabase,
  comments: !flags["no-comments"],
});

if (/create\s+(or\s+replace\s+)?(materialized\s+)?view/i.test(sql)) {
  warnings.push("CREATE VIEW statements are not represented; this schematic has no view element.");
}
if (/create\s+(unique\s+)?index/i.test(sql)) {
  warnings.push("CREATE INDEX statements are not represented as diagram elements.");
}
if (/create\s+(type|domain|sequence|trigger|function|procedure)\b/i.test(sql)) {
  warnings.push("CREATE TYPE/DOMAIN/SEQUENCE/TRIGGER/FUNCTION/PROCEDURE statements are not represented.");
}
if (
  parsed.diagram.relationships.length === 0 &&
  /\breferences\b/i.test(sql)
) {
  warnings.push(
    "The script contains REFERENCES clauses but the importer recovered no foreign keys. Retry with --database postgresql, or use table-level FOREIGN KEY constraints.",
  );
}

if (flags["spec-out"]) {
  const specPath = path.resolve(String(flags["spec-out"]));
  fs.mkdirSync(path.dirname(specPath), { recursive: true });
  fs.writeFileSync(specPath, `${JSON.stringify(spec, null, 2)}\n`);
}

const model = normalizeSpec(spec);
for (const warning of [...warnings, ...model.warnings]) console.error(`warning: ${warning}`);
if (model.problems.length) {
  fail(
    [
      "The imported SQL has problems. Nothing was written.",
      ...model.problems.map((problem) => `  - ${problem}`),
    ].join("\n"),
  );
}

let result;
try {
  result = writeDiagram({
    model,
    rt,
    outPath,
    now,
    force: Boolean(flags.force),
    diagramId: flags["diagram-id"] ? String(flags["diagram-id"]) : undefined,
  });
} catch (error) {
  fail(error.message);
}

const { composed, diagram } = result;
const report = {
  file: outPath,
  source: path.resolve(sqlPath),
  dialect: parsed.dialect,
  database: finalDatabase,
  name,
  tables: model.tables.length,
  associations: model.associations.length,
  notes: diagram.notes.length,
  areas: diagram.subjectAreas.length,
  layout: composed.report.layout,
  config: composed.report.config,
  size: composed.report.size,
  cardCrossings: 0,
  lineCrossings: composed.report.lineCrossings,
  lineOverlaps: composed.report.lineOverlaps,
  specFile: flags["spec-out"] ? path.resolve(String(flags["spec-out"])) : undefined,
  repo: repoRoot,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    [
      `Wrote ${outPath}`,
      `  source              ${report.source} (${report.dialect})`,
      `  output database     ${report.database}`,
      `  tables              ${report.tables}`,
      `  associations        ${report.associations}`,
      `  notes               ${report.notes}`,
      `  layout              ${report.config.mode}, ${report.config.cols} col, ${report.config.order} order`,
      `  size                ${Math.round(report.size.width)} x ${Math.round(report.size.height)}`,
      `  lines through cards ${report.cardCrossings}`,
      `  line crossings      ${report.lineCrossings}`,
      `  line overlaps       ${report.lineOverlaps}`,
      ...(report.specFile ? [`  spec                ${report.specFile}`] : []),
    ].join("\n"),
  );
}
