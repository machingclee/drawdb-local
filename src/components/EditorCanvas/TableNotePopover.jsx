import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Action, ObjectType } from "../../data/constants";
import { DiagramActionsContext } from "../../context/DiagramContext";
import { UndoRedoActionsContext } from "../../context/UndoRedoContext";
import { useLayout } from "../../hooks";
import { hasTableNote } from "../../utils/markdown";
import MarkdownView from "../MarkdownView";

const POPOVER_WIDTH = 340;
const memoPaper = "#f3fbea";
const memoEdge = "#b7d7a8";
const memoInk = "#1d3b24";

function placePopover(anchor) {
  const margin = 8;
  let left = anchor.right + margin;
  if (left + POPOVER_WIDTH > window.innerWidth - margin) {
    left = anchor.left - POPOVER_WIDTH - margin;
  }
  left = Math.max(
    margin,
    Math.min(left, window.innerWidth - POPOVER_WIDTH - margin),
  );
  const estimatedHeight = Math.min(380, window.innerHeight - margin * 2);
  let top = anchor.top;
  const maxTop = window.innerHeight - estimatedHeight - margin;
  if (top > maxTop) top = Math.max(margin, maxTop);
  const maxBody = Math.max(120, window.innerHeight - top - 96);
  return { left, top, maxBody };
}

export default function TableNotePopover({ table, anchor, onClose }) {
  const { t } = useTranslation();
  const { layout } = useLayout();
  const { updateTable } = useContext(DiagramActionsContext);
  const { setUndoStack, setRedoStack } = useContext(UndoRedoActionsContext);
  const saved = typeof table.note === "string" ? table.note : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(saved);
  const textareaRef = useRef(null);
  const saveRef = useRef(() => {});
  const { left, top, maxBody } = placePopover(anchor);

  useEffect(() => {
    if (!editing) setDraft(saved);
  }, [saved, editing]);

  useEffect(() => {
    if (!editing) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
  }, [editing]);

  const save = () => {
    if (layout.readOnly) return;
    if (draft !== saved) {
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.EDIT,
          element: ObjectType.TABLE,
          component: "self",
          tid: table.id,
          undo: { note: saved },
          redo: { note: draft },
          message: t("edit_table", {
            tableName: table.name,
            extra: "[note]",
          }),
        },
      ]);
      setRedoStack([]);
      updateTable(table.id, { note: draft });
    }
    setEditing(false);
  };

  saveRef.current = save;

  useEffect(() => {
    if (!editing) return undefined;
    const onKeyDown = (event) => {
      const saveShortcut =
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "s";
      if (saveShortcut) {
        event.preventDefault();
        event.stopPropagation();
        saveRef.current();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setDraft(saved);
        setEditing(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editing, saved]);

  const beginEdit = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (layout.readOnly) return;
    setEditing(true);
  };

  return createPortal(
    <div
      className="fixed inset-0"
      style={{ zIndex: 1000 }}
      onPointerDown={onClose}
      onWheel={(event) => event.stopPropagation()}
      onContextMenu={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={t("table_note")}
        className="absolute border rounded-md shadow-lg flex flex-col"
        style={{
          left,
          top,
          width: POPOVER_WIDTH,
          backgroundColor: memoPaper,
          color: memoInk,
          borderColor: memoEdge,
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onWheel={(event) => event.stopPropagation()}
      >
        <div
          className="flex items-center gap-2 px-3 py-2 border-b"
          style={{ borderColor: memoEdge, backgroundColor: "#e5f6d8" }}
        >
          <span className="text-sm font-semibold">{t("table_note")}</span>
          <button
            type="button"
            className="ms-auto text-xs font-semibold px-2 py-1 rounded text-white cursor-pointer disabled:opacity-40 disabled:cursor-default hover:brightness-95"
            style={{ backgroundColor: "#239144" }}
            disabled={layout.readOnly}
            onClick={save}
          >
            {t("save")}
          </button>
        </div>
        {editing ? (
          <textarea
            ref={textareaRef}
            className="table-note-editor w-full resize-y outline-none text-sm leading-relaxed px-3 py-2"
            style={{
              minHeight: 140,
              maxHeight: maxBody,
              backgroundColor: "transparent",
              color: memoInk,
            }}
            value={draft}
            spellCheck
            onChange={(event) => setDraft(event.target.value)}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ) : (
          <div
            className="px-3 py-2 overflow-auto"
            style={{ minHeight: 140, maxHeight: maxBody }}
            onDoubleClick={beginEdit}
          >
            {hasTableNote(saved) ? (
              <MarkdownView source={saved} />
            ) : (
              <p className="opacity-60 text-sm">{t("table_note_empty")}</p>
            )}
          </div>
        )}
        <div
          className="px-3 py-1.5 text-[11px] border-t"
          style={{ borderColor: memoEdge, color: "#4e7a45" }}
        >
          {editing ? t("table_note_edit_hint") : t("table_note_view_hint")}
        </div>
      </div>
    </div>,
    document.body,
  );
}
