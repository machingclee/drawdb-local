import { tableFieldHeight } from "../data/constants";
import {
  getCommentHeight,
  getFieldOffsetY,
  getFieldTextHeight,
  getTableTitleHeight,
} from "./utils";
import { buildRelationshipGeometry } from "./relationshipGeometry";
import { buildOrthogonalPath } from "./orthogonalPath";
import {
  MIN_SEPARATION,
  addSegments,
  findFreeLane,
  overlapLength,
  segmentCrossesRect,
  segmentsOfPoints,
} from "./routeChannels";

// Space kept between a relationship line and the table edge it leaves from.
const EDGE_PADDING = 12;
// Leave enough straight run before the target for the arrowhead to read as an
// arrow: the head is ~15px long, so the final approach needs a clear run. A
// narrow gap still has to host several lanes, so this stays short enough for a
// three-lane corridor to fit.
const TARGET_APPROACH = 28;
// A horizontal gap narrower than this cannot host both the source clearance
// and the target approach, so the line is routed around the outside instead.
const MIN_CORRIDOR = EDGE_PADDING + TARGET_APPROACH + 8;
const LANE_SPACING = 14;
// Connectors that meet a table on the same row are fanned along that edge so
// their straight approaches do not merge into one thick line.
const PORT_SPACING = 12;
const MIN_PORT_SPACING = 6;

/**
 * Vertical centre of a field row inside its table. Kept in sync with
 * calcPath().
 */
function fieldAnchorY(table, fieldIndex, showComments) {
  return (
    table.y +
    getTableTitleHeight(table.name, table.width) +
    getCommentHeight(table.comment, table.width, showComments) +
    getFieldOffsetY(
      table.fields ?? [],
      Math.max(0, fieldIndex),
      table.width,
      showComments,
    ) +
    getFieldTextHeight(
      table.fields?.[Math.max(0, fieldIndex)]?.name,
      table.width,
      {
        primary: table.fields?.[Math.max(0, fieldIndex)]?.primary,
      },
    ) /
      2
  );
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Classifies how a relationship leaves its starting table.
 *
 * - lr:           source is left of target, lane between them
 * - rl:           source is right of target, lane between them
 * - outside-right: tables overlap horizontally, lane right of both
 * - outside-left:  tables overlap horizontally, lane left of both
 */
function resolveTopology(startRect, endRect) {
  const startRight = startRect.x + startRect.width;
  const endRight = endRect.x + endRect.width;
  const gapRight = endRect.x - startRight;
  const gapLeft = startRect.x - endRight;

  if (gapRight >= MIN_CORRIDOR) return "lr";
  if (gapLeft >= MIN_CORRIDOR) return "rl";
  return endRect.x + endRect.width / 2 >= startRect.x + startRect.width / 2
    ? "outside-right"
    : "outside-left";
}

const TOPOLOGY_SIDES = {
  lr: { sourceSide: "right", targetSide: "left" },
  rl: { sourceSide: "left", targetSide: "right" },
  "outside-right": { sourceSide: "right", targetSide: "right" },
  "outside-left": { sourceSide: "left", targetSide: "left" },
};

/**
 * Works out the two ports and the corridor of one foreign-key relationship
 * before any lane is chosen. Ports that several relationships share are spread
 * afterwards, so the geometry is described first and offset later.
 */
function describeEdge(relationship, geometry, showComments) {
  const startRect = geometry.startTable;
  const endRect = geometry.endTable;
  const topology = resolveTopology(startRect, endRect);
  const startIndex = Math.max(0, geometry.startFieldIndex ?? 0);
  const endIndex = Math.max(0, geometry.endFieldIndex ?? 0);
  const sides = TOPOLOGY_SIDES[topology];

  return {
    id: relationship.id,
    topology,
    startTableId: relationship.startTableId,
    endTableId: relationship.endTableId,
    startIndex,
    endIndex,
    sourceSide: sides.sourceSide,
    targetSide: sides.targetSide,
    startRect,
    endRect,
    sourceY: fieldAnchorY(startRect, startIndex, showComments),
    targetY: fieldAnchorY(endRect, endIndex, showComments),
    sourcePortOffset: 0,
    targetPortOffset: 0,
    lane: null,
  };
}

function portSpacing(count) {
  if (count <= 1) return 0;
  // Keep the fan inside the field row: the row is 44px tall, so there is a
  // 36px band that still reads as "this row". A wider fan keeps more arrows
  // apart when many lines meet the same field.
  const ideal = (tableFieldHeight - 8) / (count - 1);
  return Math.min(PORT_SPACING, Math.max(MIN_PORT_SPACING, ideal));
}

function reservedPorts(occupancy, tableId, side) {
  return (occupancy?.ports ?? [])
    .filter((port) => port.tableId === tableId && port.side === side)
    .map((port) => port.y);
}

/**
 * Picks the port offset closest to `preferred` that no other connector already
 * uses on that table edge.
 */
function placePortOffset(baseY, preferred, taken) {
  const free = (value) =>
    !taken.some((other) => Math.abs(other - value) < MIN_PORT_SPACING);
  const value = baseY + preferred;
  if (free(value)) {
    taken.push(value);
    return preferred;
  }

  for (let step = 1; step <= 20; step++) {
    for (const sign of [1, -1]) {
      const candidate = preferred + sign * step * MIN_PORT_SPACING;
      const candidateY = baseY + candidate;
      if (free(candidateY)) {
        taken.push(candidateY);
        return candidate;
      }
    }
  }

  taken.push(value);
  return preferred;
}

/**
 * Fans out the connectors that leave the same field row of the same table.
 * Only the outgoing end is spread: several foreign keys that converge on one
 * target field are meant to share the final run into it, so their target ports
 * stay on the field anchor and their last segments overlap on purpose. Ports a
 * composite fork already owns are treated as taken.
 */
function assignPortOffsets(edges, occupancy) {
  const groups = new Map();
  const collect = (key, item) => {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  };

  for (const edge of edges) {
    collect(`${edge.startTableId}:${edge.sourceSide}:${edge.startIndex}`, {
      edge,
      role: "source",
      otherY: edge.targetY,
    });
  }

  for (const group of groups.values()) {
    group.sort(
      (a, b) =>
        a.otherY - b.otherY ||
        String(a.edge.id).localeCompare(String(b.edge.id)),
    );
    const first = group[0];
    const tableId =
      first.role === "source" ? first.edge.startTableId : first.edge.endTableId;
    const side =
      first.role === "source" ? first.edge.sourceSide : first.edge.targetSide;
    const taken = reservedPorts(occupancy, tableId, side);
    const gap = portSpacing(group.length);
    const middle = (group.length - 1) / 2;

    group.forEach((item, index) => {
      const baseY =
        item.role === "source" ? item.edge.sourceY : item.edge.targetY;
      const offset = placePortOffset(baseY, (index - middle) * gap, taken);
      if (item.role === "source") item.edge.sourcePortOffset = offset;
      else item.edge.targetPortOffset = offset;
    });
  }
}

function settlePorts(edge) {
  const startRect = edge.startRect;
  const endRect = edge.endRect;
  const startRight = startRect.x + startRect.width;
  const endRight = endRect.x + endRect.width;

  let sourcePortX;
  let targetPortX;
  let direction;
  let minLane;
  let maxLane;
  let groupSide;

  if (edge.topology === "lr") {
    sourcePortX = startRight;
    targetPortX = endRect.x;
    // Lanes sit next to the target and step back toward the source, so the
    // only shared run is the short approach into the target.
    direction = -1;
    groupSide = "target-left";
    minLane = sourcePortX + EDGE_PADDING;
    maxLane = targetPortX - TARGET_APPROACH;
  } else if (edge.topology === "rl") {
    sourcePortX = startRect.x;
    targetPortX = endRight;
    direction = 1;
    groupSide = "target-right";
    minLane = targetPortX + TARGET_APPROACH;
    maxLane = sourcePortX - EDGE_PADDING;
  } else if (edge.topology === "outside-right") {
    sourcePortX = startRight;
    targetPortX = endRight;
    direction = 1;
    groupSide = "outside-right";
    minLane = Math.max(startRight, endRight) + TARGET_APPROACH;
    maxLane = Infinity;
  } else {
    sourcePortX = startRect.x;
    targetPortX = endRect.x;
    direction = -1;
    groupSide = "outside-left";
    minLane = -Infinity;
    maxLane = Math.min(startRect.x, endRect.x) - TARGET_APPROACH;
  }

  edge.sourcePortX = sourcePortX;
  edge.targetPortX = targetPortX;
  edge.direction = direction;
  edge.minLane = minLane;
  edge.maxLane = maxLane;
  edge.sourceY += edge.sourcePortOffset;
  edge.targetY += edge.targetPortOffset;
  // Every edge that converges on the same field shares a final approach
  // segment. Grouping by target makes the lane order crossing-free.
  edge.groupKey = `${edge.endTableId}:${edge.endIndex}:${groupSide}`;
}

function intervalOf(edge) {
  const low = Math.min(edge.sourceY, edge.targetY);
  const high = Math.max(edge.sourceY, edge.targetY);
  return {
    low,
    high,
    empty: high - low < 0.5,
  };
}

/**
 * Orders the edges of one convergence group so their vertical trunks nest
 * without crossing:
 *   - sources above the target get lanes from the target side outwards in
 *     ascending source order,
 *   - sources below the target get the mirrored order,
 *   - sources level with the target are straight runs and go in between.
 */
function orderGroup(edges, targetY) {
  const above = [];
  const level = [];
  const below = [];

  for (const edge of edges) {
    if (edge.sourceY < targetY - 0.5) above.push(edge);
    else if (edge.sourceY > targetY + 0.5) below.push(edge);
    else level.push(edge);
  }

  above.sort(
    (a, b) => a.sourceY - b.sourceY || String(a.id).localeCompare(String(b.id)),
  );
  below.sort(
    (a, b) => b.sourceY - a.sourceY || String(a.id).localeCompare(String(b.id)),
  );
  level.sort(
    (a, b) =>
      a.sourcePortX - b.sourcePortX || String(a.id).localeCompare(String(b.id)),
  );

  return [...above, ...level, ...below];
}

function groupBounds(ordered) {
  const between = ordered[0].topology === "lr" || ordered[0].topology === "rl";
  if (ordered[0].topology === "outside-right") {
    return {
      between,
      minLane: Math.max(...ordered.map((edge) => edge.minLane)),
      maxLane: Infinity,
    };
  }
  if (ordered[0].topology === "outside-left") {
    return {
      between,
      minLane: -Infinity,
      maxLane: Math.min(...ordered.map((edge) => edge.maxLane)),
    };
  }
  return {
    between,
    minLane: Math.max(...ordered.map((edge) => edge.minLane)),
    maxLane: Math.min(...ordered.map((edge) => edge.maxLane)),
  };
}

function assignLanes(edges, occupancy) {
  const groups = new Map();
  for (const edge of edges) {
    if (!groups.has(edge.groupKey)) groups.set(edge.groupKey, []);
    groups.get(edge.groupKey).push(edge);
  }

  // Stable, geometry-driven processing order so unrelated edits do not make
  // lanes jump around.
  const orderedGroups = [...groups.entries()].sort((a, b) => {
    const edgeA = a[1][0];
    const edgeB = b[1][0];
    return (
      edgeA.endRect.y - edgeB.endRect.y ||
      edgeA.endRect.x - edgeB.endRect.x ||
      a[0].localeCompare(b[0])
    );
  });

  for (const [, group] of orderedGroups) {
    // The staggered target ports move each approach a few pixels, so the
    // group's own row is the reference for the above / level / below split.
    const baseTargetY = group[0].targetY - group[0].targetPortOffset;
    const ordered = orderGroup(group, baseTargetY);
    const bounds = groupBounds(ordered);
    const { between } = bounds;
    const targetSide =
      ordered[0].topology === "lr" || ordered[0].topology === "outside-left"
        ? bounds.maxLane
        : bounds.minLane;
    const width = bounds.maxLane - bounds.minLane;
    const verticalEdges = ordered.filter((edge) => !intervalOf(edge).empty);
    const count = verticalEdges.length;
    let spacing = 0;

    if (count > 1) {
      spacing = LANE_SPACING;
      if (between) {
        spacing = Math.min(spacing, Math.max(2, width / (count - 1)));
      }
    }

    ordered.forEach((edge) => {
      const interval = intervalOf(edge);
      if (interval.empty) {
        // A source and target on the same row is a straight run; it does not
        // need a lane and must not push the other edges outwards.
        edge.lane = targetSide;
        return;
      }

      const index = verticalEdges.indexOf(edge);
      let preferred;

      if (count === 1) {
        preferred = between
          ? (bounds.minLane + bounds.maxLane) / 2
          : targetSide;
      } else {
        preferred = targetSide + edge.direction * spacing * index;
      }

      preferred = clamp(preferred, bounds.minLane, bounds.maxLane);
      edge.lane = findFreeLane(occupancy, {
        preferred,
        direction: edge.direction,
        min: bounds.minLane,
        max: bounds.maxLane,
        low: interval.low,
        high: interval.high,
        separation: MIN_SEPARATION,
        step: Math.max(spacing, MIN_SEPARATION),
      });
      addSegments(
        occupancy,
        [
          {
            vertical: true,
            x1: edge.lane,
            y1: interval.low,
            x2: edge.lane,
            y2: interval.high,
            offset: edge.lane,
            low: interval.low,
            high: interval.high,
          },
        ],
        edge.id,
      );
    });
  }
}

/**
 * Segments of one connector, with the run into the target flagged: two final
 * approaches are allowed to overlap, which is how converging foreign keys share
 * one line into the field.
 */
function approachSegments(points) {
  const segments = segmentsOfPoints(points);
  if (segments.length > 0) segments[segments.length - 1].approach = true;
  return segments;
}

function buildEdgePath(edge) {
  const points = [
    { x: edge.sourcePortX, y: edge.sourceY },
    { x: edge.lane, y: edge.sourceY },
    { x: edge.lane, y: edge.targetY },
    { x: edge.targetPortX, y: edge.targetY },
  ];

  return {
    path: buildOrthogonalPath(points),
    points,
    start: points[0],
    end: points[points.length - 1],
  };
}

// A port may slide this far along its table edge to dodge another line. The
// field row is 44px tall, so this keeps the arrow inside its own row.
const MAX_PORT_SHIFT = 16;
const PORT_SHIFT_STEP = 6;

// How badly two parallel runs interfere: nothing at MIN_SEPARATION, more the
// closer (and longer) the shared stretch is.
function pairConflictWeight(a, b, separation = MIN_SEPARATION) {
  let weight = 0;
  for (const first of a) {
    for (const second of b) {
      if (first.vertical !== second.vertical) continue;
      // Two connectors may meet on the same final run into their target.
      if (first.approach && second.approach) continue;
      const gap = Math.abs(first.offset - second.offset);
      if (gap >= separation) continue;
      const shared = overlapLength(
        first.low,
        first.high,
        second.low,
        second.high,
      );
      if (shared <= 1) continue;
      weight += (((separation - gap) / separation) * Math.min(shared, 80)) / 80;
    }
  }
  return weight;
}

function countCardCrossings(points, cards) {
  let count = 0;
  for (const segment of segmentsOfPoints(points)) {
    for (const card of cards) {
      if (segmentCrossesRect(segment, card)) count++;
    }
  }
  return count;
}

/** Edges that take part in at least one too-close run. */
function conflictingEdges(segmentsById, fixedSegments, edgeIds) {
  const ids = new Set();
  const entries = [...segmentsById];
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      if (pairConflictWeight(entries[i][1], entries[j][1]) <= 0) continue;
      if (edgeIds.has(entries[i][0])) ids.add(entries[i][0]);
      if (edgeIds.has(entries[j][0])) ids.add(entries[j][0]);
    }
    if (pairConflictWeight(entries[i][1], fixedSegments) > 0) {
      if (edgeIds.has(entries[i][0])) ids.add(entries[i][0]);
    }
  }
  return ids;
}

/**
 * Ports are staggered per table edge and lanes are spread per target, but two
 * connectors that attach to different tables can still be drawn along the same
 * row - for example when two neighbouring cards share a field row height. This
 * pass slides one end of the offending connector along its edge, or moves its
 * vertical trunk, until the run is clear. The arrow stays on its field row and
 * no path is allowed to gain a card crossing.
 */
function resolveRunConflicts(edges, routes, cards, fixedSegments) {
  const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
  const edgeIds = new Set(edgeById.keys());
  const LANE_STEPS = [6, 12, 20, 32, 48, 64, 90, 120];
  const EPSILON = 1e-6;

  for (let pass = 0; pass < 12; pass++) {
    const segmentsById = new Map(
      [...routes].map(([id, route]) => [id, approachSegments(route.points)]),
    );
    const suspects = conflictingEdges(segmentsById, fixedSegments, edgeIds);
    if (!suspects.size) return;

    let best = null;

    for (const id of suspects) {
      const edge = edgeById.get(id);
      const route = routes.get(id);
      const cardsBefore = countCardCrossings(route.points, cards);

      const scorePoints = (points) => {
        const segments = approachSegments(points);
        let weight = pairConflictWeight(segments, fixedSegments);
        for (const [otherId, otherSegments] of segmentsById) {
          if (otherId === id) continue;
          weight += pairConflictWeight(segments, otherSegments);
        }
        return { weight, cards: countCardCrossings(points, cards) };
      };

      const baseline = scorePoints(route.points);
      const consider = (kind, value, points) => {
        const score = scorePoints(points);
        if (score.weight >= baseline.weight - EPSILON) return;
        if (score.cards > cardsBefore) return;
        if (!best || score.weight < best.weight) {
          best = { id, kind, value, points, weight: score.weight };
        }
      };

      // Slide either port along its table edge.
      for (const role of ["source", "target"]) {
        const key = role === "source" ? "sourcePortOffset" : "targetPortOffset";
        const savedOffset = edge[key];
        const baseY =
          role === "source"
            ? edge.sourceY - savedOffset
            : edge.targetY - savedOffset;
        for (
          let delta = PORT_SHIFT_STEP;
          delta <= MAX_PORT_SHIFT;
          delta += PORT_SHIFT_STEP
        ) {
          for (const sign of [1, -1]) {
            const offset = savedOffset + sign * delta;
            if (Math.abs(offset) > MAX_PORT_SHIFT) continue;
            edge[key] = offset;
            if (role === "source") edge.sourceY = baseY + offset;
            else edge.targetY = baseY + offset;
            const points = buildEdgePath(edge).points;
            edge[key] = savedOffset;
            if (role === "source") edge.sourceY = baseY + savedOffset;
            else edge.targetY = baseY + savedOffset;
            consider(role, offset, points);
          }
        }
      }

      // Move the vertical trunk, which changes how far the horizontal runs
      // reach into the corridor.
      const interval = intervalOf(edge);
      if (!interval.empty) {
        const savedLane = edge.lane;
        for (const step of LANE_STEPS) {
          for (const sign of [1, -1]) {
            const lane = savedLane + sign * step;
            if (lane < edge.minLane || lane > edge.maxLane) continue;
            edge.lane = lane;
            const points = buildEdgePath(edge).points;
            edge.lane = savedLane;
            consider("lane", lane, points);
          }
        }
      }
    }

    if (!best) return;

    const edge = edgeById.get(best.id);
    if (best.kind === "lane") {
      edge.lane = best.value;
    } else {
      const key =
        best.kind === "source" ? "sourcePortOffset" : "targetPortOffset";
      const baseY =
        best.kind === "source"
          ? edge.sourceY - edge[key]
          : edge.targetY - edge[key];
      edge[key] = best.value;
      if (best.kind === "source") edge.sourceY = baseY + best.value;
      else edge.targetY = baseY + best.value;
    }
    routes.set(edge.id, buildEdgePath(edge));
  }
}

/**
 * Routes every plain foreign-key relationship in the diagram.
 *
 * Connectors are routed as one set: relationships that converge on the same
 * field get parallel lanes and separate entry points along the target edge, and
 * relationships that leave the same field get separate starting points. Lanes
 * step around tables and around every run already committed to `occupancy`
 * (composite collectors, class connectors), so no two lines are drawn on top
 * of each other. Composite foreign keys and class relationships keep their
 * dedicated renderers.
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
export function routeRelationships({
  tables,
  relationships,
  relatedFieldKeysByTable,
  showComments = true,
  occupancy,
}) {
  const routes = new Map();
  if (!tables?.length || !relationships?.length) return routes;

  const tablesById = new Map(tables.map((table) => [table.id, table]));
  const edges = [];

  for (const relationship of relationships) {
    const startTable = tablesById.get(relationship.startTableId);
    const endTable = tablesById.get(relationship.endTableId);
    if (!startTable || !endTable || startTable.hidden || endTable.hidden) {
      continue;
    }

    const geometry = buildRelationshipGeometry(
      relationship,
      startTable,
      endTable,
      relatedFieldKeysByTable?.get(relationship.startTableId),
      relatedFieldKeysByTable?.get(relationship.endTableId),
    );
    if (!geometry || geometry.isClass) continue;
    if ((geometry.startFieldIndices?.length ?? 0) > 1) continue;

    edges.push(describeEdge(relationship, geometry, showComments));
  }

  assignPortOffsets(edges, occupancy);
  edges.forEach(settlePorts);
  assignLanes(edges, occupancy);

  for (const edge of edges) routes.set(edge.id, buildEdgePath(edge));

  // The lanes were registered while they were placed. Segments owned by anyone
  // else belong to composite forks and stay put.
  const edgeIds = new Set(edges.map((edge) => edge.id));
  const fixedSegments = [
    ...occupancy.verticals
      .filter((segment) => !edgeIds.has(segment.owner))
      .map((segment) => ({ ...segment, vertical: true })),
    ...occupancy.horizontals
      .filter((segment) => !edgeIds.has(segment.owner))
      .map((segment) => ({ ...segment, vertical: false })),
  ];
  occupancy.verticals = occupancy.verticals.filter(
    (segment) => !edgeIds.has(segment.owner),
  );
  occupancy.horizontals = occupancy.horizontals.filter(
    (segment) => !edgeIds.has(segment.owner),
  );

  resolveRunConflicts(edges, routes, occupancy.rects, fixedSegments);

  for (const [id, route] of routes) {
    addSegments(occupancy, approachSegments(route.points), id);
  }

  return routes;
}
