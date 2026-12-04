import {
  getCommentHeight,
  getFieldOffsetY,
  getFieldTextHeight,
  getTableHeight,
  getTableTitleHeight,
  getTableWidth,
} from "./utils";
import { buildOrthogonalPath } from "./orthogonalPath";

/**
 * Generates an SVG path string to visually represent a relationship between two fields.
 *
 * @param {{
 *   startTable: { x: number, y: number, width?: number },
 *   endTable: { x: number, y: number, width?: number },
 *   startFieldIndex: number,
 *   endFieldIndex: number
 * }} r - Relationship data.
 * @param {number} zoom - Zoom level (used to scale vertical spacing).
 * @returns {string} SVG path "d" attribute string.
 */
export function calcPath(r, zoom = 1, showComments = true) {
  if (!r) {
    return "";
  }

  const startTableWidth = getTableWidth(r.startTable);
  const endTableWidth = getTableWidth(r.endTable);
  const startWidth = startTableWidth * zoom;
  const endWidth = endTableWidth * zoom;
  let x1 = r.startTable.x;
  let y1 =
    r.startTable.y +
    getFieldOffsetY(
      r.startTable.fields ?? [],
      r.startFieldIndex,
      startTableWidth,
      showComments,
    ) +
    getTableTitleHeight(r.startTable.name, startTableWidth) +
    getCommentHeight(r.startTable.comment, startTableWidth, showComments) +
    getFieldTextHeight(
      r.startTable.fields?.[r.startFieldIndex]?.name,
      startTableWidth,
      {
        primary: r.startTable.fields?.[r.startFieldIndex]?.primary,
      },
    ) /
      2;
  let x2 = r.endTable.x;
  let y2 =
    r.endTable.y +
    getFieldOffsetY(
      r.endTable.fields ?? [],
      r.endFieldIndex,
      endTableWidth,
      showComments,
    ) +
    getCommentHeight(r.endTable.comment, endTableWidth, showComments) +
    getTableTitleHeight(r.endTable.name, endTableWidth) +
    getFieldTextHeight(
      r.endTable.fields?.[r.endFieldIndex]?.name,
      endTableWidth,
      {
        primary: r.endTable.fields?.[r.endFieldIndex]?.primary,
      },
    ) /
      2;

  // Distance the line steps sideways when it has to wrap around a table.
  // Corners themselves are always sharp: the path only ever uses L segments.
  let detour = 10 * zoom;
  const midX = (x2 + x1 + startWidth) / 2;
  const endX = x2 + endWidth < x1 ? x2 + endWidth : x2;

  if (Math.abs(y1 - y2) <= 36 * zoom) {
    // A near-level run only needs a small step out, never a wide wrap.
    detour = Math.abs(y2 - y1) / 3;
  }

  if (y1 <= y2) {
    if (x1 + startWidth <= x2) {
      return buildOrthogonalPath([
        { x: x1 + startWidth, y: y1 },
        { x: midX, y: y1 },
        { x: midX, y: y2 },
        { x: endX, y: y2 },
      ]);
    } else if (x2 <= x1 + startWidth && x1 <= x2) {
      return buildOrthogonalPath([
        { x: x1 + startWidth, y: y1 },
        { x: x2 + endWidth + detour, y: y1 },
        { x: x2 + endWidth + detour, y: y2 },
        { x: x2 + endWidth, y: y2 },
      ]);
    } else if (x2 + endWidth >= x1 && x2 + endWidth <= x1 + startWidth) {
      return buildOrthogonalPath([
        { x: x1, y: y1 },
        { x: x2 - 2 * detour, y: y1 },
        { x: x2 - 2 * detour, y: y2 },
        { x: x2, y: y2 },
      ]);
    } else {
      return buildOrthogonalPath([
        { x: x1, y: y1 },
        { x: midX, y: y1 },
        { x: midX, y: y2 },
        { x: endX, y: y2 },
      ]);
    }
  } else {
    if (x1 + startWidth <= x2) {
      return buildOrthogonalPath([
        { x: x1 + startWidth, y: y1 },
        { x: midX, y: y1 },
        { x: midX, y: y2 },
        { x: endX, y: y2 },
      ]);
    } else if (x1 + startWidth >= x2 && x1 + startWidth <= x2 + endWidth) {
      return buildOrthogonalPath([
        { x: x1, y: y1 },
        { x: x1 - 3 * detour, y: y1 },
        { x: x1 - 3 * detour, y: y2 },
        { x: endX, y: y2 },
      ]);
    } else if (x1 >= x2 && x1 <= x2 + endWidth) {
      return buildOrthogonalPath([
        { x: x1 + startWidth, y: y1 },
        { x: x1 + startWidth + 2 * detour, y: y1 },
        { x: x1 + startWidth + 2 * detour, y: y2 },
        { x: x2 + endWidth, y: y2 },
      ]);
    } else {
      return buildOrthogonalPath([
        { x: x1, y: y1 },
        { x: midX, y: y1 },
        { x: midX, y: y2 },
        { x: endX, y: y2 },
      ]);
    }
  }
}

/**
 * Builds a "fork" path for a composite (multi-column) foreign key: a short
 * stub from every column on each table converges to a vertical collector,
 * the two collectors are joined by a single orthogonal trunk, and the trunk
 * forks back out to the columns on the other table.
 *
 * @param {{
 *   startTable: { x: number, y: number, width?: number, comment?: string, fields?: any[] },
 *   endTable: { x: number, y: number, width?: number, comment?: string, fields?: any[] },
 *   startFieldIndices: number[],
 *   endFieldIndices: number[],
 * }} r
 * @returns {{
 *   path: string,
 *   labelPoint: { x: number, y: number },
 *   startCardinality: { x: number, y: number },
 *   endCardinality: { x: number, y: number },
 *   startAnchors: { x: number, y: number }[],
 *   endAnchors: { x: number, y: number }[],
 * } | null}
 */
export function calcCompositePath(r, zoom = 1, showComments = true) {
  if (!r || !r.startFieldIndices?.length || !r.endFieldIndices?.length) {
    return null;
  }

  const startTableWidth = getTableWidth(r.startTable);
  const endTableWidth = getTableWidth(r.endTable);
  const startWidth = startTableWidth * zoom;
  const endWidth = endTableWidth * zoom;
  const anchorY = (table, index, tableWidth) =>
    table.y +
    getTableTitleHeight(table.name, tableWidth) +
    getCommentHeight(table.comment, tableWidth, showComments) +
    getFieldOffsetY(table.fields ?? [], index, tableWidth, showComments) +
    getFieldTextHeight(table.fields?.[index]?.name, tableWidth, {
      primary: table.fields?.[index]?.primary,
    }) /
      2;

  const startYs = r.startFieldIndices.map((i) =>
    anchorY(r.startTable, i, startTableWidth),
  );
  const endYs = r.endFieldIndices.map((i) =>
    anchorY(r.endTable, i, endTableWidth),
  );

  // Connect each table on the edge facing the other table.
  const startCenter = r.startTable.x + startWidth / 2;
  const endCenter = r.endTable.x + endWidth / 2;
  const startIsLeft = startCenter <= endCenter;
  const startX = startIsLeft ? r.startTable.x + startWidth : r.startTable.x;
  const endX = startIsLeft ? r.endTable.x : r.endTable.x + endWidth;
  const dir = startIsLeft ? 1 : -1;
  const fork = 24 * zoom;
  const mergeStartX = startX + dir * fork;
  const mergeEndX = endX - dir * fork;

  const minS = Math.min(...startYs);
  const maxS = Math.max(...startYs);
  const minE = Math.min(...endYs);
  const maxE = Math.max(...endYs);
  const trunkStartY = (minS + maxS) / 2;
  const trunkEndY = (minE + maxE) / 2;
  const midX = (mergeStartX + mergeEndX) / 2;

  // A column branch: horizontal stub from the table edge to the collector x,
  // a sharp right angle, then a vertical run down to the trunk level. Branches
  // overlap on the collector x, reading as a single fork that converges into
  // the trunk.
  const branch = (fromX, fromY, cornerX, toY) => {
    if (Math.abs(fromY - toY) < 0.5) {
      return buildOrthogonalPath([
        { x: fromX, y: fromY },
        { x: cornerX, y: toY },
      ]);
    }
    return buildOrthogonalPath([
      { x: fromX, y: fromY },
      { x: cornerX, y: fromY },
      { x: cornerX, y: toY },
    ]);
  };

  // The trunk: an orthogonal connector between the two collectors.
  const trunk = (sx, sy, ex, ey) => {
    if (Math.abs(sy - ey) < 0.5) {
      return buildOrthogonalPath([
        { x: sx, y: sy },
        { x: ex, y: ey },
      ]);
    }
    const mx = (sx + ex) / 2;
    return buildOrthogonalPath([
      { x: sx, y: sy },
      { x: mx, y: sy },
      { x: mx, y: ey },
      { x: ex, y: ey },
    ]);
  };

  const segs = [];
  // Each start column forks into the trunk.
  startYs.forEach((y) =>
    segs.push(branch(startX, y, mergeStartX, trunkStartY)),
  );
  // Single trunk between the two collectors.
  segs.push(trunk(mergeStartX, trunkStartY, mergeEndX, trunkEndY));
  // Each end column forks out of the trunk.
  endYs.forEach((y) => segs.push(branch(endX, y, mergeEndX, trunkEndY)));

  return {
    path: segs.join(" "),
    labelPoint: { x: midX, y: (trunkStartY + trunkEndY) / 2 },
    startCardinality: { x: mergeStartX, y: trunkStartY },
    endCardinality: { x: mergeEndX, y: trunkEndY },
    // Where each column branch meets its table edge. The router reserves these
    // so a single-column relationship does not start or end on the same stub.
    startAnchors: startYs.map((y) => ({ x: startX, y })),
    endAnchors: endYs.map((y) => ({ x: endX, y })),
  };
}

function tableRect(table, showComments) {
  return {
    x: table.x,
    y: table.y,
    width: getTableWidth(table),
    height: getTableHeight(table, showComments),
  };
}

const classClearance = 32;

function rectCenter(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/**
 * True when an axis-aligned segment cuts through the inside of a card. A
 * segment that only touches an edge (the stub leaving the source card) is not
 * a crossing.
 */
function segmentCrossesCard(from, to, card) {
  const inset = 0.5;
  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x, to.x);
  const minY = Math.min(from.y, to.y);
  const maxY = Math.max(from.y, to.y);
  return (
    maxX > card.x + inset &&
    minX < card.x + card.width - inset &&
    maxY > card.y + inset &&
    minY < card.y + card.height - inset
  );
}

function countCardCrossings(points, cards) {
  let crossings = 0;
  for (let i = 0; i < points.length - 1; i++) {
    for (const card of cards) {
      if (segmentCrossesCard(points[i], points[i + 1], card)) crossings++;
    }
  }
  return crossings;
}

function routeScore(points, cards) {
  let length = 0;
  for (let i = 0; i < points.length - 1; i++) {
    length +=
      Math.abs(points[i + 1].x - points[i].x) +
      Math.abs(points[i + 1].y - points[i].y);
  }
  return (
    countCardCrossings(points, cards) * 1e6 +
    length +
    Math.max(0, points.length - 2) * 40
  );
}

/**
 * Builds an orthogonal (right-angled) path between two tables.
 *
 * Class relationships do not reference columns, so they attach to the card
 * edges instead of a field row. The connector always enters the target
 * through its top edge and its last segment always runs straight down, so
 * composition diamonds and inheritance triangles sit above the target rather
 * than on its side. The entry point defaults to the middle of that edge; the
 * caller can move it along the edge so several class relationships into the
 * same card do not land on top of each other. The source leaves through
 * whichever edge gives the cleanest route: down from its bottom when the
 * target is below, up and over when it is not, and around a side when the
 * direct run would cut through a card.
 *
 * @param {{ x: number, y: number, width?: number, fields?: any[], comment?: string }} startTable
 * @param {typeof startTable} endTable
 * @param {boolean} showComments
 * @param {{
 *   entryX?: number,
 *   approachOffset?: number,
 *   approachClearance?: number,
 * }} options - `approachClearance` lengthens the final run down into the
 *   target card; `approachOffset` then staggers edges that enter together.
 * @returns {{ path: string, start: {x: number, y: number}, end: {x: number, y: number} }}
 */
export function calcClassPath(
  startTable,
  endTable,
  showComments = true,
  options = {},
) {
  const a = tableRect(startTable, showComments);
  const b = tableRect(endTable, showComments);
  const aCenter = rectCenter(a);
  const bCenter = rectCenter(b);

  // Every route ends here, approached from directly above. The caller can
  // move the entry point along the top edge so several class relationships
  // into the same card do not land on top of each other.
  const entry = { x: options.entryX ?? bCenter.x, y: b.y };
  const approachOffset = options.approachOffset ?? 0;
  const approachClearance = Math.max(
    classClearance,
    options.approachClearance ?? 0,
  );
  const approachY = b.y - approachClearance - approachOffset;
  // The "over the top" route needs the same reserved run into the target,
  // otherwise its final vertical segment is only the base clearance long and
  // a labeled end has no room for its gap.
  const overY = Math.min(
    Math.min(a.y, b.y) - classClearance - approachOffset,
    approachY,
  );
  const rightLane = Math.max(a.x + a.width, b.x + b.width) + classClearance;
  const leftLane = Math.min(a.x, b.x) - classClearance;
  const cards = [a, b];
  const candidates = [];

  // Down out of the source's bottom edge, when the target clears it.
  const gap = b.y - (a.y + a.height);
  if (gap >= 8) {
    const start = { x: aCenter.x, y: a.y + a.height };
    const channelY = Math.min(Math.max(approachY, start.y + 6), b.y - 6);
    if (Math.abs(start.x - entry.x) < 0.5) {
      candidates.push([start, entry]);
    } else {
      const midY = (start.y + channelY) / 2;
      candidates.push([
        start,
        { x: start.x, y: midY },
        { x: entry.x, y: midY },
        { x: entry.x, y: channelY },
        entry,
      ]);
    }
  }

  // Up out of the source's top edge, then over the top of both cards.
  {
    const start = { x: aCenter.x, y: a.y };
    candidates.push([
      start,
      { x: start.x, y: overY },
      { x: entry.x, y: overY },
      entry,
    ]);
  }

  // Around the right side of both cards.
  {
    const start = { x: a.x + a.width, y: aCenter.y };
    candidates.push([
      start,
      { x: rightLane, y: start.y },
      { x: rightLane, y: approachY },
      { x: entry.x, y: approachY },
      entry,
    ]);
  }

  // Around the left side of both cards.
  {
    const start = { x: a.x, y: aCenter.y };
    candidates.push([
      start,
      { x: leftLane, y: start.y },
      { x: leftLane, y: approachY },
      { x: entry.x, y: approachY },
      entry,
    ]);
  }

  // Same card: the route that leaves the top edge and comes straight back down
  // is a spike on one point. Keep the side loops, which leave the card and
  // re-enter through the top.
  const sameCard =
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
  const pool = sameCard
    ? candidates.filter((points) => {
        const start = points[0];
        return start.x === a.x || start.x === a.x + a.width;
      })
    : candidates;

  let best = pool[0];
  let bestScore = Infinity;
  for (const points of pool) {
    const score = routeScore(points, cards);
    if (score < bestScore) {
      best = points;
      bestScore = score;
    }
  }

  return {
    path: buildOrthogonalPath(best),
    start: best[0],
    end: entry,
  };
}
