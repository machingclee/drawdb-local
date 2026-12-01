import { isClassRelationship } from "../data/constants";
import { calcCompositePath } from "./calcPath";
import { routeClassRelationships } from "./classRouting";
import { routeRelationships } from "./edgeRouting";
import { buildRelationshipGeometry } from "./relationshipGeometry";
import {
  addSegments,
  createOccupancy,
  parsePathSubpaths,
  segmentsOfPoints,
} from "./routeChannels";
import { getTableHeight, getTableWidth } from "./utils";

/**
 * Routes every relationship of the diagram in one pass.
 *
 * All three kinds of connector share one occupancy map: composite forks are
 * laid out first, then foreign-key lines, then class connectors. Each router
 * claims free channels and commits what it drew, so no connector - whatever its
 * kind - can be drawn along a run another one already uses.
 *
 * @param {{
 *   tables: any[],
 *   relationships: any[],
 *   relatedFieldKeysByTable?: Map<number|string, Set<number|string>>,
 *   showComments?: boolean,
 * }} params
 * @returns {Map<string, { path: string, points: {x: number, y: number}[], start: {x: number, y: number}, end: {x: number, y: number} }>}
 */
function startIsRight(tableRect, anchorX) {
  return anchorX > tableRect.x + tableRect.width / 2;
}

export function routeAllRelationships({
  tables,
  relationships,
  relatedFieldKeysByTable,
  showComments = true,
}) {
  const routes = new Map();
  if (!tables?.length || !relationships?.length) return routes;

  const tablesById = new Map(tables.map((table) => [table.id, table]));
  const occupancy = createOccupancy(
    tables
      .filter((table) => !table.hidden)
      .map((table) => ({
        x: table.x,
        y: table.y,
        width: getTableWidth(table),
        height: getTableHeight(
          table,
          showComments,
          relatedFieldKeysByTable?.get(table.id),
        ),
      })),
  );

  const geometryOf = (relationship) => {
    const startTable = tablesById.get(relationship.startTableId);
    const endTable = tablesById.get(relationship.endTableId);
    if (!startTable || !endTable || startTable.hidden || endTable.hidden) {
      return null;
    }
    return buildRelationshipGeometry(
      relationship,
      startTable,
      endTable,
      relatedFieldKeysByTable?.get(relationship.startTableId),
      relatedFieldKeysByTable?.get(relationship.endTableId),
    );
  };

  // Composite foreign keys keep their fork renderer. Laying them out first lets
  // the single-lane routers keep clear of their collectors and trunk.
  for (const relationship of relationships) {
    if (isClassRelationship(relationship)) continue;
    const geometry = geometryOf(relationship);
    if (!geometry || geometry.isClass) continue;
    if ((geometry.startFieldIndices?.length ?? 0) < 2) continue;
    const composite = calcCompositePath(
      {
        startTable: geometry.startTable,
        endTable: geometry.endTable,
        startFieldIndices: geometry.startFieldIndices,
        endFieldIndices: geometry.endFieldIndices,
      },
      1,
      showComments,
    );
    if (!composite) continue;
    for (const subpath of parsePathSubpaths(composite.path)) {
      addSegments(occupancy, segmentsOfPoints(subpath), relationship.id);
    }
    // Reserve the points where the fork meets the cards, so a relationship into
    // the same column starts its own stub instead of drawing over the fork.
    const startSide = startIsRight(
      geometry.startTable,
      composite.startAnchors[0]?.x,
    )
      ? "right"
      : "left";
    const endSide = startIsRight(geometry.endTable, composite.endAnchors[0]?.x)
      ? "right"
      : "left";
    for (const anchor of composite.startAnchors ?? []) {
      occupancy.ports.push({
        tableId: relationship.startTableId,
        side: startSide,
        y: anchor.y,
      });
    }
    for (const anchor of composite.endAnchors ?? []) {
      occupancy.ports.push({
        tableId: relationship.endTableId,
        side: endSide,
        y: anchor.y,
      });
    }
  }

  routeRelationships({
    tables,
    relationships,
    relatedFieldKeysByTable,
    showComments,
    occupancy,
  }).forEach((route, id) => routes.set(id, route));

  routeClassRelationships({
    tables,
    relationships,
    relatedFieldKeysByTable,
    showComments,
    occupancy,
  }).forEach((route, id) => routes.set(id, route));

  return routes;
}
