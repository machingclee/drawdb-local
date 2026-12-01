#!/usr/bin/env bun
// Usage: bun validate.mjs diagram.json [--repo /path/to/drawdb-local] [--json]
//
// Re-routes an existing diagram with the editor's router and reports every
// relationship segment that cuts through a table card.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime } from "./runtime.mjs";
import { validateDiagram } from "./lib.mjs";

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

const { positional, flags } = parseArgs(process.argv.slice(2));
const file = positional[0];
if (!file) {
  console.error("Usage: bun validate.mjs <diagram.json> [--repo DIR] [--json]");
  process.exit(1);
}

const repoRoot = findRepoRoot(flags.repo);
if (!repoRoot) {
  console.error("Could not find the drawdb-local checkout. Pass --repo or set DRAWDB_REPO.");
  process.exit(1);
}

let raw;
try {
  raw = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
} catch (error) {
  console.error(`Could not read ${file}: ${error.message}`);
  process.exit(1);
}

const tables = (raw.tables ?? []).filter((table) => !table.hidden);
const relationships = raw.relationships ?? raw.references ?? [];
if (!Array.isArray(tables) || !tables.length) {
  console.error("The file has no tables.");
  process.exit(1);
}

const rt = await loadRuntime(repoRoot);
const result = validateDiagram(tables, relationships, rt);
const schemaOk = rt.jsonDiagramIsValid({
  ...raw,
  tables,
  relationships,
  notes: raw.notes ?? [],
  subjectAreas: raw.subjectAreas ?? raw.areas ?? [],
});

const report = {
  file: path.resolve(file),
  tables: tables.length,
  relationships: relationships.length,
  routed: result.routes.size + result.compositeCount,
  missingRoutes: result.missingRoutes,
  cardCrossings: result.crossings.length,
  lineCrossings: result.lines.crossings,
  lineOverlaps: result.lines.overlaps,
  schemaOk,
  crossings: result.crossings,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    [
      `Checked ${report.file}`,
      `  tables              ${report.tables}`,
      `  relationships       ${report.relationships} (routed ${report.routed})`,
      `  lines through cards ${report.cardCrossings}`,
      `  line crossings      ${report.lineCrossings}`,
      `  line overlaps       ${report.lineOverlaps}`,
      `  import schema       ${report.schemaOk ? "ok" : "warning: not the exact import schema"}`,
      ...(report.missingRoutes.length
        ? [`  not routed          ${report.missingRoutes.join(", ")}`]
        : []),
      ...(report.crossings.length
        ? [
            "",
            "Crossings:",
            ...report.crossings
              .slice(0, 30)
              .map(
                (crossing) =>
                  `  ${crossing.relationshipName} crosses "${crossing.table}" at (${crossing.segment.x1},${crossing.segment.y1})->(${crossing.segment.x2},${crossing.segment.y2})`,
              ),
          ]
        : []),
    ].join("\n"),
  );
}

process.exit(report.cardCrossings === 0 ? 0 : 1);
