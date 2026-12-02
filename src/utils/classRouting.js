import { isClassRelationship } from "../data/constants";
import { MULTIPLICITY_END_CLEARANCE } from "./multiplicityLayout";
import { buildOrthogonalPath } from "./orthogonalPath";
import { getTableHeight, getTableWidth } from "./utils";
import {
  MIN_SEPARATION,
  addSegments,
  countSegmentCrossings,
  countSegmentOverlaps,
  findFreeLane,
  findFreeRow,
  segmentCrossesRect,
  segmentsOfPoints,
} from "./routeChannels";

// Keep entry markers away from the rounded corners of the card.
const ENTRY_PADDING = 26;
// Preferred distance between two class connectors entering the same card.
const ENTRY_SPACING = 34;
// Keep source stubs away from the corners as well.
const PORT_PADDING = 26;
// Preferred distance between two class connectors leaving the same card side.
const PORT_SPACING = 22;
// How far a source port may step along its side to dodge another connector.
const PORT_NUDGE = 16;
// The last vertical run into the target card keeps the marker clear of it.
const APPROACH_CLEARANCE = 32;
// Nothing but the approach itself may sit closer to the target than this.
const MIN_APPROACH = 24;
const ROW_STEP = 12;
const LANE_STEP = 12;

const CARD_CROSSING_WEIGHT = 1e7;
const OVERLAP_WEIGHT = 1e6;
const CROSSING_WEIGHT = 120;
const BEND_WEIGHT = 40;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function tableRect(table, showComments, relatedFieldKeys) {
  return {
    x: table.x,
    y: table.y,
    width: getTableWidth(table),
    height: getTableHeight(table, showComments, relatedFieldKeys),
  };
}

function centerOf(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/**
 * Where a class connector attaches to a card edge. Top and bottom ports are
 * described by their x, left and right ports by their y.
 */
function portPoint(rect, side, value) {
  if (side === "top") return { x: value, y: rect.y };
  if (side === "bottom") return { x: value, y: rect.y + rect.height };
  if (side === "left") return { x: rect.x, y: value };
  return { x: rect.x + rect.width, y: value };
}

function clampPort(rect, side, value) {
  if (side === "top" || side === "bottom") {
    return clamp(
      value,
      rect.x + Math.min(PORT_PADDING, rect.width / 4),
      rect.x + rect.width - Math.min(PORT_PADDING, rect.width / 4),
    );
  }
  return clamp(
    value,
    rect.y + Math.min(PORT_PADDING, rect.height / 4),
    rect.y + rect.height - Math.min(PORT_PADDING, rect.height / 4),
  );
}

/**
 * Spreads the connectors entering one card along its top edge, so no two
 * markers and no two final vertical runs land on each other. Sources on the
 * left take the left entries, sources on the right the right entries.
 */
function assignTargetEntries(items) {
  const groups = new Map();
  for (const item of items) {
    if (!groups.has(item.endTableId)) groups.set(item.endTableId, []);
    groups.get(item.endTableId).push(item);
  }

  for (const group of groups.values()) {
    const target = group[0].b;
    const center = target.x + target.width / 2;
    const byHeightBelowFirst = (a, b) =>
      b.sourceCenter.y - a.sourceCenter.y ||
      a.sourceCenter.x - b.sourceCenter.x ||
      String(a.id).localeCompare(String(b.id));
    const byHeightAboveFirst = (a, b) =>
      a.sourceCenter.y - b.sourceCenter.y ||
      b.sourceCenter.x - a.sourceCenter.x ||
      String(a.id).localeCompare(String(b.id));

    const ordered = [
      ...group
        .filter((item) => item.sourceCenter.x <= center)
        .sort(byHeightBelowFirst),
      ...group
        .filter((item) => item.sourceCenter.x > center)
        .sort(byHeightAboveFirst),
    ];

    const count = ordered.length;
    const padding = Math.min(ENTRY_PADDING, Math.max(8, target.width / 4));
    const min = target.x + padding;
    const max = target.x + target.width - padding;
    const available = Math.max(0, max - min);
    const spacing =
      count > 1 ? Math.min(ENTRY_SPACING, available / (count - 1)) : 0;

    ordered.forEach((item, index) => {
      item.entryX =
        count === 1 ? center : center + spacing * (index - (count - 1) / 2);
      item.entryX = clamp(item.entryX, min, max);
    });
  }
}

/**
 * Gives every class connector its own place on the card sides it may leave
 * from. A shared side centre would draw all of them along one stub, which is
 * the overlap this router has to avoid.
 */
function assignSourcePorts(items) {
  for (const side of ["top", "bottom", "left", "right"]) {
    const horizontal = side === "top" || side === "bottom";
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.startTableId)) groups.set(item.startTableId, []);
      groups.get(item.startTableId).push(item);
    }

    for (const group of groups.values()) {
      const source = group[0].a;
      const along = (item) =>
        horizontal ? item.targetCenter.x : item.targetCenter.y;
      group.sort(
        (a, b) =>
          along(a) - along(b) || String(a.id).localeCompare(String(b.id)),
      );

      const center = horizontal
        ? source.x + source.width / 2
        : source.y + source.height / 2;
      const padding = Math.min(
        PORT_PADDING,
        Math.max(8, (horizontal ? source.width : source.height) / 4),
      );
      const min = (horizontal ? source.x : source.y) + padding;
      const max =
        (horizontal ? source.x + source.width : source.y + source.height) -
        padding;
      const available = Math.max(0, max - min);
      const spacing =
        group.length > 1
          ? Math.min(PORT_SPACING, available / (group.length - 1))
          : 0;

      group.forEach((item, index) => {
        item.ports[side] =
          group.length === 1
            ? center
            : center + spacing * (index - (group.length - 1) / 2);
        item.ports[side] = clamp(item.ports[side], min, max);
      });
    }
  }
}

function approachRow(item, occupancy, clearance, span) {
  // `clearance` is the preferred run into the card. When a card sits right
  // above the target there may not be room for it, and a shorter run is far
  // better than routing over that card, so the hard limit stays small.
  const maxRow = item.b.y - MIN_APPROACH;
  const preferred = Math.min(item.a.y, item.b.y) - clearance;
  return findFreeRow(occupancy, {
    preferred,
    direction: -1,
    max: maxRow,
    low: span.low,
    high: span.high,
    separation: MIN_SEPARATION,
    step: ROW_STEP,
  });
}

/** Down out of the source's bottom edge, when the target clears it. */
function downRoute(item, portValue, occupancy, clearance) {
  const startY = item.a.y + item.a.height;
  const maxRow = item.b.y - MIN_APPROACH;
  if (maxRow <= startY + 8) return null;

  const low = Math.min(portValue, item.entryX);
  const high = Math.max(portValue, item.entryX);
  const preferred = clamp(item.b.y - clearance, startY + 24, maxRow);
  const row = findFreeRow(occupancy, {
    preferred,
    direction: 1,
    min: startY + 8,
    max: maxRow,
    low,
    high,
    separation: MIN_SEPARATION,
    step: ROW_STEP,
  });

  return [
    { x: portValue, y: startY },
    { x: portValue, y: row },
    { x: item.entryX, y: row },
    { x: item.entryX, y: item.b.y },
  ];
}

/** Up out of the source's top edge, then over the top of both cards. */
function overRoute(item, portValue, occupancy, clearance) {
  const span = {
    low: Math.min(portValue, item.entryX),
    high: Math.max(portValue, item.entryX),
  };
  const row = approachRow(item, occupancy, clearance, span);
  return [
    { x: portValue, y: item.a.y },
    { x: portValue, y: row },
    { x: item.entryX, y: row },
    { x: item.entryX, y: item.b.y },
  ];
}

/**
 * A class relationship whose two ends are the same card. The line leaves a
 * side and comes back down through the top, so the diamond or triangle still
 * sits above the card instead of the path doubling back on one point.
 */
function selfLoopRoute(item, side, portValue, occupancy, clearance) {
  const { a, entryX } = item;
  const start = portPoint(a, side, portValue);
  const outward = side === "right" ? 1 : -1;
  const cardEdge = side === "right" ? a.x + a.width : a.x;
  const preferredLane = cardEdge + outward * APPROACH_CLEARANCE;
  const laneBound = cardEdge + outward * 16;
  const minLane = side === "right" ? laneBound : -Infinity;
  const maxLane = side === "right" ? Infinity : laneBound;
  // The last run has to stay at least `clearance` long. Searching only upward
  // from that row keeps the marker off the corner when the nearest row is taken.
  const preferredRow = a.y - clearance;

  const laneFor = (someRow) =>
    findFreeLane(occupancy, {
      preferred: preferredLane,
      direction: outward,
      min: minLane,
      max: maxLane,
      low: Math.min(start.y, someRow),
      high: Math.max(start.y, someRow),
      separation: MIN_SEPARATION,
      step: LANE_STEP,
    });

  let lane = laneFor(preferredRow);
  const row = findFreeRow(occupancy, {
    preferred: preferredRow,
    direction: -1,
    max: preferredRow,
    low: Math.min(entryX, lane),
    high: Math.max(entryX, lane),
    separation: MIN_SEPARATION,
    step: ROW_STEP,
  });
  lane = laneFor(row);

  return [
    start,
    { x: lane, y: start.y },
    { x: lane, y: row },
    { x: entryX, y: row },
    { x: entryX, y: a.y },
  ];
}

/** Around the right or left side of both cards, then down into the top edge. */
function sideRoute(item, side, portValue, occupancy, clearance) {
  const { a, b, entryX } = item;
  const start = portPoint(a, side, portValue);
  const outward = side === "right" ? 1 : -1;
  const cardEdge =
    side === "right"
      ? Math.max(a.x + a.width, b.x + b.width)
      : Math.min(a.x, b.x);
  const preferredLane = cardEdge + outward * APPROACH_CLEARANCE;
  // Lanes stay outside both cards; the bound makes sure of it.
  const laneBound = cardEdge + outward * 16;
  const minLane = side === "right" ? laneBound : -Infinity;
  const maxLane = side === "right" ? Infinity : laneBound;
  const span = {
    low: Math.min(entryX, preferredLane),
    high: Math.max(entryX, preferredLane),
  };

  const maxRow = b.y - MIN_APPROACH;
  let row = approachRow(item, occupancy, clearance, span);
  const laneFor = (someRow) =>
    findFreeLane(occupancy, {
      preferred: preferredLane,
      direction: outward,
      min: minLane,
      max: maxLane,
      low: Math.min(start.y, someRow),
      high: Math.max(start.y, someRow),
      separation: MIN_SEPARATION,
      step: LANE_STEP,
    });

  let lane = laneFor(row);

  // The row was reserved with the nearest possible lane; widen the check to
  // the lane that was actually found and re-reserve if that moved it.
  const refined = findFreeRow(occupancy, {
    preferred: row,
    direction: -1,
    max: maxRow,
    low: Math.min(entryX, lane),
    high: Math.max(entryX, lane),
    separation: MIN_SEPARATION,
    step: ROW_STEP,
  });
  if (Math.abs(refined - row) > 0.5) {
    row = refined;
    lane = laneFor(row);
  }

  return [
    start,
    { x: lane, y: start.y },
    { x: lane, y: row },
    { x: entryX, y: row },
    { x: entryX, y: b.y },
  ];
}

function scoreRoute(points, cards, occupancy) {
  const segments = segmentsOfPoints(points);
  let cardCrossings = 0;
  let overlaps = 0;
  let crossings = 0;
  let length = 0;

  for (const segment of segments) {
    length +=
      Math.abs(segment.x2 - segment.x1) + Math.abs(segment.y2 - segment.y1);
    for (const card of cards) {
      if (segmentCrossesRect(segment, card)) cardCrossings++;
    }
    overlaps += countSegmentOverlaps(segment, occupancy);
    crossings += countSegmentCrossings(segment, occupancy);
  }

  return (
    cardCrossings * CARD_CROSSING_WEIGHT +
    overlaps * OVERLAP_WEIGHT +
    Math.min(crossings, 12) * CROSSING_WEIGHT +
    length +
    Math.max(0, points.length - 2) * BEND_WEIGHT
  );
}

const PATTERNS = [
  ["down", "bottom"],
  ["over", "top"],
  ["right", "right"],
  ["left", "left"],
];
const NUDGES = [0, -1, 1, -2, 2];

function chooseRoute(item, occupancy, cards) {
  const clearance = Math.max(
    APPROACH_CLEARANCE,
    item.hasEndLabel ? MULTIPLICITY_END_CLEARANCE : 0,
  );

  // A self-reference has no second card to route toward. The short "over the
  // top" pattern would leave and re-enter at the same point, so only a side
  // loop is offered, and the clearer of the two sides is kept.
  if (item.startTableId === item.endTableId) {
    let loop = null;
    let loopScore = Infinity;
    for (const side of ["right", "left"]) {
      for (const nudge of NUDGES) {
        const portValue = clampPort(
          item.a,
          side,
          item.ports[side] + nudge * PORT_NUDGE,
        );
        const points = selfLoopRoute(
          item,
          side,
          portValue,
          occupancy,
          clearance,
        );
        const score = scoreRoute(points, cards, occupancy);
        if (score < loopScore) {
          loopScore = score;
          loop = points;
        }
      }
    }
    return (
      loop ??
      selfLoopRoute(item, "right", item.ports.right, occupancy, clearance)
    );
  }

  const builders = { down: downRoute, over: overRoute };
  let best = null;
  let bestScore = Infinity;

  for (const [pattern, side] of PATTERNS) {
    for (const nudge of NUDGES) {
      const portValue = clampPort(
        item.a,
        side,
        item.ports[side] + nudge * PORT_NUDGE,
      );
      const points =
        pattern === "down" || pattern === "over"
          ? builders[pattern](item, portValue, occupancy, clearance)
          : sideRoute(item, side, portValue, occupancy, clearance);
      if (!points) continue;

      const score = scoreRoute(points, cards, occupancy);
      if (score < bestScore) {
        bestScore = score;
        best = points;
      }
    }
  }

  return best ?? overRoute(item, item.ports.top, occupancy, clearance);
}

/**
 * Routes every class relationship in the diagram.
 *
 * Class edges do not point at a field row, so several of them can legitimately
 * refer to the same card. They get their own entry point along the target's top
 * edge, their own starting point on the source card, and their own channels for
 * the approach and the side lane. Every channel is taken from the shared
 * occupancy map, so a class connector also keeps clear of foreign-key lines and
 * of the other class connectors.
 *
 * @param {{
 *   tables: any[],
 *   relationships: any[],
 *   relatedFieldKeysByTable?: Map<number|string, Set<number|string>>,
 *   showComments?: boolean,
 *   occupancy?: object,
 * }} params
 * @returns {Map<string, { path: string, points: {x: number, y: number}[], start: {x: number, y: number}, end: {x: number, y: number} }>}
 */
export function routeClassRelationships({
  tables,
  relationships,
  relatedFieldKeysByTable,
  showComments = true,
  occupancy,
}) {
  const routes = new Map();
  if (!tables?.length || !relationships?.length) return routes;

  const tablesById = new Map(tables.map((table) => [table.id, table]));
  const items = [];

  for (const relationship of relationships) {
    if (!isClassRelationship(relationship)) continue;

    const startTable = tablesById.get(relationship.startTableId);
    const endTable = tablesById.get(relationship.endTableId);
    if (!startTable || !endTable || startTable.hidden || endTable.hidden) {
      continue;
    }

    const a = tableRect(
      startTable,
      showComments,
      relatedFieldKeysByTable?.get(startTable.id),
    );
    const b = tableRect(
      endTable,
      showComments,
      relatedFieldKeysByTable?.get(endTable.id),
    );

    items.push({
      id: relationship.id,
      a,
      b,
      startTableId: startTable.id,
      endTableId: endTable.id,
      sourceCenter: centerOf(a),
      targetCenter: centerOf(b),
      hasEndLabel: Boolean(relationship.endLabel),
      entryX: b.x + b.width / 2,
      ports: {},
    });
  }

  if (!items.length) return routes;

  assignTargetEntries(items);
  assignSourcePorts(items);

  const cards = occupancy.rects;
  const ordered = [...items].sort(
    (a, b) =>
      a.b.y - b.b.y ||
      a.b.x - b.b.x ||
      a.a.y - b.a.y ||
      a.a.x - b.a.x ||
      String(a.id).localeCompare(String(b.id)),
  );

  for (const item of ordered) {
    const points = chooseRoute(item, occupancy, cards);
    routes.set(item.id, {
      path: buildOrthogonalPath(points),
      points,
      start: points[0],
      end: points[points.length - 1],
    });
    addSegments(occupancy, segmentsOfPoints(points), item.id);
  }

  return routes;
}
