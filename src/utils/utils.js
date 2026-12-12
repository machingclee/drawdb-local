import {
  tableFieldFontSize,
  tableFieldHeight,
  tableHeaderHeight,
  tableTitleFontSize,
  tableColorStripHeight,
  tableWidth as defaultTableWidth,
  minTableWidth,
  maxTableWidth,
} from "../data/constants";

export function dataURItoBlob(dataUrl) {
  const byteString = atob(dataUrl.split(",")[1]);
  const mimeString = dataUrl.split(",")[0].split(":")[1].split(";")[0];
  const arrayBuffer = new ArrayBuffer(byteString.length);
  const intArray = new Uint8Array(arrayBuffer);

  for (let i = 0; i < byteString.length; i++) {
    intArray[i] = byteString.charCodeAt(i);
  }

  return new Blob([intArray], { type: mimeString });
}

export function arrayIsEqual(arr1, arr2) {
  return JSON.stringify(arr1) === JSON.stringify(arr2);
}

export function strHasQuotes(str) {
  if (str.length < 2) return false;

  return (
    (str[0] === str[str.length - 1] && str[0] === "'") ||
    (str[0] === str[str.length - 1] && str[0] === '"') ||
    (str[0] === str[str.length - 1] && str[0] === "`")
  );
}

const keywords = [
  "NULL",
  "TRUE",
  "FALSE",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "CURRENT_TIMESTAMP",
  "LOCALTIME",
  "LOCALTIMESTAMP",
  "SYSDATE",
  "SYSTIMESTAMP",
];

export function isKeyword(str) {
  if (typeof str !== "string") return false;

  return keywords.includes(str.toUpperCase());
}

export function isFunction(str) {
  return /\w+\([^)]*\)$/.test(str);
}

const COMMENT_LINE_HEIGHT = 16;
const TABLE_COMMENT_MAX_LINES = 5;
const FIELD_COMMENT_MAX_LINES = 2;
const COMMENT_PADDING_X = 24;
const COMMENT_BORDERS = 4;
const COMMENT_PADDING_BOTTOM = 12;
const COMMENT_CACHE_LIMIT = 500;
const TABLE_COMMENT_INSET = COMMENT_BORDERS + COMMENT_PADDING_X;
const FIELD_COMMENT_INSET = TABLE_COMMENT_INSET + 12;
const TABLE_BORDER_WIDTH = 1;

const commentHeightCache = new Map();
const measureCtxByFont = new Map();

function getMeasureCtx(font) {
  let ctx = measureCtxByFont.get(font);
  if (ctx) return ctx;
  ctx = document.createElement("canvas").getContext("2d");
  ctx.font = font;
  measureCtxByFont.set(font, ctx);
  return ctx;
}

function measureFont(fontSize, weight = 400) {
  const bodyFont =
    window.getComputedStyle(document.body).fontFamily || "sans-serif";
  return `${weight} ${fontSize}px ${bodyFont}`;
}

function countWrappedLines(
  comment,
  contentWidth,
  maxLines,
  fontSize = 12,
  weight = 400,
) {
  const ctx = getMeasureCtx(measureFont(fontSize, weight));
  const spaceWidth = ctx.measureText(" ").width;
  const paragraphs = comment.split("\n");
  let lines = 0;

  for (const paragraph of paragraphs) {
    if (lines >= maxLines) break;
    if (!paragraph) {
      lines++;
      continue;
    }

    let lineWidth = 0;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const wordWidth = ctx.measureText(word).width;
      if (lineWidth > 0 && lineWidth + spaceWidth + wordWidth <= contentWidth) {
        lineWidth += spaceWidth + wordWidth;
        continue;
      }
      if (lineWidth > 0) {
        lines++;
        if (lines >= maxLines) break;
        lineWidth = 0;
      }

      // Scripts without spaces (e.g. CJK) produce "words" wider than the
      // whole content width; wrap those character by character instead of
      // counting them as a single line.
      if (wordWidth <= contentWidth) {
        lineWidth = wordWidth;
        continue;
      }
      for (const char of word) {
        const charWidth = ctx.measureText(char).width;
        if (lineWidth > 0 && lineWidth + charWidth > contentWidth) {
          lines++;
          if (lines >= maxLines) break;
          lineWidth = 0;
        }
        lineWidth += charWidth;
      }
      if (lines >= maxLines) break;
    }
    if (lineWidth > 0) lines++;
  }

  return Math.min(maxLines, Math.max(1, lines));
}

export function getCommentHeight(
  comment,
  containerWidth,
  showComments = true,
  inset = TABLE_COMMENT_INSET,
  maxLines = TABLE_COMMENT_MAX_LINES,
) {
  if (!comment || !showComments) return 0;

  const cacheKey = `${containerWidth}:${inset}:${maxLines}:${comment}`;
  const cached = commentHeightCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const contentWidth = containerWidth - inset;
  const lines =
    contentWidth <= 0 ? 1 : countWrappedLines(comment, contentWidth, maxLines);
  const height = lines * COMMENT_LINE_HEIGHT + COMMENT_PADDING_BOTTOM;

  if (commentHeightCache.size >= COMMENT_CACHE_LIMIT) {
    commentHeightCache.delete(commentHeightCache.keys().next().value);
  }
  commentHeightCache.set(cacheKey, height);
  return height;
}

// Room taken beside the name: card border, row padding, the relationship
// dot, and the note icon. A primary key adds its icon. Editing hides those
// controls, so the text uses the full row.
const FIELD_NAME_EDIT_CHROME = 24;
const FIELD_NAME_REST_CHROME = 104;
const FIELD_NAME_KEY_CHROME = 20;
const FIELD_NAME_LINE = 22;
const TITLE_LINE = 24;
const TITLE_CHROME = 96;

export function fieldNameContentWidth(
  containerWidth,
  { editing = false, primary = false } = {},
) {
  const chrome = editing
    ? FIELD_NAME_EDIT_CHROME
    : FIELD_NAME_REST_CHROME + (primary ? FIELD_NAME_KEY_CHROME : 0);
  return Math.max(48, containerWidth - chrome);
}

/** Height of wrapping text, never shorter than one table row or header. */
export function getWrappedBlockHeight(
  text,
  contentWidth,
  { fontSize, lineHeight, minHeight, weight = 400, maxLines = 80 } = {},
) {
  const lines = countWrappedLines(
    String(text ?? ""),
    Math.max(1, contentWidth),
    maxLines,
    fontSize,
    weight,
  );
  const pad = Math.max(0, minHeight - lineHeight);
  return Math.max(minHeight, lines * lineHeight + pad);
}

export function getFieldTextHeight(text, containerWidth, options = {}) {
  return getWrappedBlockHeight(
    text,
    fieldNameContentWidth(containerWidth, options),
    {
      fontSize: tableFieldFontSize,
      lineHeight: FIELD_NAME_LINE,
      minHeight: tableFieldHeight,
    },
  );
}

export function getTableTitleHeight(name, containerWidth) {
  return getWrappedBlockHeight(
    name || " ",
    Math.max(48, containerWidth - TITLE_CHROME),
    {
      fontSize: tableTitleFontSize,
      lineHeight: TITLE_LINE,
      minHeight: tableHeaderHeight,
      weight: 700,
      maxLines: 8,
    },
  );
}

export function getFieldHeight(field, containerWidth, showComments = true) {
  return (
    getFieldTextHeight(field?.name, containerWidth, {
      primary: field?.primary,
    }) +
    getCommentHeight(
      field?.comment,
      containerWidth,
      showComments,
      FIELD_COMMENT_INSET,
      FIELD_COMMENT_MAX_LINES,
    )
  );
}

export function clampTableWidth(width) {
  return Math.min(maxTableWidth, Math.max(minTableWidth, Math.round(width)));
}

export function getTableWidth(table) {
  const width = table?.width;
  return typeof width === "number" && width > 0 ? width : defaultTableWidth;
}

export function getRelationshipFields(relationship) {
  if (Array.isArray(relationship?.fields) && relationship.fields.length > 0) {
    return relationship.fields;
  }
  return [
    {
      startFieldId: relationship?.startFieldId,
      endFieldId: relationship?.endFieldId,
    },
  ];
}

export function getRelatedFieldKeysByTable(relationships = []) {
  const byTable = new Map();
  const add = (tableId, key) => {
    let keys = byTable.get(tableId);
    if (!keys) {
      keys = new Set();
      byTable.set(tableId, keys);
    }
    keys.add(key);
  };
  for (const relationship of relationships) {
    // Class relationships are drawn between cards, not between columns.
    if (relationship.kind && relationship.kind !== "fk") continue;
    for (const pair of getRelationshipFields(relationship)) {
      add(relationship.startTableId, pair.startFieldId);
      add(relationship.endTableId, pair.endFieldId);
    }
  }
  return byTable;
}

export function getVisibleFieldEntries(table, relatedFieldKeys) {
  const fields = table.fields ?? [];

  return fields.reduce((entries, field, index) => {
    if (
      !table.collapsed ||
      relatedFieldKeys?.has(field.id) ||
      relatedFieldKeys?.has(index)
    ) {
      entries.push({ field, originalIndex: index });
    }
    return entries;
  }, []);
}

export function getVisibleFields(table, relatedFieldKeys) {
  return getVisibleFieldEntries(table, relatedFieldKeys).map(
    ({ field }) => field,
  );
}

export function getFieldsTotalHeight(
  fields,
  containerWidth,
  showComments = true,
) {
  let total = 0;
  for (const f of fields) {
    total += getFieldHeight(f, containerWidth, showComments);
  }
  return total;
}

export function getFieldOffsetY(
  fields,
  fieldIndex,
  containerWidth,
  showComments = true,
) {
  let total = 0;
  const limit = Math.min(fieldIndex, fields.length);
  for (let i = 0; i < limit; i++) {
    total += getFieldHeight(fields[i], containerWidth, showComments);
  }
  return total;
}

export function getFieldCenterOffsetY(
  table,
  fieldIndex,
  showComments = true,
  fields = table?.fields ?? [],
) {
  const width = getTableWidth(table);
  const index = Math.max(0, fieldIndex);
  return (
    TABLE_BORDER_WIDTH +
    getTableTitleHeight(table?.name, width) +
    tableColorStripHeight +
    getCommentHeight(table?.comment, width, showComments) +
    getFieldOffsetY(fields, index, width, showComments) +
    getFieldTextHeight(fields[index]?.name, width, {
      primary: fields[index]?.primary,
    }) /
      2
  );
}

export function getTableHeight(table, showComments = true, relatedFieldKeys) {
  const width = getTableWidth(table);
  const visibleFields = getVisibleFields(table, relatedFieldKeys);

  return (
    TABLE_BORDER_WIDTH * 2 +
    getFieldsTotalHeight(visibleFields, width, showComments) +
    getTableTitleHeight(table.name, width) +
    tableColorStripHeight +
    getCommentHeight(table.comment, width, showComments)
  );
}

/**
 * Returns the center of a table in diagram space, which is the value the
 * canvas pan has to be set to for the table to appear in the middle of the
 * screen.
 */
export function getTableCenter(table, showComments = true) {
  return {
    x: table.x + getTableWidth(table) / 2,
    y: table.y + getTableHeight(table, showComments) / 2,
  };
}

/**
 * Picks black or white for text drawn on top of the given colour, so a table
 * header stays readable whatever colour the user picked.
 */
export function getReadableTextColor(color) {
  const hex = String(color ?? "").replace("#", "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  const value = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(value)) return "#ffffff";
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? "#1c1c1f" : "#ffffff";
}

/**
 * Mixes a hex colour with white, returning an opaque pastel. Using a solid
 * colour (instead of an alpha tint) keeps the hue readable on top of the card
 * background in every webview.
 */
export function tintColor(color, ratio = 0.3) {
  const hex = String(color ?? "").replace("#", "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex;
  const value = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(value)) return "#f2f4f5";
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const mix = (c) => Math.round(c * ratio + 255 * (1 - ratio));
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}
