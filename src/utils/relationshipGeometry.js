import { isClassRelationship } from "../data/constants";
import {
  getRelationshipFields,
  getTableWidth,
  getVisibleFieldEntries,
} from "./utils";

/**
 * Resolves the tables and field rows a relationship is drawn between.
 *
 * Both the renderer and the router start from the same geometry, so a routed
 * line always lands on the dot the renderer would have used.
 *
 * @param {object} relationship
 * @param {object} startTable
 * @param {object} endTable
 * @param {Set<number|string>|undefined} startRelatedFieldKeys
 * @param {Set<number|string>|undefined} endRelatedFieldKeys
 * @returns {{
 *   isClass?: boolean,
 *   startTable: { x: number, y: number, width: number, name?: string, comment?: string, fields: any[] },
 *   endTable: typeof startTable,
 *   startFieldIndex?: number,
 *   endFieldIndex?: number,
 *   startFieldIndices?: number[],
 *   endFieldIndices?: number[],
 * } | null}
 */
export function buildRelationshipGeometry(
  relationship,
  startTable,
  endTable,
  startRelatedFieldKeys,
  endRelatedFieldKeys,
) {
  if (!relationship || !startTable || !endTable) return null;

  const startEntries = getVisibleFieldEntries(
    startTable,
    startRelatedFieldKeys,
  );
  const endEntries = getVisibleFieldEntries(endTable, endRelatedFieldKeys);
  const indexOf = (entries, fieldId) =>
    entries.findIndex(
      ({ field, originalIndex }) =>
        field.id === fieldId || originalIndex === fieldId,
    );

  const startDescriptor = {
    x: startTable.x,
    y: startTable.y,
    width: getTableWidth(startTable),
    name: startTable.name,
    comment: startTable.comment,
    fields: startEntries.map(({ field }) => field),
  };
  const endDescriptor = {
    x: endTable.x,
    y: endTable.y,
    width: getTableWidth(endTable),
    name: endTable.name,
    comment: endTable.comment,
    fields: endEntries.map(({ field }) => field),
  };

  if (isClassRelationship(relationship)) {
    return {
      isClass: true,
      startTable: startDescriptor,
      endTable: endDescriptor,
    };
  }

  const pairs = getRelationshipFields(relationship);

  return {
    startFieldIndex: indexOf(startEntries, relationship.startFieldId),
    endFieldIndex: indexOf(endEntries, relationship.endFieldId),
    startFieldIndices: pairs.map((pair) =>
      indexOf(startEntries, pair.startFieldId),
    ),
    endFieldIndices: pairs.map((pair) => indexOf(endEntries, pair.endFieldId)),
    startTable: startDescriptor,
    endTable: endDescriptor,
  };
}
