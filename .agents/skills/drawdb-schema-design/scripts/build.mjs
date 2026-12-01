// Shared "model -> verified diagram file" step for spec generation and SQL
// import. The layout is computed and checked before anything is written.
import fs from "node:fs";
import path from "node:path";
import { layoutModel, diagramJson, assertSchema } from "./lib.mjs";

export function writeDiagram({
  model,
  rt,
  outPath,
  now,
  force = false,
  diagramId,
}) {
  if (fs.existsSync(outPath) && !force) {
    throw new Error(`Refusing to overwrite ${outPath}. Pass --force if that is intended.`);
  }

  const composed = layoutModel(model, rt);

  // Replacing an existing diagram keeps its id, so the editor updates the file
  // instead of showing the same schema twice.
  let id = diagramId;
  if (!id && force && fs.existsSync(outPath)) {
    try {
      id = JSON.parse(fs.readFileSync(outPath, "utf8")).diagramId;
    } catch {
      // A corrupt old file is replaced with a fresh id.
    }
  }

  const diagram = diagramJson(model, composed, { now, diagramId: id });
  assertSchema(diagram, rt);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(diagram, null, 2)}\n`);
  return { composed, diagram };
}
