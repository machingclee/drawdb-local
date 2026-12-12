import {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Action,
  DB,
  ObjectType,
  defaultBlue,
  normalizeClassRelationship,
  normalizeFkCardinality,
} from "../data/constants";
import { useTransform, useUndoRedo, useSelect, useCollab } from "../hooks";
import { Toast } from "@douyinfe/semi-ui";
import { useTranslation } from "react-i18next";
import { nanoid } from "nanoid";
import { getRelationshipFields } from "../utils/utils";
import { cascadePosition } from "../utils/rect";

export const DiagramContext = createContext(null);
export const DiagramActionsContext = createContext(null);

export default function DiagramContextProvider({ children }) {
  const { t } = useTranslation();
  const [database, setDatabaseRaw] = useState(DB.GENERIC);
  const [tables, setTables] = useState([]);
  const [relationships, setRelationships] = useState([]);

  // Older class relationships only have start and end. `from` is the parent
  // and `to` is the child; this fills those in without touching foreign keys.
  useEffect(() => {
    let changed = false;
    const next = relationships.map((relationship) => {
      const normalized = normalizeFkCardinality(
        normalizeClassRelationship(relationship),
      );
      if (normalized !== relationship) changed = true;
      return normalized;
    });
    if (changed) setRelationships(next);
  }, [relationships]);
  const [sqlHeader, setSqlHeaderRaw] = useState("");
  const { transform } = useTransform();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { selectedElement, setSelectedElement, setBulkSelectedElements } =
    useSelect();
  const { emitDelta, isApplyingRemoteRef } = useCollab();

  const shouldEmit = () => !isApplyingRemoteRef?.current;

  const setDatabase = useCallback(
    (next) => {
      setDatabaseRaw(next);
      if (!isApplyingRemoteRef?.current) {
        emitDelta({
          target: "database",
          action: "update",
          entityId: "database",
          data: [next],
        });
      }
    },
    [emitDelta, isApplyingRemoteRef],
  );

  const setSqlHeader = useCallback(
    (next) => {
      setSqlHeaderRaw(next);
      if (!isApplyingRemoteRef?.current) {
        emitDelta({
          target: "sqlHeader",
          action: "update",
          entityId: "sqlHeader",
          data: [next],
        });
      }
    },
    [emitDelta, isApplyingRemoteRef],
  );

  const addTable = (data, addToHistory = true) => {
    const id = nanoid();
    const newTable = {
      id,
      name: `table_${id}`,
      ...cascadePosition(transform.pan, tables),
      fields: [
        {
          name: "id",
          type: database === DB.GENERIC ? "INT" : "INTEGER",
          default: "",
          check: "",
          primary: true,
          unique: false,
          unsigned: true,
          notNull: true,
          increment: true,
          comment: "",
          note: "",
          id: nanoid(),
        },
      ],
      comment: "",
      note: "",
      indices: [],
      uniqueConstraints: [],
      color: defaultBlue,
    };
    if (data) {
      setTables((prev) => {
        const temp = prev.slice();
        temp.splice(data.index || tables.length, 0, data.table);
        return temp;
      });
    } else {
      setTables((prev) => [...prev, newTable]);
    }
    if (addToHistory) {
      setUndoStack((prev) => [
        ...prev,
        {
          data: data || { table: newTable, index: tables.length - 1 },
          action: Action.ADD,
          element: ObjectType.TABLE,
          message: t("add_table"),
        },
      ]);
      setRedoStack([]);
    }
    if (shouldEmit()) {
      const created = data?.table ?? newTable;
      emitDelta({
        target: "table",
        action: "create",
        entityId: created.id,
        data: [created],
      });
    }
  };

  const deleteTable = (id, addToHistory = true) => {
    if (addToHistory) {
      const rels = relationships.reduce((acc, r) => {
        if (r.startTableId === id || r.endTableId === id) {
          acc.push(r);
        }
        return acc;
      }, []);
      const deletedTable = tables.find((t) => t.id === id);
      const deletedTableIndex = tables.findIndex((t) => t.id === id);
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.DELETE,
          element: ObjectType.TABLE,
          data: {
            table: deletedTable,
            relationship: rels,
            index: deletedTableIndex,
          },
          message: t("delete_table", { tableName: deletedTable.name }),
        },
      ]);
      setRedoStack([]);
      Toast.success(t("table_deleted"));
    }
    setRelationships((prevR) =>
      prevR.filter((e) => !(e.startTableId === id || e.endTableId === id)),
    );
    setTables((prev) => prev.filter((e) => e.id !== id));
    if (id === selectedElement.id) {
      setSelectedElement((prev) => ({
        ...prev,
        element: ObjectType.NONE,
        id: null,
        open: false,
      }));
    }
    if (shouldEmit()) {
      emitDelta({
        target: "table",
        action: "delete",
        entityId: id,
        data: [id],
      });
    }
  };

  const updateTable = (id, updatedValues) => {
    setTables((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...updatedValues } : t)),
    );
    if (shouldEmit()) {
      emitDelta({
        target: "table",
        action: "update",
        entityId: id,
        data: [id, updatedValues],
      });
    }
  };

  const updateTables = (updatesById) => {
    setTables((prev) =>
      prev.map((t) =>
        updatesById.has(t.id) ? { ...t, ...updatesById.get(t.id) } : t,
      ),
    );
    if (shouldEmit()) {
      updatesById.forEach((updatedValues, id) => {
        emitDelta({
          target: "table",
          action: "update",
          entityId: id,
          data: [id, updatedValues],
        });
      });
    }
  };

  const updateField = (tid, fid, updatedValues) => {
    setTables((prev) =>
      prev.map((table) => {
        if (tid === table.id) {
          return {
            ...table,
            fields: table.fields.map((field) =>
              fid === field.id ? { ...field, ...updatedValues } : field,
            ),
          };
        }
        return table;
      }),
    );
    if (shouldEmit()) {
      emitDelta({
        target: "table",
        action: "update",
        entityId: tid,
        data: [tid, fid, updatedValues],
      });
    }
  };

  const deleteField = (field, tid, addToHistory = true) => {
    const { fields, name } = tables.find((t) => t.id === tid);
    const referencesField = (r) =>
      getRelationshipFields(r).some(
        (p) =>
          (r.startTableId === tid && p.startFieldId === field.id) ||
          (r.endTableId === tid && p.endFieldId === field.id),
      );
    if (addToHistory) {
      const rels = relationships.reduce((acc, r) => {
        if (referencesField(r)) {
          acc.push(r);
        }
        return acc;
      }, []);
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.EDIT,
          element: ObjectType.TABLE,
          component: "field_delete",
          tid: tid,
          data: {
            field: field,
            index: fields.findIndex((f) => f.id === field.id),
            relationship: rels,
          },
          message: t("edit_table", {
            tableName: name,
            extra: "[delete field]",
          }),
        },
      ]);
      setRedoStack([]);
    }
    setRelationships((prev) => prev.filter((e) => !referencesField(e)));
    updateTable(tid, {
      fields: fields.filter((e) => e.id !== field.id),
    });
    // Deleting the selected row falls back to selecting its card instead of
    // leaving a dangling row selection behind.
    if (
      selectedElement.element === ObjectType.FIELD &&
      selectedElement.id === tid &&
      selectedElement.fid === field.id
    ) {
      setSelectedElement((prev) => ({
        ...prev,
        element: ObjectType.TABLE,
        fid: null,
      }));
    }
  };

  const duplicateField = (tid, fid) => {
    const table = tables.find((t) => t.id === tid);
    if (!table) return;
    const index = table.fields.findIndex((f) => f.id === fid);
    if (index === -1) return;
    const source = table.fields[index];
    const takenNames = new Set(table.fields.map((f) => f.name));
    let name = source.name ? `${source.name}_copy` : "";
    for (let suffix = 2; name && takenNames.has(name); suffix += 1) {
      name = `${source.name}_copy_${suffix}`;
    }
    // Auto-increment marks the identity of the source column and most engines
    // allow only one per table, so the copy starts as a plain column.
    const duplicated = { ...source, id: nanoid(), name, increment: false };
    const fields = table.fields.slice();
    fields.splice(index + 1, 0, duplicated);
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "field_duplicate",
        tid,
        fid: duplicated.id,
        data: { field: duplicated, index: index + 1 },
        message: t("edit_table", {
          tableName: table.name,
          extra: "[duplicate field]",
        }),
      },
    ]);
    setRedoStack([]);
    updateTable(tid, { fields });
    // The copied row becomes the selected thing; the card is not selected.
    setBulkSelectedElements([]);
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.FIELD,
      id: tid,
      fid: duplicated.id,
      open: false,
    }));
  };

  const duplicateTable = (id) => {
    const table = tables.find((t) => t.id === id);
    if (!table) return null;
    const takenNames = new Set(tables.map((t) => t.name));
    const baseName = table.name?.trim() ? `${table.name}_copy` : "table_copy";
    let name = baseName;
    for (let suffix = 2; takenNames.has(name); suffix += 1) {
      name = `${baseName}_${suffix}`;
    }
    const duplicated = {
      ...table,
      id: nanoid(),
      name,
      x: table.x + 24,
      y: table.y + 24,
      fields: table.fields.map((field) => ({ ...field, id: nanoid() })),
      indices: (table.indices ?? []).map((index) => ({
        ...index,
        id: nanoid(),
      })),
    };
    addTable({ table: duplicated });
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.TABLE,
      id: duplicated.id,
      fid: null,
      open: false,
    }));
    setBulkSelectedElements([
      {
        id: duplicated.id,
        type: ObjectType.TABLE,
        currentCoords: { x: duplicated.x, y: duplicated.y },
        initialCoords: { x: duplicated.x, y: duplicated.y },
      },
    ]);
    return duplicated;
  };

  const addRelationship = (data, addToHistory = true) => {
    if (addToHistory) {
      setRelationships((prev) => {
        setUndoStack((prevUndo) => [
          ...prevUndo,
          {
            action: Action.ADD,
            element: ObjectType.RELATIONSHIP,
            data: {
              relationship: data,
              index: prevUndo.length,
            },
            message: t("add_relationship"),
          },
        ]);
        setRedoStack([]);
        return [...prev, data];
      });
    } else {
      setRelationships((prev) => {
        const temp = prev.slice();
        temp.splice(data.index ?? temp.length, 0, data.relationship || data);
        return temp;
      });
    }
    if (shouldEmit()) {
      const created = data?.relationship ?? data;
      emitDelta({
        target: "relationship",
        action: "create",
        entityId: created.id,
        data: [created],
      });
    }
  };

  const deleteRelationship = (id, addToHistory = true) => {
    if (addToHistory) {
      const relationshipIndex = relationships.findIndex((r) => r.id === id);
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.DELETE,
          element: ObjectType.RELATIONSHIP,
          data: {
            relationship: relationships[relationshipIndex],
            index: relationshipIndex,
          },
          message: t("delete_relationship", {
            refName: relationships[relationshipIndex].name,
          }),
        },
      ]);
      setRedoStack([]);
    }
    setRelationships((prev) => prev.filter((e) => e.id !== id));
    if (shouldEmit()) {
      emitDelta({
        target: "relationship",
        action: "delete",
        entityId: id,
        data: [id],
      });
    }
    if (
      selectedElement.element === ObjectType.RELATIONSHIP &&
      selectedElement.id === id
    ) {
      setSelectedElement((prev) => ({
        ...prev,
        element: ObjectType.NONE,
        id: -1,
        open: false,
      }));
    }
  };

  const updateRelationship = (id, updatedValues) => {
    setRelationships((prev) =>
      prev.map((t) => (t.id === id ? { ...t, ...updatedValues } : t)),
    );
    if (shouldEmit()) {
      emitDelta({
        target: "relationship",
        action: "update",
        entityId: id,
        data: [id, updatedValues],
      });
    }
  };

  const latestActionsRef = useRef(null);
  latestActionsRef.current = {
    getTables: () => tables,
    getRelationships: () => relationships,
    addTable,
    updateTable,
    updateTables,
    updateField,
    deleteField,
    duplicateField,
    duplicateTable,
    deleteTable,
    addRelationship,
    deleteRelationship,
    updateRelationship,
  };

  const actions = useMemo(
    () => ({
      ...Object.fromEntries(
        Object.keys(latestActionsRef.current).map((name) => [
          name,
          (...args) => latestActionsRef.current[name](...args),
        ]),
      ),
      setTables,
      setRelationships,
      setDatabase,
      setSqlHeader,
    }),
    [setDatabase, setSqlHeader],
  );

  const value = useMemo(
    () => ({
      ...actions,
      tables,
      relationships,
      database,
      sqlHeader,
      tablesCount: tables.length,
      relationshipsCount: relationships.length,
    }),
    [actions, tables, relationships, database, sqlHeader],
  );

  return (
    <DiagramActionsContext.Provider value={actions}>
      <DiagramContext.Provider value={value}>
        {children}
      </DiagramContext.Provider>
    </DiagramActionsContext.Provider>
  );
}
