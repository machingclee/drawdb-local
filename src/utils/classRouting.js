import { isClassRelationship } from "../data/constants";
import {
  MULTIPLICITY_END_CLEARANCE,
  multiplicityLabelBoxes,
  multiplicityLabelsClash,
  multiplicityLabelWidth,
  outgoingStubLength,
  parallelLabelSpacing,
  verticalStubForStartLabel,
} from "./multiplicityLayout";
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

// Keep entry markers away from the rounded corners of the card. When a side
// cannot hold the multiplicity labels at this inset, the markers move in to
// CORNER_INSET before the gaps between them are allowed to shrink.
const ENTRY_PADDING = 26;
const CORNER_INSET = 14;
// Distance kept between two class connectors that carry no multiplicity text.
// Labelled ends are spread further, from the width of the text.
const ENTRY_SPACING = 34;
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
// A start label drawn on top of an end label is as bad as two strokes sharing
// a run, and worse than a longer path that keeps the text apart.
const LABEL_CLASH_WEIGHT = 1e6;
const CROSSING_WEIGHT = 120;
const BEND_WEIGHT = 40;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function labelFontFamily() {
  if (typeof document === "undefined") return "";
  return getComputedStyle(document.body).fontFamily || "";
}

// The text on a vertical run sticks out to the side, so the gap is the label
// width. On a horizontal run the text lies along the line and the gap is the
// label height.
function labelAcross(side) {
  return side === "left" || side === "right" ? "height" : "width";
}

function endpointGap(widthA, widthB, across, bare) {
  return Math.max(bare, parallelLabelSpacing(widthA, widthB, across));
}

function gapsBetween(widths, across, bare) {
  const gaps = [];
  for (let index = 1; index < widths.length; index++) {
    gaps.push(endpointGap(widths[index - 1], widths[index], across, bare));
  }
  return gaps;
}

/**
 * Places `count` attachment points on one edge, centred as a group.
 * Gaps shrink only once the edge, including the tighter corner inset, cannot
 * hold them. Returns one coordinate per point, in order.
 */
function spreadOnEdge(origin, length, gaps) {
  const count = gaps.length + 1;
  const center = origin + length / 2;
  const comfort = Math.min(ENTRY_PADDING, Math.max(8, length / 4));
  let span = gaps.reduce((sum, gap) => sum + gap, 0);
  let inset = comfort;
  if (span > length - comfort * 2) inset = Math.min(comfort, CORNER_INSET);

  const edgeMin = origin + inset;
  const edgeMax = origin + length - inset;
  const available = Math.max(0, edgeMax - edgeMin);
  let used = gaps;
  if (span > available && span > 0) {
    const scale = available / span;
    used = gaps.map((gap) => gap * scale);
    span = available;
  }

  let cursor = center - span / 2;
  if (cursor < edgeMin) cursor = edgeMin;
  if (cursor + span > edgeMax) cursor = Math.max(edgeMin, edgeMax - span);

  const values = [];
  for (let index = 0; index < count; index++) {
    values.push(cursor);
    if (index < used.length) cursor += used[index];
  }
  return {
    values,
    min: edgeMin,
    max: edgeMax,
  };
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

/**
 * True when `value` keeps this connector's multiplicity label clear of the
 * other class connectors on the same card side. Nudging may slide a port to
 * dodge another line, but not onto its neighbour's label.
 */
function portKeepsLabels(item, side, value, items) {
  const across = labelAcross(side);
  for (const other of items) {
    if (other === item || other.startTableId !== item.startTableId) continue;
    let reserved = null;
    if (other.chosen) {
      if (other.chosen.side === side) reserved = other.chosen.value;
    } else {
      reserved = other.ports[side];
    }
    if (reserved == null || other.ports[side] == null) continue;
    const needed = endpointGap(
      item.startLabelWidth,
      other.startLabelWidth,
      across,
      PORT_SPACING,
    );
    const limit = Math.min(
      needed,
      Math.abs(item.ports[side] - other.ports[side]),
    );
    if (Math.abs(value - reserved) < limit - 0.5) return false;
  }
  return true;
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

    const placed = spreadOnEdge(
      target.x,
      target.width,
      gapsBetween(
        ordered.map((item) => item.endLabelWidth),
        "width",
        ENTRY_SPACING,
      ),
    );

    ordered.forEach((item, index) => {
      item.entryX = placed.values[index];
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

      const origin = horizontal ? source.x : source.y;
      const length = horizontal ? source.width : source.height;
      const placed = spreadOnEdge(
        origin,
        length,
        gapsBetween(
          group.map((item) => item.startLabelWidth),
          labelAcross(side),
          PORT_SPACING,
        ),
      );

      group.forEach((item, index) => {
        item.ports[side] = placed.values[index];
        item.edgeBounds[side] = { min: placed.min, max: placed.max };
      });
    }
  }
}

function approachRow(item, occupancy, clearance, span, aboveSource = false) {
  // `clearance` is the preferred run into the card. When a card sits right
  // above the target there may not be room for it, and a shorter run is far
  // better than routing over that card, so the hard limit stays small.
  // Leaving the source upward, the run also has to reach the start label so
  // the text stays beside that vertical line.
  const labelStub = aboveSource
    ? verticalStubForStartLabel(item.startLabelWidth)
    : 0;
  const maxRow = Math.min(
    item.b.y - MIN_APPROACH,
    labelStub > 0 ? item.a.y - labelStub : Infinity,
  );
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
  // Keep the start label on this vertical run when the two cards leave room
  // for it. When they do not, the label continues onto the horizontal row, so
  // that row has to clear the text height of a neighbour.
  const labelStub = verticalStubForStartLabel(item.startLabelWidth);
  const stubFits = !labelStub || maxRow >= startY + labelStub;
  const preferred = clamp(
    item.b.y - clearance,
    startY + (stubFits && labelStub ? labelStub : 24),
    maxRow,
  );
  const row = findFreeRow(occupancy, {
    preferred,
    direction: 1,
    min: stubFits && labelStub ? startY + labelStub : startY + 8,
    max: maxRow,
    low,
    high,
    separation: stubFits
      ? MIN_SEPARATION
      : Math.max(
          MIN_SEPARATION,
          parallelLabelSpacing(
            item.startLabelWidth,
            item.startLabelWidth,
            "height",
          ),
        ),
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
  const row = approachRow(item, occupancy, clearance, span, true);
  return [
    { x: portValue, y: item.a.y },
    { x: portValue, y: row },
    { x: item.entryX, y: row },
    { x: item.entryX, y: item.b.y },
  ];
}

/**
 * The vertical lane beside a card. With a start label the lane stays far
 * enough out that the whole label fits on the horizontal stub, where the port
 * spacing keeps it clear of the next connector. Without one, the lane only has
 * to clear the card.
 */
function sideLane(cardEdge, outward, stub) {
  const reach = Math.max(APPROACH_CLEARANCE, stub || 0);
  const bound = stub ? reach : 16;
  const laneBound = cardEdge + outward * bound;
  return {
    preferredLane: cardEdge + outward * reach,
    minLane: outward > 0 ? laneBound : -Infinity,
    maxLane: outward > 0 ? Infinity : laneBound,
  };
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
  const { preferredLane, minLane, maxLane } = sideLane(
    cardEdge,
    outward,
    item.startStub,
  );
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
  // Lanes stay outside both cards. A labelled stub pushes the lane out far
  // enough that the multiplicity stays on the horizontal run.
  const { preferredLane, minLane, maxLane } = sideLane(
    cardEdge,
    outward,
    item.startStub,
  );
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

function entryBounds(item) {
  const length = item.b.width;
  const comfort = Math.min(ENTRY_PADDING, Math.max(8, length / 4));
  const inset = Math.min(comfort, CORNER_INSET);
  return {
    min: item.b.x + inset,
    max: item.b.x + item.b.width - inset,
  };
}

function entryKeepsLabels(item, entryX, items) {
  for (const other of items) {
    if (other === item || other.endTableId !== item.endTableId) continue;
    const reserved = other.chosenEntry ?? other.entryX;
    if (reserved == null) continue;
    const limit = Math.min(
      endpointGap(
        item.endLabelWidth,
        other.endLabelWidth,
        "width",
        ENTRY_SPACING,
      ),
      Math.abs(item.entryX - other.entryX),
    );
    if (Math.abs(entryX - reserved) < limit - 0.5) return false;
  }
  return true;
}

function labelNeed(item, placed, across) {
  const widths = [
    item.startLabelWidth,
    item.endLabelWidth,
    ...placed.map((box) => box.width),
  ];
  let need = 0;
  for (const width of widths) {
    need = Math.max(
      need,
      parallelLabelSpacing(item.startLabelWidth, width, across),
      parallelLabelSpacing(item.endLabelWidth, width, across),
    );
  }
  return need;
}

function axisCandidates(base, bounds, avoid, needed) {
  const raw = [base];
  for (const nudge of NUDGES) raw.push(base + nudge * PORT_NUDGE);
  if (needed > 0) {
    for (const value of avoid) {
      if (!Number.isFinite(value)) continue;
      raw.push(value + needed, value - needed);
    }
  }
  const unique = [];
  for (const value of raw) {
    if (!Number.isFinite(value)) continue;
    const clamped = clamp(value, bounds.min, bounds.max);
    if (unique.every((kept) => Math.abs(kept - clamped) > 0.5)) {
      unique.push(clamped);
    }
  }
  unique.sort((a, b) => Math.abs(a - base) - Math.abs(b - base));
  return unique.slice(0, 12);
}

function labelClashPenalty(points, item, placed) {
  const boxes = multiplicityLabelBoxes(points, {
    kind: item.kind,
    startWidth: item.startLabelWidth,
    endWidth: item.endLabelWidth,
  });
  let clashes = 0;
  if (boxes.length === 2 && multiplicityLabelsClash(boxes[0], boxes[1])) {
    clashes++;
  }
  for (const box of boxes) {
    for (const other of placed) {
      if (multiplicityLabelsClash(box, other)) clashes++;
    }
  }
  return clashes * LABEL_CLASH_WEIGHT;
}

function chooseRoute(item, occupancy, cards, items, placed) {
  const clearance = Math.max(
    APPROACH_CLEARANCE,
    item.hasEndLabel ? MULTIPLICITY_END_CLEARANCE : 0,
  );

  const portsFor = (side) => {
    const across = labelAcross(side);
    const avoid =
      across === "width"
        ? [item.entryX, ...placed.map((box) => box.x + box.width / 2)]
        : placed.map((box) => box.y + box.height / 2);
    return axisCandidates(
      item.ports[side],
      item.edgeBounds[side],
      avoid,
      labelNeed(item, placed, across),
    ).filter((value) => portKeepsLabels(item, side, value, items));
  };

  const entriesFor = () => {
    const avoid = [
      item.ports.top,
      item.ports.bottom,
      ...placed.map((box) => box.x + box.width / 2),
    ];
    return axisCandidates(
      item.entryX,
      entryBounds(item),
      avoid,
      labelNeed(item, placed, "width"),
    ).filter((value) => entryKeepsLabels(item, value, items));
  };

  const scorePoints = (points) =>
    scoreRoute(points, cards, occupancy) +
    labelClashPenalty(points, item, placed);

  // A self-reference has no second card to route toward. The short "over the
  // top" pattern would leave and re-enter at the same point, so only a side
  // loop is offered, and the clearer of the two sides is kept.
  if (item.startTableId === item.endTableId) {
    let loop = null;
    let loopScore = Infinity;
    let loopPort = null;
    for (const side of ["right", "left"]) {
      for (const portValue of portsFor(side)) {
        const points = selfLoopRoute(
          item,
          side,
          portValue,
          occupancy,
          clearance,
        );
        const score = scorePoints(points);
        if (score < loopScore) {
          loopScore = score;
          loop = points;
          loopPort = { side, value: portValue };
        }
      }
    }
    if (!loop) {
      loopPort = { side: "right", value: item.ports.right };
      loop = selfLoopRoute(
        item,
        "right",
        item.ports.right,
        occupancy,
        clearance,
      );
    }
    item.chosen = loopPort;
    item.chosenEntry = item.entryX;
    return loop;
  }

  const builders = { down: downRoute, over: overRoute };
  let best = null;
  let bestScore = Infinity;
  let bestPort = null;
  let bestEntry = item.entryX;
  const entries = entriesFor();

  for (const [pattern, side] of PATTERNS) {
    const vertical = pattern === "down" || pattern === "over";
    for (const portValue of portsFor(side)) {
      for (const entry of vertical ? entries : [item.entryX]) {
        const saved = item.entryX;
        item.entryX = entry;
        const points = vertical
          ? builders[pattern](item, portValue, occupancy, clearance)
          : sideRoute(item, side, portValue, occupancy, clearance);
        item.entryX = saved;
        if (!points) continue;

        const score = scorePoints(points);
        if (score < bestScore) {
          bestScore = score;
          best = points;
          bestPort = { side, value: portValue };
          bestEntry = entry;
        }
      }
    }
  }

  if (!best) {
    bestPort = { side: "top", value: item.ports.top };
    bestEntry = item.entryX;
    best = overRoute(item, item.ports.top, occupancy, clearance);
  }
  item.entryX = bestEntry;
  item.chosenEntry = bestEntry;
  item.chosen = bestPort;
  return best;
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
  const fontFamily = labelFontFamily();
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

    const startLabel = relationship.startLabel || "";
    const endLabel = relationship.endLabel || "";
    const startLabelWidth = multiplicityLabelWidth(startLabel, fontFamily);
    items.push({
      id: relationship.id,
      kind: relationship.kind,
      a,
      b,
      startTableId: startTable.id,
      endTableId: endTable.id,
      sourceCenter: centerOf(a),
      targetCenter: centerOf(b),
      hasEndLabel: Boolean(endLabel),
      startLabelWidth,
      endLabelWidth: multiplicityLabelWidth(endLabel, fontFamily),
      // Keeps a start label on the outgoing side stub instead of on the lane,
      // where the next connector can pass 10px away.
      startStub: outgoingStubLength(startLabelWidth),
      entryX: b.x + b.width / 2,
      ports: {},
      edgeBounds: {},
      chosen: null,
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

  const placedLabels = [];
  for (const item of ordered) {
    const points = chooseRoute(item, occupancy, cards, items, placedLabels);
    routes.set(item.id, {
      path: buildOrthogonalPath(points),
      points,
      start: points[0],
      end: points[points.length - 1],
    });
    addSegments(occupancy, segmentsOfPoints(points), item.id);
    placedLabels.push(
      ...multiplicityLabelBoxes(points, {
        kind: item.kind,
        startWidth: item.startLabelWidth,
        endWidth: item.endLabelWidth,
      }),
    );
  }

  return routes;
}
