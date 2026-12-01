#!/usr/bin/env bun
// Usage:
//   bun generate.mjs spec.json [--out diagram.json] [--out-dir DIR]
//                              [--repo /path/to/drawdb-local] [--force]
//                              [--now ISO] [--json]
//
// The spec is the small human-facing model (tables/rows, associations, class
// relations, notes, areas). This script computes the layout, verifies it with
// the editor's own router, and only then writes the diagram JSON.

import fs from "node:fs";
import path from "node:path";
import { findRepoRoot, loadRuntime } from "./runtime.mjs";
import { normalizeSpec, fileNameFor } from "./lib.mjs";
import { writeDiagram } from "./build.mjs";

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
const specPath = positional[0];
if (!specPath) {
  fail(
    [
      "Usage: bun generate.mjs <spec.json> [--out diagram.json] [--out-dir DIR] [--repo DIR] [--force]",
      "",
      "The spec is the compact model documented in references/diagram-json.md.",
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

let spec;
try {
  spec = JSON.parse(fs.readFileSync(path.resolve(specPath), "utf8"));
} catch (error) {
  fail(`Could not read ${specPath}: ${error.message}`);
}

const model = normalizeSpec(spec);
for (const warning of model.warnings) console.error(`warning: ${warning}`);
if (model.problems.length) {
  fail(
    [
      "The spec has problems. Nothing was written.",
      ...model.problems.map((problem) => `  - ${problem}`),
    ].join("\n"),
  );
}

const now = flags.now ? new Date(String(flags.now)) : new Date();
if (Number.isNaN(now.getTime())) fail(`--now is not a valid date: ${flags.now}`);

const outPath = path.resolve(
  String(flags.out ?? path.join(String(flags["out-dir"] ?? "."), fileNameFor(model.name))),
);
if (fs.existsSync(outPath) && !flags.force) {
  fail(`Refusing to overwrite ${outPath}. Pass --force if that is intended.`);
}

const rt = await loadRuntime(repoRoot);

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
  name: model.name,
  tables: model.tables.length,
  associations: model.associations.length,
  classRelations: model.classRelations.length,
  notes: diagram.notes.length,
  areas: diagram.subjectAreas.length,
  layout: composed.report.layout,
  config: composed.report.config,
  size: composed.report.size,
  cardCrossings: 0,
  lineCrossings: composed.report.lineCrossings,
  lineOverlaps: composed.report.lineOverlaps,
  repo: repoRoot,
};

if (flags.json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(
    [
      `Wrote ${outPath}`,
      `  tables              ${report.tables}`,
      `  associations        ${report.associations}`,
      `  class relations     ${report.classRelations}`,
      `  notes / areas       ${report.notes} / ${report.areas}`,
      `  layout              ${report.config.mode}, ${report.config.cols} col, ${report.config.order} order`,
      `  size                ${Math.round(report.size.width)} x ${Math.round(report.size.height)}`,
      `  lines through cards ${report.cardCrossings}`,
      `  line crossings      ${report.lineCrossings}`,
      `  line overlaps       ${report.lineOverlaps}`,
    ].join("\n"),
  );
}
