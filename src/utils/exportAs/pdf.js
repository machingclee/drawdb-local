import jsPDF from "jspdf";
import {
  Cardinality,
  classRelationshipLabelColor,
  defaultAreaColor,
  defaultNoteTheme,
  isClassRelationship,
  noteFold,
  noteRadius,
  noteWidth,
  RelationshipKind,
  tableBorderColor,
  tableFieldFontSize,
  tableFieldHeight,
  tableHeaderTint,
  tableTitleFontSize,
} from "../../data/constants";
import { calcClassPath, calcCompositePath, calcPath } from "../calcPath";
import { parseMarkdown } from "../markdown";
import {
  buildMultiplicityLayout,
  MULTIPLICITY_FONT_SIZE,
} from "../multiplicityLayout";
import { buildRelationshipGeometry } from "../relationshipGeometry";
import { routeAllRelationships } from "../relationshipRouting";
import { parsePathSubpaths } from "../routeChannels";
import {
  getCommentHeight,
  getFieldTextHeight,
  getRelatedFieldKeysByTable,
  getTableHeight,
  getTableTitleHeight,
  getTableWidth,
  getVisibleFields,
} from "../utils";
import { getViewHeight, getViewWidth, resolveViewColumns } from "../views";

const PAGE_PADDING = 48;
const EMPTY_PAGE_WIDTH = 800;
const EMPTY_PAGE_HEIGHT = 600;
const COLLAPSED_AREA_HEIGHT = 40;
const FIELD_LINE_HEIGHT = 22;
const TITLE_LINE_HEIGHT = 24;
const COMMENT_LINE_HEIGHT = 16;
const FIELD_COMMENT_INSET = 40;
const FIELD_COMMENT_MAX_LINES = 2;
const TABLE_COMMENT_MAX_LINES = 5;

const NAMED_COLORS = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  grey: [128, 128, 128],
  gray: [128, 128, 128],
  lightgrey: [211, 211, 211],
  lightgray: [211, 211, 211],
};

function parseColor(value, fallback = [51, 51, 51]) {
  if (!value || typeof value !== "string") return fallback;
  const trimmed = value.trim().toLowerCase();
  if (NAMED_COLORS[trimmed]) return NAMED_COLORS[trimmed];

  if (trimmed.startsWith("#")) {
    const hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    } else if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return [r, g, b];
      }
    }
  }

  const rgbMatch = trimmed.match(
    /^rgba?\(\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(\d+(?:\.\d+)?)/,
  );
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
    ];
  }

  return fallback;
}

function inlineNodesToPlainText(nodes) {
  let out = "";
  for (const node of nodes ?? []) {
    if (node.type === "text" || node.type === "code") {
      out += node.text;
    } else if (node.type === "br") {
      out += "\n";
    } else if (node.children) {
      out += inlineNodesToPlainText(node.children);
    }
  }
  return out;
}

function markdownToPlainText(source) {
  if (!source) return "";
  const blocks = parseMarkdown(source);
  if (!blocks.length) return String(source);
  return blocks
    .map((block) => {
      switch (block.type) {
        case "code":
          return block.text;
        case "h":
        case "p":
        case "quote":
          return inlineNodesToPlainText(block.children);
        case "ul":
          return block.items
            .map((item) => `- ${inlineNodesToPlainText(item)}`)
            .join("\n");
        case "ol":
          return block.items
            .map((item, idx) => `${idx + 1}. ${inlineNodesToPlainText(item)}`)
            .join("\n");
        case "hr":
          return "---";
        default:
          return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}

function createPolylineAdapter(points) {
  const segments = [];
  let totalLength = 0;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.0001) continue;
    segments.push({ a, b, len, start: totalLength });
    totalLength += len;
  }

  return {
    getTotalLength() {
      return totalLength;
    },
    getPointAtLength(distance) {
      if (!points.length) return { x: 0, y: 0 };
      if (!segments.length || distance <= 0) return { ...points[0] };
      if (distance >= totalLength) return { ...points[points.length - 1] };
      for (const seg of segments) {
        if (distance <= seg.start + seg.len) {
          const t = (distance - seg.start) / seg.len;
          return {
            x: seg.a.x + (seg.b.x - seg.a.x) * t,
            y: seg.a.y + (seg.b.y - seg.a.y) * t,
          };
        }
      }
      return { ...points[points.length - 1] };
    },
    getBBox() {
      if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 0, height: 0 };
      return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    },
  };
}

/**
 * Splits a straight segment against an axis-aligned mask rectangle, returning
 * the zero, one, or two portions that lie outside the rectangle.
 */
function subtractHoleFromSegment(seg, hole) {
  const { x1, y1, x2, y2 } = seg;
  const hx1 = hole.x;
  const hy1 = hole.y;
  const hx2 = hole.x + hole.width;
  const hy2 = hole.y + hole.height;

  // Vertical segment
  if (Math.abs(x1 - x2) < 0.01) {
    if (x1 < hx1 || x1 > hx2) return [seg];
    const lo = Math.min(y1, y2);
    const hi = Math.max(y1, y2);
    if (hi <= hy1 || lo >= hy2) return [seg];
    const out = [];
    if (lo < hy1) out.push({ x1, y1: lo, x2, y2: hy1 });
    if (hi > hy2) out.push({ x1, y1: hy2, x2, y2: hi });
    return out;
  }

  // Horizontal segment
  if (Math.abs(y1 - y2) < 0.01) {
    if (y1 < hy1 || y1 > hy2) return [seg];
    const lo = Math.min(x1, x2);
    const hi = Math.max(x1, x2);
    if (hi <= hx1 || lo >= hx2) return [seg];
    const out = [];
    if (lo < hx1) out.push({ x1: lo, y1, x2: hx1, y2 });
    if (hi > hx2) out.push({ x1: hx2, y1, x2: hi, y2 });
    return out;
  }

  return [seg];
}

function clipSegmentsByHoles(segments, holes) {
  if (!holes?.length) return segments;
  let current = segments;
  for (const hole of holes) {
    const next = [];
    for (const seg of current) {
      next.push(...subtractHoleFromSegment(seg, hole));
    }
    current = next;
  }
  return current;
}

function drawPolygon(doc, points, style) {
  if (points.length < 3) return;
  const deltas = [];
  for (let i = 1; i < points.length; i++) {
    deltas.push([
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1],
    ]);
  }
  doc.lines(deltas, points[0][0], points[0][1], [1, 1], style, true);
}

const FK_MARKER_SIZE = 12;
const FK_MARKER_SPREAD = 0.6;
const FK_MARKER_GAP = 4;

function fkChildEndIsMany(cardinality) {
  return (cardinality ?? Cardinality.ONE_TO_ONE) !== Cardinality.ONE_TO_ONE;
}

function drawForeignKeyEndMarks(
  doc,
  { x, y, angle },
  many,
  optional,
  colorRgb,
) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const backX = x - cos * FK_MARKER_SIZE;
  const backY = y - sin * FK_MARKER_SIZE;
  const spreadX = -sin * FK_MARKER_SIZE * FK_MARKER_SPREAD;
  const spreadY = cos * FK_MARKER_SIZE * FK_MARKER_SPREAD;
  const gateX = x - cos * (FK_MARKER_SIZE + FK_MARKER_GAP);
  const gateY = y - sin * (FK_MARKER_SIZE + FK_MARKER_GAP);
  const gateSpread = FK_MARKER_SIZE * 0.5;
  const gateGapX = -sin * gateSpread;
  const gateGapY = cos * gateSpread;

  doc.setDrawColor(...colorRgb);
  doc.setLineWidth(1.6);
  doc.setLineCap("round");

  if (many) {
    doc.line(backX, backY, x, y);
    doc.line(backX, backY, x + spreadX, y + spreadY);
    doc.line(backX, backY, x - spreadX, y - spreadY);
  }

  if (optional) {
    doc.setFillColor(255, 255, 255);
    doc.circle(gateX, gateY, 3.4, "FD");
  } else {
    doc.line(
      gateX - gateGapX,
      gateY - gateGapY,
      gateX + gateGapX,
      gateY + gateGapY,
    );
  }
}

function drawDirectionArrow(doc, { x, y, angle }, colorRgb, size = 15) {
  const backX = x - size * Math.cos(angle);
  const backY = y - size * Math.sin(angle);
  const perpX = -Math.sin(angle) * size * 0.45;
  const perpY = Math.cos(angle) * size * 0.45;

  doc.setFillColor(...colorRgb);
  doc.triangle(
    x,
    y,
    backX + perpX,
    backY + perpY,
    backX - perpX,
    backY - perpY,
    "F",
  );
}

function drawDiamond(
  doc,
  { x, y, angle },
  colorRgb,
  size = 14,
  filled = false,
) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tip = [x, y];
  const midA = [
    x - cos * size + sin * size * 0.55,
    y - sin * size - cos * size * 0.55,
  ];
  const back = [x - cos * size * 2, y - sin * size * 2];
  const midB = [
    x - cos * size - sin * size * 0.55,
    y - sin * size + cos * size * 0.55,
  ];

  doc.setFillColor(...(filled ? colorRgb : [255, 255, 255]));
  doc.setDrawColor(...colorRgb);
  doc.setLineWidth(1.5);
  drawPolygon(doc, [tip, midA, back, midB], "FD");
}

function drawInheritanceTriangle(doc, { x, y, angle }, colorRgb, size = 14) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const baseX = x - cos * size;
  const baseY = y - sin * size;
  const perpX = -sin * size * 0.6;
  const perpY = cos * size * 0.6;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...colorRgb);
  doc.setLineWidth(1.5);
  doc.triangle(
    x,
    y,
    baseX + perpX,
    baseY + perpY,
    baseX - perpX,
    baseY - perpY,
    "FD",
  );
}

function drawPrimaryKeyIcon(doc, cx, cy) {
  doc.setDrawColor(161, 161, 170);
  doc.setLineWidth(1.3);
  // Key ring
  doc.circle(cx - 4, cy, 3.2, "S");
  // Shaft + two teeth
  doc.line(cx - 0.8, cy, cx + 6.5, cy);
  doc.line(cx + 3.5, cy, cx + 3.5, cy + 3);
  doc.line(cx + 6.5, cy, cx + 6.5, cy + 3);
}

function truncateLine(doc, text, maxWidth) {
  if (!text || maxWidth <= 0) return "";
  if (doc.getTextWidth(text) <= maxWidth) return text;
  const ellipsis = "...";
  const ellipsisWidth = doc.getTextWidth(ellipsis);
  if (ellipsisWidth >= maxWidth) return "";
  let end = text.length;
  while (
    end > 0 &&
    doc.getTextWidth(text.slice(0, end)) + ellipsisWidth > maxWidth
  ) {
    end -= 1;
  }
  return text.slice(0, end) + ellipsis;
}

function wrapTextLines(doc, text, maxWidth, maxLines = 80) {
  const raw = String(text ?? "");
  if (!raw) return [];
  const paragraphs = raw.replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  for (const para of paragraphs) {
    if (para === "") {
      lines.push("");
    } else {
      const split = doc.splitTextToSize(para, Math.max(12, maxWidth));
      lines.push(...split);
    }
    if (lines.length >= maxLines) break;
  }
  if (lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    clipped[maxLines - 1] = truncateLine(doc, clipped[maxLines - 1], maxWidth);
    return clipped;
  }
  return lines;
}

function prepareRelationships({
  tables,
  relationships,
  relatedFieldKeysByTable,
  areaHiddenTableIds,
  showComments,
}) {
  const tablesById = new Map(tables.map((t) => [t.id, t]));
  const routes = routeAllRelationships({
    tables,
    relationships,
    relatedFieldKeysByTable,
    showComments,
  });

  const prepared = [];
  for (const rel of relationships) {
    if (
      areaHiddenTableIds.has(rel.startTableId) ||
      areaHiddenTableIds.has(rel.endTableId)
    ) {
      continue;
    }
    const startTable = tablesById.get(rel.startTableId);
    const endTable = tablesById.get(rel.endTableId);
    if (!startTable || !endTable || startTable.hidden || endTable.hidden) {
      continue;
    }

    const pathValues = buildRelationshipGeometry(
      rel,
      startTable,
      endTable,
      relatedFieldKeysByTable.get(rel.startTableId),
      relatedFieldKeysByTable.get(rel.endTableId),
    );
    if (!pathValues) continue;

    const classRelation = isClassRelationship(rel);
    const kind = rel.kind ?? RelationshipKind.FOREIGN_KEY;
    const isComposite =
      !classRelation && (pathValues.startFieldIndices?.length ?? 0) > 1;
    const route = routes.get(rel.id);

    const composite = isComposite
      ? calcCompositePath(
          {
            startTable: pathValues.startTable,
            endTable: pathValues.endTable,
            startFieldIndices: pathValues.startFieldIndices,
            endFieldIndices: pathValues.endFieldIndices,
          },
          1,
          showComments,
        )
      : null;

    let d;
    if (classRelation) {
      d =
        route?.path ||
        calcClassPath(pathValues.startTable, pathValues.endTable, showComments)
          .path;
    } else if (composite) {
      d = composite.path;
    } else {
      d = route?.path || calcPath(pathValues, 1, showComments);
    }

    if (!d) continue;
    const subpaths = parsePathSubpaths(d).filter((pts) => pts.length >= 2);
    if (!subpaths.length) continue;

    let arrow = null;
    let ends = null;
    let labelLayout = null;
    const showMultiplicity = kind !== RelationshipKind.INHERITANCE;

    if (composite) {
      const startCenter =
        pathValues.startTable.x + pathValues.startTable.width / 2;
      const endCenter = pathValues.endTable.x + pathValues.endTable.width / 2;
      const startIsLeft = startCenter <= endCenter;
      arrow = {
        x: startIsLeft
          ? pathValues.endTable.x
          : pathValues.endTable.x + pathValues.endTable.width,
        y: composite.endCardinality.y,
        angle: startIsLeft ? 0 : Math.PI,
      };
    } else {
      const adapter = createPolylineAdapter(subpaths[0]);
      const totalLength = adapter.getTotalLength();
      if (totalLength > 0) {
        const tip = adapter.getPointAtLength(totalLength);
        const behind = adapter.getPointAtLength(Math.max(0, totalLength - 4));
        const head = adapter.getPointAtLength(0);
        const afterHead = adapter.getPointAtLength(Math.min(4, totalLength));
        const endAngle = Math.atan2(tip.y - behind.y, tip.x - behind.x);
        const startAngle = Math.atan2(
          head.y - afterHead.y,
          head.x - afterHead.x,
        );

        arrow = { x: tip.x, y: tip.y, angle: endAngle };
        ends = {
          start: { x: head.x, y: head.y, angle: startAngle },
          end: { x: tip.x, y: tip.y, angle: endAngle },
        };

        if (
          classRelation &&
          showMultiplicity &&
          (rel.startLabel || rel.endLabel)
        ) {
          labelLayout = buildMultiplicityLayout(adapter, {
            kind,
            startLabel: rel.startLabel ?? "",
            endLabel: rel.endLabel ?? "",
          });
        }
      }
    }

    const fkChildFieldId = rel.startFieldId ?? rel.fields?.[0]?.startFieldId;
    const fkChildField = startTable?.fields?.find(
      (field) => field.id === fkChildFieldId,
    );
    const fkChildOptional = fkChildField ? !fkChildField.notNull : false;

    prepared.push({
      rel,
      kind,
      classRelation,
      showMultiplicity,
      fkChildOptional,
      subpaths,
      arrow,
      ends,
      labelLayout,
    });
  }

  return prepared;
}

function computeDiagramBounds({
  areas,
  tables,
  views,
  notes,
  preparedRelationships,
  relatedFieldKeysByTable,
  areaHiddenTableIds,
  showComments,
}) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const includeRect = (x, y, w, h) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + w > maxX) maxX = x + w;
    if (y + h > maxY) maxY = y + h;
  };

  for (const area of areas) {
    const w = area.hidden
      ? Math.max(Math.min(area.width ?? 0, 280), 180)
      : Math.max(0, area.width ?? 0);
    const h = area.hidden
      ? COLLAPSED_AREA_HEIGHT
      : Math.max(0, area.height ?? 0);
    includeRect(area.x, area.y, w, h);
  }

  for (const table of tables) {
    if (table.hidden || areaHiddenTableIds.has(table.id)) continue;
    const w = getTableWidth(table);
    const h = getTableHeight(
      table,
      showComments,
      relatedFieldKeysByTable.get(table.id),
    );
    includeRect(table.x, table.y, w, h);
  }

  for (const view of views) {
    if (view.hidden) continue;
    const columns = resolveViewColumns(view, tables);
    const w = getViewWidth(view);
    const h = getViewHeight(view, columns, showComments);
    includeRect(view.x, view.y, w, h);
  }

  for (const note of notes) {
    includeRect(note.x, note.y, note.width ?? noteWidth, note.height ?? 80);
  }

  for (const item of preparedRelationships) {
    for (const polyline of item.subpaths) {
      for (const pt of polyline) {
        includeRect(pt.x - 16, pt.y - 16, 32, 32);
      }
    }
    const anchors = item.labelLayout?.anchors;
    if (anchors?.start) {
      includeRect(anchors.start.x - 24, anchors.start.y - 12, 48, 24);
    }
    if (anchors?.end) {
      includeRect(anchors.end.x - 24, anchors.end.y - 12, 48, 24);
    }
  }

  if (!Number.isFinite(minX)) {
    return {
      offsetX: 0,
      offsetY: 0,
      pageWidth: EMPTY_PAGE_WIDTH,
      pageHeight: EMPTY_PAGE_HEIGHT,
    };
  }

  return {
    offsetX: PAGE_PADDING - minX,
    offsetY: PAGE_PADDING - minY,
    pageWidth: Math.max(100, Math.ceil(maxX - minX + PAGE_PADDING * 2)),
    pageHeight: Math.max(100, Math.ceil(maxY - minY + PAGE_PADDING * 2)),
  };
}

function drawArea(doc, area, tableCount, ox, oy) {
  const x = area.x + ox;
  const y = area.y + oy;
  const fillRgb = parseColor(area.color || defaultAreaColor, [242, 252, 247]);
  const borderRgb = [148, 163, 184]; // tailwind slate-400

  if (area.hidden) {
    const w = Math.max(Math.min(area.width ?? 0, 280), 180);
    const h = COLLAPSED_AREA_HEIGHT;
    doc.saveGraphicsState();
    doc.setGState(new doc.GState({ opacity: 0.4 }));
    doc.setFillColor(...fillRgb);
    doc.roundedRect(x, y, w, h, 4, 4, "F");
    doc.restoreGraphicsState();

    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(2);
    doc.roundedRect(x, y, w, h, 4, 4, "S");

    doc.setFont("helvetica", "bold");
    doc.setFontSize(14);
    doc.setTextColor(28, 28, 31);
    const countLabel = `${tableCount} ${tableCount === 1 ? "table" : "tables"}`;
    const labelText = truncateLine(
      doc,
      `${area.name ?? ""} (${countLabel})`,
      w - 16,
    );
    doc.text(labelText, x + 8, y + h / 2, { baseline: "middle" });
    return;
  }

  const w = Math.max(0, area.width ?? 0);
  const h = Math.max(0, area.height ?? 0);
  if (w === 0 || h === 0) return;

  doc.saveGraphicsState();
  doc.setGState(new doc.GState({ opacity: 0.4 }));
  doc.setFillColor(...fillRgb);
  doc.roundedRect(x, y, w, h, 4, 4, "F");
  doc.restoreGraphicsState();

  doc.setDrawColor(...borderRgb);
  doc.setLineWidth(2);
  doc.roundedRect(x, y, w, h, 4, 4, "S");

  if (area.name) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(32);
    doc.setTextColor(28, 28, 31);
    const titleLines = wrapTextLines(doc, area.name, Math.max(24, w - 16), 3);
    const lineHeight = 32 * 1.2;
    titleLines.forEach((line, idx) => {
      doc.text(line, x + 8, y + 8 + idx * lineHeight, { baseline: "top" });
    });
  }
}

function drawRelationship(doc, item, ox, oy) {
  const {
    rel,
    kind,
    classRelation,
    showMultiplicity,
    fkChildOptional,
    subpaths,
    arrow,
    ends,
    labelLayout,
  } = item;

  const relationColor = classRelation
    ? tableBorderColor
    : rel.color ?? "#333333";
  const relationRgb = parseColor(relationColor, [51, 51, 51]);
  const labelRgb = classRelation
    ? parseColor(classRelationshipLabelColor, [138, 106, 31])
    : relationRgb;

  const holes = (labelLayout?.mask?.holes ?? []).map((hole) => ({
    x: hole.x + ox,
    y: hole.y + oy,
    width: hole.width,
    height: hole.height,
  }));

  doc.setDrawColor(...relationRgb);
  doc.setLineWidth(2.5);
  doc.setLineCap("butt");
  doc.setLineJoin("miter");

  for (const polyline of subpaths) {
    const rawSegments = [];
    for (let i = 1; i < polyline.length; i++) {
      rawSegments.push({
        x1: polyline[i - 1].x + ox,
        y1: polyline[i - 1].y + oy,
        x2: polyline[i].x + ox,
        y2: polyline[i].y + oy,
      });
    }
    const visibleSegments = clipSegmentsByHoles(rawSegments, holes);
    for (const seg of visibleSegments) {
      doc.line(seg.x1, seg.y1, seg.x2, seg.y2);
    }
  }

  if (kind === RelationshipKind.FOREIGN_KEY || !kind) {
    if (arrow) {
      drawDirectionArrow(
        doc,
        { x: arrow.x + ox, y: arrow.y + oy, angle: arrow.angle },
        relationRgb,
      );
      if (ends && rel.cardinality && rel.cardinality !== Cardinality.NONE) {
        drawForeignKeyEndMarks(
          doc,
          {
            x: ends.start.x + ox,
            y: ends.start.y + oy,
            angle: ends.start.angle,
          },
          fkChildEndIsMany(rel.cardinality),
          fkChildOptional,
          relationRgb,
        );
      }
    }
  } else if (ends) {
    const endPos = {
      x: ends.end.x + ox,
      y: ends.end.y + oy,
      angle: ends.end.angle,
    };
    if (kind === RelationshipKind.COMPOSITION) {
      drawDiamond(doc, endPos, relationRgb, 14, true);
    } else if (kind === RelationshipKind.AGGREGATION) {
      drawDiamond(doc, endPos, relationRgb, 14, false);
    } else if (kind === RelationshipKind.INHERITANCE) {
      drawInheritanceTriangle(doc, endPos, relationRgb, 14);
    }

    if (showMultiplicity && labelLayout?.anchors) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(MULTIPLICITY_FONT_SIZE);
      doc.setTextColor(...labelRgb);
      if (rel.startLabel && labelLayout.anchors.start) {
        doc.text(
          String(rel.startLabel),
          labelLayout.anchors.start.x + ox,
          labelLayout.anchors.start.y + oy,
          { align: "center", baseline: "middle" },
        );
      }
      if (rel.endLabel && labelLayout.anchors.end) {
        doc.text(
          String(rel.endLabel),
          labelLayout.anchors.end.x + ox,
          labelLayout.anchors.end.y + oy,
          { align: "center", baseline: "middle" },
        );
      }
    }
  }
}

function drawTable(doc, table, relatedFieldKeys, showComments, ox, oy) {
  const x = table.x + ox;
  const y = table.y + oy;
  const width = getTableWidth(table);
  const titleHeight = getTableTitleHeight(table.name, width);
  const visibleFields = getVisibleFields(table, relatedFieldKeys);
  const commentHeight = getCommentHeight(table.comment, width, showComments);
  const height = getTableHeight(table, showComments, relatedFieldKeys);

  const borderRgb = parseColor(tableBorderColor, [209, 183, 101]);
  const headerRgb = parseColor(tableHeaderTint, [253, 242, 208]);

  // Card background
  doc.setFillColor(255, 255, 255);
  doc.rect(x, y, width, height, "F");

  // Header tint (inset 1px for top card border, matching Table.jsx)
  doc.setFillColor(...headerRgb);
  doc.rect(x, y + 1, width, titleHeight, "F");

  // Header divider when fields exist
  if (visibleFields.length > 0) {
    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(1);
    doc.line(x, y + 1 + titleHeight, x + width, y + 1 + titleHeight);
  }

  // Table title (centered)
  const tableLabel = table.name?.trim()
    ? markdownToPlainText(table.name)
    : "(unnamed)";
  doc.setFont("helvetica", "bold");
  doc.setFontSize(tableTitleFontSize);
  doc.setTextColor(28, 28, 31);
  const titleMaxWidth = Math.max(48, width - 32);
  const titleLines = wrapTextLines(doc, tableLabel, titleMaxWidth, 8);
  const titleBlockHeight = titleLines.length * TITLE_LINE_HEIGHT;
  const titleStartY =
    y + 1 + (titleHeight - titleBlockHeight) / 2 + TITLE_LINE_HEIGHT / 2;
  titleLines.forEach((line, idx) => {
    doc.text(line, x + width / 2, titleStartY + idx * TITLE_LINE_HEIGHT, {
      align: "center",
      baseline: "middle",
    });
  });

  let cursorY = y + 1 + titleHeight;

  // Table comment
  if (table.comment && showComments) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(12);
    doc.setTextColor(82, 82, 91);
    const commentLines = wrapTextLines(
      doc,
      markdownToPlainText(table.comment),
      Math.max(24, width - 24),
      TABLE_COMMENT_MAX_LINES,
    );
    commentLines.forEach((line, idx) => {
      doc.text(line, x + 12, cursorY + 4 + idx * COMMENT_LINE_HEIGHT, {
        baseline: "top",
      });
    });
    cursorY += commentHeight;
  }

  // Fields
  for (const field of visibleFields) {
    const rowHeight = getFieldTextHeight(field.name, width, {
      primary: field.primary,
    });
    const fieldCommentHeight = getCommentHeight(
      field.comment,
      width,
      showComments,
      FIELD_COMMENT_INSET,
      FIELD_COMMENT_MAX_LINES,
    );

    const textLeft = x + 26;
    const rightChrome = field.primary ? 34 : 16;
    const maxTextWidth = Math.max(40, width - 26 - rightChrome);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(tableFieldFontSize);
    doc.setTextColor(39, 39, 42);
    const fieldLines = wrapTextLines(
      doc,
      markdownToPlainText(field.name ?? ""),
      maxTextWidth,
      80,
    );
    const textBlockHeight = fieldLines.length * FIELD_LINE_HEIGHT;
    const textStartY =
      cursorY + (rowHeight - textBlockHeight) / 2 + FIELD_LINE_HEIGHT / 2;
    fieldLines.forEach((line, idx) => {
      doc.text(line, textLeft, textStartY + idx * FIELD_LINE_HEIGHT, {
        baseline: "middle",
      });
    });

    if (field.primary) {
      drawPrimaryKeyIcon(doc, x + width - 18, cursorY + rowHeight / 2);
    }

    if (field.comment && showComments) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(12);
      doc.setTextColor(82, 82, 91);
      const commentLines = wrapTextLines(
        doc,
        markdownToPlainText(field.comment),
        Math.max(24, width - 36),
        FIELD_COMMENT_MAX_LINES,
      );
      commentLines.forEach((line, idx) => {
        doc.text(
          line,
          x + 24,
          cursorY + rowHeight + idx * COMMENT_LINE_HEIGHT,
          { baseline: "top" },
        );
      });
    }

    cursorY += rowHeight + fieldCommentHeight;
  }

  // Outer card border
  doc.setDrawColor(...borderRgb);
  doc.setLineWidth(1);
  doc.rect(x, y, width, height, "S");
}

function drawView(doc, view, tables, showComments, ox, oy) {
  const columns = resolveViewColumns(view, tables);
  const x = view.x + ox;
  const y = view.y + oy;
  const width = getViewWidth(view);
  const height = getViewHeight(view, columns, showComments);
  const stripColor = parseColor(view.color || "#64748b", [100, 116, 139]);

  // Card background
  doc.setFillColor(244, 244, 245);
  doc.roundedRect(x, y, width, height, 6, 6, "F");

  // Top color strip
  doc.setFillColor(...stripColor);
  doc.rect(x + 1, y + 1, width - 2, 10, "F");

  // Header title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(39, 39, 42);
  const viewTitle = truncateLine(doc, view.name ?? "", width - 24);
  doc.text(viewTitle, x + 12, y + 10 + 20, { baseline: "middle" });

  let cursorY = y + 50;
  if (view.comment && showComments) {
    const commentHeight = getCommentHeight(view.comment, width, showComments);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(12);
    doc.setTextColor(82, 82, 91);
    const commentLines = wrapTextLines(
      doc,
      view.comment,
      Math.max(24, width - 24),
      TABLE_COMMENT_MAX_LINES,
    );
    commentLines.forEach((line, idx) => {
      doc.text(line, x + 12, cursorY + idx * COMMENT_LINE_HEIGHT, {
        baseline: "top",
      });
    });
    cursorY += commentHeight;
  }

  doc.setDrawColor(156, 163, 175);
  doc.setLineWidth(1);
  if (columns.length > 0) {
    doc.line(x, cursorY, x + width, cursorY);
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(15);
  doc.setTextColor(39, 39, 42);
  columns.forEach((column, idx) => {
    const colText = truncateLine(doc, column.name ?? "", width - 24);
    doc.text(colText, x + 12, cursorY + tableFieldHeight / 2, {
      baseline: "middle",
    });
    cursorY += tableFieldHeight + 1;
    if (idx < columns.length - 1) {
      doc.line(x, cursorY, x + width, cursorY);
    }
  });

  // Dashed border
  doc.setDrawColor(161, 161, 170);
  doc.setLineWidth(2);
  doc.setLineDashPattern([5, 4], 0);
  doc.roundedRect(x, y, width, height, 6, 6, "S");
  doc.setLineDashPattern([], 0);
}

function drawNote(doc, note, ox, oy) {
  const x = note.x + ox;
  const y = note.y + oy;
  const w = note.width ?? noteWidth;
  const h = note.height ?? 80;
  const fillRgb = parseColor(note.color || defaultNoteTheme, [252, 247, 172]);
  const borderRgb = [168, 162, 158];

  // Note body with folded top-left corner
  doc.setFillColor(...fillRgb);
  doc.setDrawColor(...borderRgb);
  doc.setLineWidth(2);
  doc.setLineJoin("round");

  const bodyPoints = [
    [x + noteFold, y],
    [x + w - noteRadius, y],
    [x + w, y + noteRadius],
    [x + w, y + h - noteRadius],
    [x + w - noteRadius, y + h],
    [x + noteRadius, y + h],
    [x, y + h - noteRadius],
    [x, y + noteFold],
  ];
  drawPolygon(doc, bodyPoints, "FD");

  // Folded corner flap
  const foldPoints = [
    [x, y + noteFold],
    [x + noteFold, y + noteFold],
    [x + noteFold, y],
  ];
  drawPolygon(doc, foldPoints, "FD");

  // Note title in top fold strip
  if (note.title) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.setTextColor(17, 24, 39);
    const titleText = truncateLine(
      doc,
      note.title,
      Math.max(16, w - noteFold - 20),
    );
    doc.text(titleText, x + noteFold + 8, y + noteFold / 2, {
      baseline: "middle",
    });
  }

  // Note content
  if (note.content) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(14);
    doc.setTextColor(17, 24, 39);
    const contentLines = wrapTextLines(
      doc,
      note.content,
      Math.max(24, w - 24),
      200,
    );
    const lineHeight = 19;
    contentLines.forEach((line, idx) => {
      const lineY = y + noteFold + 8 + idx * lineHeight;
      if (lineY <= y + h - 4) {
        doc.text(line, x + 12, lineY, { baseline: "top" });
      }
    });
  }
}

/**
 * Generates a pure vector PDF of the full diagram (no rasterization).
 *
 * @param {{
 *   tables?: any[],
 *   relationships?: any[],
 *   notes?: any[],
 *   areas?: any[],
 *   views?: any[],
 *   showComments?: boolean,
 *   title?: string,
 * }} diagram
 * @returns {ArrayBuffer}
 */
export function exportDiagramToPdf({
  tables = [],
  relationships = [],
  notes = [],
  areas = [],
  views = [],
  showComments = true,
  title = "Diagram",
}) {
  const hiddenAreaIds = new Set(
    areas.filter((area) => area.hidden).map((area) => area.id),
  );
  const areaHiddenTableIds = new Set(
    tables
      .filter(
        (table) => table.areaId != null && hiddenAreaIds.has(table.areaId),
      )
      .map((table) => table.id),
  );
  const tableCountByArea = new Map();
  for (const table of tables) {
    if (table.areaId != null) {
      tableCountByArea.set(
        table.areaId,
        (tableCountByArea.get(table.areaId) ?? 0) + 1,
      );
    }
  }

  const relatedFieldKeysByTable = getRelatedFieldKeysByTable(relationships);
  const preparedRelationships = prepareRelationships({
    tables,
    relationships,
    relatedFieldKeysByTable,
    areaHiddenTableIds,
    showComments,
  });

  const { offsetX, offsetY, pageWidth, pageHeight } = computeDiagramBounds({
    areas,
    tables,
    views,
    notes,
    preparedRelationships,
    relatedFieldKeysByTable,
    areaHiddenTableIds,
    showComments,
  });

  const doc = new jsPDF({
    orientation: pageWidth >= pageHeight ? "landscape" : "portrait",
    unit: "pt",
    format: [pageWidth, pageHeight],
    compress: true,
  });

  doc.setProperties({
    title: title || "Diagram",
    creator: "DrawDB Local",
  });

  // Solid white canvas background
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, pageWidth, pageHeight, "F");

  // 1. Subject areas
  for (const area of areas) {
    drawArea(doc, area, tableCountByArea.get(area.id) ?? 0, offsetX, offsetY);
  }

  // 2. Relationships
  for (const item of preparedRelationships) {
    drawRelationship(doc, item, offsetX, offsetY);
  }

  // 3. Tables
  for (const table of tables) {
    if (table.hidden || areaHiddenTableIds.has(table.id)) continue;
    drawTable(
      doc,
      table,
      relatedFieldKeysByTable.get(table.id),
      showComments,
      offsetX,
      offsetY,
    );
  }

  // 4. Views
  for (const view of views) {
    if (view.hidden) continue;
    drawView(doc, view, tables, showComments, offsetX, offsetY);
  }

  // 5. Notes
  for (const note of notes) {
    drawNote(doc, note, offsetX, offsetY);
  }

  return doc.output("arraybuffer");
}
