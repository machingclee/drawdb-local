import JSZip from "jszip";
import { db } from "../data/db";
import { exportBlobFile } from "./exportFile";
import { notifyExportError, notifyExportSuccess } from "./notifyExport";

const formatDiagram = (diagram) => {
  const formattedDiagram = { ...diagram };
  formattedDiagram.relationships = diagram.references;
  formattedDiagram.subjectAreas = diagram.areas;

  delete formattedDiagram.references;
  delete formattedDiagram.areas;

  return formattedDiagram;
};

export async function exportSavedData() {
  try {
    const zip = new JSZip();
    const diagramsFolder = zip.folder("diagrams");

    await db.diagrams.each((diagram) => {
      diagramsFolder.file(
        `${diagram.name}(${diagram.id}).json`,
        JSON.stringify(formatDiagram(diagram), null, 2),
      );
      return true;
    });

    const templatesFolder = zip.folder("templates");

    await db.templates.where({ custom: 1 }).each((template) => {
      templatesFolder.file(
        `${template.title}(${template.id}).json`,
        JSON.stringify(formatDiagram(template), null, 2),
      );
      return true;
    });

    const content = await zip.generateAsync({ type: "blob" });
    const date = new Date();
    const result = await exportBlobFile(
      content,
      `${date.getFullYear()}_${date.getMonth() + 1}_${date.getDate()}_export.zip`,
    );
    notifyExportSuccess(result);
    return result;
  } catch (err) {
    notifyExportError(err, "Could not export saved data.");
    throw err;
  }
}
