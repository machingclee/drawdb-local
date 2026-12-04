import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Action,
  ObjectType,
  tableBorderColor,
  tableFieldFontSize,
  tableHeaderTint,
  tableTitleFontSize,
  tableColorStripHeight,
  classRelationshipKinds,
  relationshipKindLabels,
} from "../../data/constants";
import {
  IconArticle,
  IconDeleteStroked,
  IconEditStroked,
  IconCopyStroked,
  IconKeyStroked,
} from "@douyinfe/semi-icons";
import { useLayout, useSettings, useSelect } from "../../hooks";
import { DiagramActionsContext } from "../../context/DiagramContext";
import { UndoRedoActionsContext } from "../../context/UndoRedoContext";
import { SelectActionsContext } from "../../context/SelectContext";
import { useTranslation } from "react-i18next";
import {
  getCommentHeight,
  getFieldOffsetY,
  getFieldTextHeight,
  getTableHeight,
  getTableTitleHeight,
  getTableWidth,
  getVisibleFieldEntries,
} from "../../utils/utils";
import ResizeHandles from "./ResizeHandles";
import TableNotePopover from "./TableNotePopover";
import MarkdownView from "../MarkdownView";
import { hasTableNote } from "../../utils/markdown";

const shadowInset = 12;

// UML notation hints shown next to the class relationship entries.
const classKindGlyphs = {
  composition: "◆",
  aggregation: "◇",
  inheritance: "△",
};

// #239144 mixed into the header (#fdf2d0). Real CSS opacity does not paint here.
const noteIconColors = {
  empty: "#dce3bb",
  emptyHover: "#bcd5a6",
  filled: "#4fa460",
  filledHover: "#239144",
};

function noteIconColor(hasNote, hover) {
  if (hasNote)
    return hover ? noteIconColors.filledHover : noteIconColors.filled;
  return hover ? noteIconColors.emptyHover : noteIconColors.empty;
}

// Same #239144 mixes, against the row fill. Light rows are white; dark rows
// are zinc-900. A selected or hovered row is sky, which is light in both modes.
const fieldNoteIconColors = {
  light: {
    empty: "#deefe3",
    emptyHover: "#bddec7",
    filled: "#4fa769",
    filledHover: "#239144",
  },
  dark: {
    empty: "#3d7a52",
    emptyHover: "#62a878",
    filled: "#239144",
    filledHover: "#3ecf6e",
  },
};

function fieldNoteIconColor(hasNote, hover, light) {
  const palette = light ? fieldNoteIconColors.light : fieldNoteIconColors.dark;
  if (hasNote) return hover ? palette.filledHover : palette.filled;
  return hover ? palette.emptyHover : palette.empty;
}

export default memo(function Table({
  tableData,
  isSelected,
  relatedFieldKeys,
  onPointerDown,
  setHoveredTable,
  handleGripField,
  setLinkingLine,
  onStartClassLink,
}) {
  const [hovered, setHovered] = useState(false);
  const [resizeEngaged, setResizeEngaged] = useState(false);
  const { layout } = useLayout();
  const {
    deleteField,
    deleteTable,
    duplicateField,
    duplicateTable,
    updateField,
    updateTable,
  } = useContext(DiagramActionsContext);
  const { setUndoStack, setRedoStack } = useContext(UndoRedoActionsContext);
  const { settings } = useSettings();
  const { t } = useTranslation();
  const { setSelectedElement, setBulkSelectedElements } =
    useContext(SelectActionsContext);
  const { selectedElement } = useSelect();
  const rowDragRef = useRef(null);
  const [editingFieldId, setEditingFieldId] = useState(null);
  const [dropTargetId, setDropTargetId] = useState(null);
  const [fieldMenu, setFieldMenu] = useState(null);
  const [tableMenu, setTableMenu] = useState(null);
  const noteButtonRef = useRef(null);
  const fieldNoteAnchorRef = useRef(null);
  const tableCardRef = useRef(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteIconHover, setNoteIconHover] = useState(false);
  const [openFieldNoteId, setOpenFieldNoteId] = useState(null);
  const [fieldNoteHoverId, setFieldNoteHoverId] = useState(null);
  const [editingTableName, setEditingTableName] = useState(false);
  const [fieldDraft, setFieldDraft] = useState("");
  const renameInputRef = useRef(null);

  const width = getTableWidth(tableData);
  const titleHeight = getTableTitleHeight(
    editingTableName ? fieldDraft : tableData.name,
    width,
  );

  const height = useMemo(() => {
    const base = getTableHeight(
      tableData,
      settings.showComments,
      relatedFieldKeys,
    );
    const editing = tableData.fields.find(
      (field) => field.id === editingFieldId,
    );
    if (!editing)
      return (
        base +
        Math.max(0, titleHeight - getTableTitleHeight(tableData.name, width))
      );
    const saved = getFieldTextHeight(editing.name, width, {
      primary: editing.primary,
    });
    const edited = getFieldTextHeight(fieldDraft, width, { editing: true });
    return (
      base +
      Math.max(0, edited - saved) +
      Math.max(0, titleHeight - getTableTitleHeight(tableData.name, width))
    );
  }, [
    tableData,
    settings.showComments,
    relatedFieldKeys,
    editingFieldId,
    fieldDraft,
    width,
    titleHeight,
  ]);

  const visibleFieldEntries = useMemo(
    () => getVisibleFieldEntries(tableData, relatedFieldKeys),
    [tableData, relatedFieldKeys],
  );

  const visibleFields = useMemo(
    () => visibleFieldEntries.map(({ field }) => field),
    [visibleFieldEntries],
  );

  const openField =
    openFieldNoteId == null
      ? null
      : tableData.fields.find((field) => field.id === openFieldNoteId) ?? null;

  const resizeTable = ({ width: nextWidth, x: nextX }) => {
    updateTable(
      tableData.id,
      nextX === undefined
        ? { width: nextWidth }
        : { width: nextWidth, x: nextX },
    );
    if (nextX === undefined) return;
    setBulkSelectedElements((prev) =>
      prev.map((el) =>
        el.type === ObjectType.TABLE && el.id === tableData.id
          ? {
              ...el,
              initialCoords: { ...el.initialCoords, x: nextX },
              currentCoords: { ...el.currentCoords, x: nextX },
            }
          : el,
      ),
    );
  };

  const commitResize = (initial, final) => {
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "self",
        tid: tableData.id,
        undo: initial,
        redo: final,
        message: t("edit_table", {
          tableName: tableData.name,
          extra: "[width]",
        }),
      },
    ]);
    setRedoStack([]);
  };

  useEffect(() => {
    const input = renameInputRef.current;
    if (editingFieldId === null || !input) return;
    input.focus();
    input.select();
  }, [editingFieldId]);

  const beginFieldEdit = (fieldData) => {
    setEditingTableName(false);
    setFieldDraft(fieldData.name ?? "");
    setEditingFieldId(fieldData.id);
  };

  const commitTableName = (value) => {
    setEditingTableName(false);
    const name = value.trim();
    if (!name || name === tableData.name) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "self",
        tid: tableData.id,
        undo: { name: tableData.name },
        redo: { name },
        message: t("edit_table", { tableName: name, extra: "[name]" }),
      },
    ]);
    setRedoStack([]);
    updateTable(tableData.id, { name });
  };

  const toggleFieldPrimary = (fieldId) => {
    const fieldData = tableData.fields.find((f) => f.id === fieldId);
    if (!fieldData) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "field",
        tid: tableData.id,
        fid: fieldData.id,
        undo: { primary: fieldData.primary },
        redo: { primary: !fieldData.primary },
        message: t("edit_table", {
          tableName: tableData.name,
          extra: "[field]",
        }),
      },
    ]);
    setRedoStack([]);
    updateField(tableData.id, fieldData.id, { primary: !fieldData.primary });
  };

  const applyFieldOrder = (fields, from, to) => {
    const next = [...fields];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  };

  const reorderField = (sourceId, targetId) => {
    const ids = tableData.fields.map((f) => f.id);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from === -1 || to === -1 || from === to) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "fields_reorder",
        tid: tableData.id,
        from,
        to,
        message: t("edit_table", {
          tableName: tableData.name,
          extra: "[reorder fields]",
        }),
      },
    ]);
    setRedoStack([]);
    updateTable(tableData.id, {
      fields: applyFieldOrder(tableData.fields, from, to),
    });
  };

  const commitFieldName = (fieldData, value) => {
    setEditingFieldId(null);
    const name = value.trim();
    if (!name || name === fieldData.name) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.TABLE,
        component: "field",
        tid: tableData.id,
        fid: fieldData.id,
        undo: { name: fieldData.name },
        redo: { name },
        message: t("edit_table", {
          tableName: tableData.name,
          extra: "[field]",
        }),
      },
    ]);
    setRedoStack([]);
    updateField(tableData.id, fieldData.id, { name });
  };

  const handleRowPointerDown = (e, fieldData) => {
    if (!e.isPrimary || (e.button !== undefined && e.button !== 0)) return;
    // The row owns its gestures; the canvas must not drag the table with it.
    e.stopPropagation();
    if (layout.readOnly) return;
    // A row is its own selection target, not the card it sits in.
    setBulkSelectedElements([]);
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.FIELD,
      id: tableData.id,
      fid: fieldData.id,
      open: false,
    }));
    rowDragRef.current = { fieldId: fieldData.id, targetId: null };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const handleRowPointerMove = (e) => {
    const drag = rowDragRef.current;
    if (!drag) return;
    const row = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest?.("[data-field-row]");
    const targetId = row?.getAttribute("data-field-id") ?? null;
    drag.targetId = targetId;
    setDropTargetId(targetId === drag.fieldId ? null : targetId);
  };

  const handleRowPointerUp = () => {
    const drag = rowDragRef.current;
    rowDragRef.current = null;
    setDropTargetId(null);
    if (!drag || !drag.targetId) return;
    reorderField(drag.fieldId, drag.targetId);
  };

  if (tableData.hidden) return null;

  // the header is a pale tint of the table colour, so dark text always reads
  const headerTextColor = "#1c1c1f";
  const tableLabel = tableData.name?.trim() ? tableData.name : "(unnamed)";

  return (
    <>
      <foreignObject
        key={tableData.id}
        x={tableData.x - shadowInset}
        y={tableData.y - shadowInset}
        width={width + shadowInset * 2}
        height={height + shadowInset * 2}
        onPointerDown={() => onPointerDown(tableData, ObjectType.TABLE)}
        onPointerEnter={(e) => e.isPrimary && setHovered(true)}
        onPointerLeave={(e) => e.isPrimary && setHovered(false)}
      >
        <div className="pointer-events-none" style={{ padding: shadowInset }}>
          <div
            ref={tableCardRef}
            onPointerDown={(e) => {
              // The right button opens the card menu instead of panning.
              if (e.button === 2) e.stopPropagation();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setTableMenu({ x: e.clientX, y: e.clientY });
            }}
            onPointerEnter={(e) => {
              if (!e.isPrimary) return;
              setHoveredTable({ tableId: tableData.id, fieldId: null });
            }}
            onPointerLeave={(e) => {
              if (!e.isPrimary) return;
              setHoveredTable({ tableId: null, fieldId: null });
            }}
            className={`pointer-events-auto cursor-move shadow-[0_2px_6px_rgb(0_0_0/0.12)] border
               select-none w-full ${
                 settings.mode === "light"
                   ? "bg-white text-zinc-800"
                   : "bg-zinc-900 text-zinc-200"
               } ${
                 resizeEngaged
                   ? "border-dashed border-blue-500"
                   : isSelected
                     ? "border-blue-500"
                     : ""
               }`}
            style={{
              direction: "ltr",
              borderColor:
                isSelected || resizeEngaged ? undefined : tableBorderColor,
            }}
          >
            <div
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (layout.readOnly) return;
                setEditingFieldId(null);
                setFieldDraft(tableData.name ?? "");
                setEditingTableName(true);
              }}
              className="group"
              style={{
                display: "flex",
                alignItems: "center",
                height: titleHeight,
                boxSizing: "border-box",
                fontWeight: 700,
                backgroundColor: tableHeaderTint,
                color: headerTextColor,
                borderBottom:
                  visibleFieldEntries.length === 0
                    ? "none"
                    : `1px solid ${tableBorderColor}`,
              }}
            >
              {/* Balances the note button so the title stays centred. */}
              <div aria-hidden style={{ flexShrink: 0, width: 40 }} />
              <div
                style={{
                  flex: 1,
                  minWidth: 0,
                  padding: "0 4px",
                  textAlign: "center",
                  lineHeight: "24px",
                  fontSize: tableTitleFontSize,
                  overflow: "hidden",
                }}
              >
                {editingTableName ? (
                  <textarea
                    autoFocus
                    value={fieldDraft}
                    rows={1}
                    onFocus={(e) => e.target.select()}
                    onPointerDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onChange={(e) => setFieldDraft(e.target.value)}
                    onBlur={(e) => commitTableName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        commitTableName(e.currentTarget.value);
                      } else if (e.key === "Escape") {
                        setEditingTableName(false);
                      }
                    }}
                    style={{
                      width: "100%",
                      height: "100%",
                      resize: "none",
                      overflow: "hidden",
                      whiteSpace: "pre-wrap",
                      overflowWrap: "anywhere",
                      textAlign: "center",
                      fontWeight: 700,
                      fontSize: tableTitleFontSize,
                      lineHeight: "24px",
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      color: "inherit",
                      padding: 0,
                    }}
                  />
                ) : (
                  <MarkdownView source={tableLabel} compact />
                )}
              </div>
              <div
                ref={noteButtonRef}
                role="button"
                tabIndex={0}
                aria-label={t("table_note")}
                title={t("table_note")}
                className="shrink-0 flex items-center justify-center"
                style={{
                  marginRight: 4,
                  width: 36,
                  height: 36,
                  // CSS opacity is discarded by the Tauri WebKit view, so each
                  // level is #239144 mixed into the header colour at that amount.
                  color: noteIconColor(
                    hasTableNote(tableData.note),
                    noteIconHover,
                  ),
                  cursor: "pointer",
                }}
                onPointerEnter={() => setNoteIconHover(true)}
                onPointerLeave={() => setNoteIconHover(false)}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (
                    !e.isPrimary ||
                    (e.button !== undefined && e.button !== 0)
                  )
                    return;
                  // A press outside the popover closes it. This control is
                  // outside, so the same press would otherwise reopen it.
                  if (noteOpen) return;
                  setOpenFieldNoteId(null);
                  setNoteOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.stopPropagation();
                  setOpenFieldNoteId(null);
                  setNoteOpen((open) => !open);
                }}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <IconArticle style={{ fontSize: 30 }} />
              </div>
            </div>
            {tableData.comment && settings.showComments && (
              <div className="text-xs px-3 pb-3 break-words line-clamp-5 leading-4">
                <MarkdownView source={tableData.comment} compact />
              </div>
            )}

            {visibleFieldEntries.map(({ field: e }, i) => field(e, i))}
          </div>
        </div>
      </foreignObject>
      {fieldMenu &&
        createPortal(
          <div
            className="fixed inset-0"
            style={{ zIndex: 1000 }}
            onPointerDown={() => setFieldMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setFieldMenu(null);
            }}
          >
            <div
              className="absolute popover-theme border border-color rounded-md shadow-lg py-1 w-48"
              style={{ left: fieldMenu.x, top: fieldMenu.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                onClick={() => {
                  toggleFieldPrimary(fieldMenu.fieldId);
                  setFieldMenu(null);
                }}
              >
                <IconKeyStroked size="small" />
                {t("primary")}
                {tableData.fields.find((f) => f.id === fieldMenu.fieldId)
                  ?.primary && <span className="ms-auto">✓</span>}
              </button>
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                onClick={() => {
                  const field = tableData.fields.find(
                    (item) => item.id === fieldMenu.fieldId,
                  );
                  if (field) beginFieldEdit(field);
                  setFieldMenu(null);
                }}
              >
                <IconEditStroked size="small" />
                {t("rename")}
              </button>
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                disabled={layout.readOnly}
                onClick={() => {
                  duplicateField(tableData.id, fieldMenu.fieldId);
                  setFieldMenu(null);
                }}
              >
                <IconCopyStroked size="small" />
                {t("duplicate_row")}
              </button>
              <div className="border-t border-color my-1" />
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1 text-red-600"
                disabled={layout.readOnly}
                onClick={() => {
                  const field = tableData.fields.find(
                    (f) => f.id === fieldMenu.fieldId,
                  );
                  if (field) deleteField(field, tableData.id);
                  setFieldMenu(null);
                }}
              >
                <IconDeleteStroked size="small" />
                {t("delete")}
              </button>
            </div>
          </div>,
          document.body,
        )}
      {tableMenu &&
        createPortal(
          <div
            className="fixed inset-0"
            style={{ zIndex: 1000 }}
            onPointerDown={() => setTableMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setTableMenu(null);
            }}
          >
            <div
              className="absolute popover-theme border border-color rounded-md shadow-lg py-1 w-56"
              style={{ left: tableMenu.x, top: tableMenu.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                onClick={() => {
                  setEditingTableName(true);
                  setTableMenu(null);
                }}
              >
                <IconEditStroked size="small" />
                {t("rename")}
              </button>
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                disabled={layout.readOnly}
                onClick={() => {
                  duplicateTable(tableData.id);
                  setTableMenu(null);
                }}
              >
                <IconCopyStroked size="small" />
                {t("duplicate_table")}
              </button>
              <div className="border-t border-color my-1" />
              <div className="px-3 py-1 text-xs font-semibold opacity-70">
                {t("class_relationship")}
              </div>
              {classRelationshipKinds.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1"
                  disabled={layout.readOnly}
                  onClick={() => {
                    onStartClassLink?.(tableData.id, kind);
                    setTableMenu(null);
                  }}
                >
                  <span
                    className="shrink-0 text-center"
                    style={{ width: 12, color: tableBorderColor, fontSize: 11 }}
                  >
                    {classKindGlyphs[kind]}
                  </span>
                  {relationshipKindLabels[kind]}
                </button>
              ))}
              <div className="border-t border-color my-1" />
              <button
                type="button"
                className="w-full flex items-center gap-2 px-3 py-1.5 text-left hover-1 text-red-600"
                disabled={layout.readOnly}
                onClick={() => {
                  deleteTable(tableData.id);
                  setTableMenu(null);
                }}
              >
                <IconDeleteStroked size="small" />
                {t("delete")}
              </button>
            </div>
          </div>,
          document.body,
        )}
      {noteOpen && (
        <TableNotePopover
          table={tableData}
          anchorRef={noteButtonRef}
          cardRef={tableCardRef}
          onClose={() => setNoteOpen(false)}
        />
      )}
      {openField && (
        <TableNotePopover
          table={tableData}
          field={openField}
          anchorRef={fieldNoteAnchorRef}
          pinToCard={false}
          onClose={() => setOpenFieldNoteId(null)}
        />
      )}
      {!layout.readOnly && (
        <ResizeHandles
          x={tableData.x}
          y={tableData.y}
          width={width}
          height={height}
          visible={hovered}
          onResize={resizeTable}
          onResizeEnd={commitResize}
          onEngagedChange={setResizeEngaged}
        />
      )}
    </>
  );

  function field(fieldData, index) {
    const showFieldComment = fieldData.comment && settings.showComments;
    const isFieldSelected =
      selectedElement.element === ObjectType.FIELD &&
      selectedElement.id === tableData.id &&
      selectedElement.fid === fieldData.id;
    return (
      <div
        key={fieldData.id ?? index}
        data-field-row=""
        data-field-id={fieldData.id}
        className={`group/row w-full overflow-hidden ${
          dropTargetId === fieldData.id ? "border-t-2 border-t-sky-500" : ""
        }`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (layout.readOnly) return;
          beginFieldEdit(fieldData);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (layout.readOnly) return;
          setFieldMenu({ x: e.clientX, y: e.clientY, fieldId: fieldData.id });
        }}
        onPointerEnter={(e) => {
          if (!e.isPrimary) return;

          setHoveredTable({
            tableId: tableData.id,
            fieldId: fieldData.id,
          });
        }}
        onPointerLeave={(e) => {
          if (!e.isPrimary) return;

          setHoveredTable({
            tableId: null,
            fieldId: null,
          });
        }}
        onPointerDown={(e) => {
          // Required for onPointerLeave to trigger when a touch pointer leaves
          // https://stackoverflow.com/a/70976017/1137077
          e.target.releasePointerCapture(e.pointerId);
          handleRowPointerDown(e, fieldData);
        }}
        onPointerMove={handleRowPointerMove}
        onPointerUp={handleRowPointerUp}
        onPointerCancel={handleRowPointerUp}
      >
        <div
          style={{
            height:
              editingFieldId === fieldData.id
                ? getFieldTextHeight(fieldDraft, width, { editing: true })
                : getFieldTextHeight(fieldData.name, width, {
                    primary: fieldData.primary,
                  }),
            fontSize: tableFieldFontSize,
            ...(isFieldSelected
              ? { boxShadow: "inset 3px 0 0 0 #0284c7" }
              : {}),
          }}
          className={`px-2 flex justify-between items-center gap-1 transition-colors ${
            isFieldSelected ? "bg-sky-100" : "group-hover/row:bg-sky-50"
          }`}
        >
          {editingFieldId === fieldData.id ? (
            <textarea
              ref={renameInputRef}
              value={fieldDraft}
              rows={1}
              className="min-w-0 h-full flex-1 resize-none bg-transparent font-inherit outline-none"
              style={{
                lineHeight: "22px",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                overflow: "hidden",
                padding: "11px 0",
                boxSizing: "border-box",
              }}
              onChange={(e) => setFieldDraft(e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onBlur={(e) => commitFieldName(fieldData, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  commitFieldName(fieldData, fieldDraft);
                } else if (e.key === "Escape") {
                  setEditingFieldId(null);
                }
              }}
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              <button
                type="button"
                aria-label={t("add_relationship")}
                title={t("add_relationship")}
                className={`shrink-0 w-[10px] h-[10px] rounded-full bg-[#2f68adcc] transition-opacity ${
                  isFieldSelected
                    ? "opacity-100"
                    : "opacity-0 pointer-events-none group-hover/row:opacity-100 group-hover/row:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto"
                }`}
                onPointerDown={(e) => {
                  if (!e.isPrimary) return;

                  e.stopPropagation();
                  handleGripField();
                  const fieldY =
                    tableData.y +
                    getFieldOffsetY(
                      visibleFields,
                      index,
                      width,
                      settings.showComments,
                    ) +
                    getTableTitleHeight(tableData.name, width) +
                    tableColorStripHeight +
                    getCommentHeight(
                      tableData.comment,
                      width,
                      settings.showComments,
                    ) +
                    getFieldTextHeight(fieldData.name, width, {
                      primary: fieldData.primary,
                    }) /
                      2;
                  setLinkingLine((prev) => ({
                    ...prev,
                    startFieldId: fieldData.id,
                    startTableId: tableData.id,
                    startX: tableData.x + 15,
                    startY: fieldY,
                    endX: tableData.x + 15,
                    endY: fieldY,
                  }));
                }}
              />
              <div
                className="min-w-0 flex-1"
                style={{ lineHeight: "22px", overflowWrap: "anywhere" }}
                title={fieldData.name}
              >
                <MarkdownView source={fieldData.name} compact />
              </div>
            </div>
          )}
          {editingFieldId !== fieldData.id && (
            <div className="flex items-center shrink-0">
              {fieldData.primary && (
                <span className="text-zinc-400">
                  <IconKeyStroked />
                </span>
              )}
              <div
                ref={(node) => {
                  if (node && openFieldNoteId === fieldData.id) {
                    fieldNoteAnchorRef.current = node;
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={t("table_note")}
                title={t("table_note")}
                className="shrink-0 flex items-center justify-center"
                style={{
                  marginRight: 2,
                  width: 32,
                  height: 32,
                  color: fieldNoteIconColor(
                    hasTableNote(fieldData.note),
                    fieldNoteHoverId === fieldData.id,
                    settings.mode === "light" ||
                      isFieldSelected ||
                      fieldNoteHoverId === fieldData.id,
                  ),
                  cursor: "pointer",
                }}
                onPointerEnter={() => setFieldNoteHoverId(fieldData.id)}
                onPointerLeave={() =>
                  setFieldNoteHoverId((current) =>
                    current === fieldData.id ? null : current,
                  )
                }
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (
                    !e.isPrimary ||
                    (e.button !== undefined && e.button !== 0)
                  )
                    return;
                  if (openFieldNoteId === fieldData.id) return;
                  setNoteOpen(false);
                  setOpenFieldNoteId(fieldData.id);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  e.stopPropagation();
                  setNoteOpen(false);
                  setOpenFieldNoteId((current) =>
                    current === fieldData.id ? null : fieldData.id,
                  );
                }}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <IconArticle style={{ fontSize: 22 }} />
              </div>
            </div>
          )}
        </div>
        {showFieldComment && (
          <div className="ms-3 px-3 pb-3">
            <div
              className={`text-xs break-words line-clamp-2 leading-4 ${settings.mode === "light" ? "text-zinc-600" : "text-zinc-200"}`}
            >
              <MarkdownView source={fieldData.comment} compact />
            </div>
          </div>
        )}
      </div>
    );
  }
});
