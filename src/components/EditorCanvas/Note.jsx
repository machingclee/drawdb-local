import { memo, useMemo, useState, useRef, useEffect } from "react";
import { Action, ObjectType, State } from "../../data/constants";
import { Button, ButtonGroup, SideSheet } from "@douyinfe/semi-ui";
import { IconEdit } from "@douyinfe/semi-icons";
import {
  useLayout,
  useUndoRedo,
  useSelect,
  useNotes,
  useSaveState,
  useTransform,
  useSettings,
} from "../../hooks";
import { useTranslation } from "react-i18next";
import {
  noteWidth,
  noteRadius,
  noteFold,
  noteContentOffset,
} from "../../data/constants";
import NoteFields from "../EditorSidePanel/NotesTab/NoteFields";

export function NoteEditSheet() {
  const { selectedElement, setSelectedElement } = useSelect();
  const { notes } = useNotes();
  const { setSaveState } = useSaveState();
  const { t } = useTranslation();

  const note =
    selectedElement.element === ObjectType.NOTE && selectedElement.open
      ? notes.find((n) => n.id === selectedElement.id)
      : null;

  return (
    <SideSheet
      title={t("edit")}
      size="small"
      visible={Boolean(note)}
      onCancel={() => {
        setSelectedElement((prev) => ({
          ...prev,
          open: false,
        }));
        setSaveState(State.SAVING);
      }}
      style={{ paddingBottom: "16px" }}
    >
      <div className="sidesheet-theme">
        {note && <NoteFields data={note} />}
      </div>
    </SideSheet>
  );
}

export default memo(function Note({ data, onPointerDown }) {
  const [editField, setEditField] = useState({});
  const [hovered, setHovered] = useState(false);
  const [resizing, setResizing] = useState(false);
  // While the caret is in the note, pointer presses select text instead of
  // dragging the note around.
  const [editing, setEditing] = useState(false);
  const textareaRef = useRef(null);
  const textRef = useRef(null);
  const pendingCaretRef = useRef(null);
  const initialWidthRef = useRef(data.width ?? noteWidth);
  const initialXRef = useRef(data.x);
  const { layout } = useLayout();
  const { t } = useTranslation();
  const { updateNote } = useNotes();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { transform } = useTransform();
  const { settings } = useSettings();
  const { selectedElement, setSelectedElement, bulkSelectedElements } =
    useSelect();
  const handleChange = (e) => {
    const textarea = document.getElementById(`note_${data.id}`);
    if (!textarea) return;
    textarea.style.height = "0";
    textarea.style.height = textarea.scrollHeight + "px";
    const newHeight = textarea.scrollHeight + noteContentOffset;
    const updates = { content: e.target.value };
    if (newHeight !== data.height) {
      updates.height = newHeight;
    }
    updateNote(data.id, updates);
  };

  const handleBlur = (e) => {
    if (e.target.value === editField.content) return;
    const textarea = document.getElementById(`note_${data.id}`);
    textarea.style.height = "0";
    textarea.style.height = textarea.scrollHeight + "px";
    const newHeight = textarea.scrollHeight + noteContentOffset;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.NOTE,
        nid: data.id,
        undo: editField,
        redo: { content: e.target.value, height: newHeight },
        message: t("edit_note", {
          noteTitle: e.target.value,
          extra: "[content]",
        }),
      },
    ]);
    setRedoStack([]);
  };

  // The detail drawer (title, colour, delete) opened by the pencil button.
  const edit = () => {
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.NOTE,
      id: data.id,
      open: true,
    }));
  };

  // Double-clicking the card puts the caret in its text so the note can be
  // edited in place, the same way a table name is edited by double-clicking it.
  const startEditing = (e) => {
    if (layout.readOnly) return;
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.NOTE,
      id: data.id,
      open: false,
    }));
    if (editing) return;
    pendingCaretRef.current =
      e && e.clientX !== undefined ? caretOffsetAt(e.clientX, e.clientY) : null;
    setEditing(true);
  };

  // The caret position inside the rendered text, so a double-click lands where
  // the user pointed instead of always jumping to the end.
  const caretOffsetAt = (x, y) => {
    if (typeof document.caretRangeFromPoint !== "function") return null;
    const range = document.caretRangeFromPoint(x, y);
    const node = range?.startContainer;
    if (!node) return null;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = textRef.current?.firstChild;
      return node === text ? range.startOffset : null;
    }
    return null;
  };

  // The textarea only exists while the note is being edited, so focus it after
  // React has mounted it.
  useEffect(() => {
    if (!editing) return;
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus({ preventScroll: true });
    const caret = pendingCaretRef.current;
    const position =
      caret === null || caret === undefined ? textarea.value.length : caret;
    textarea.setSelectionRange(position, position);
    pendingCaretRef.current = null;
  }, [editing]);

  const isSelected = useMemo(() => {
    return (
      (selectedElement.id === data.id &&
        selectedElement.element === ObjectType.NOTE) ||
      bulkSelectedElements.some(
        (e) => e.type === ObjectType.NOTE && e.id === data.id,
      )
    );
  }, [selectedElement, data, bulkSelectedElements]);

  const width = data.width ?? noteWidth;
  const MIN_NOTE_WIDTH = 120;

  // Keep the card tall enough for its text, whether it is rendered as text or
  // as the editing textarea.
  useEffect(() => {
    const element = editing ? textareaRef.current : textRef.current;
    if (!element) return;

    let contentHeight;
    if (element.tagName === "TEXTAREA") {
      element.style.height = "0";
      contentHeight = element.scrollHeight;
      element.style.height = contentHeight + "px";
    } else {
      contentHeight = element.offsetHeight;
    }

    const newHeight = contentHeight + noteContentOffset;
    if (newHeight === data.height) return;

    updateNote(data.id, { height: newHeight });
  }, [data.id, data.width, data.height, data.content, editing, updateNote]);

  return (
    <g
      onPointerEnter={(e) => e.isPrimary && setHovered(true)}
      onPointerLeave={(e) => e.isPrimary && setHovered(false)}
      onPointerDown={(e) => {
        // Required for onPointerLeave to trigger when a touch pointer leaves
        // https://stackoverflow.com/a/70976017/1137077
        e.target.releasePointerCapture(e.pointerId);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        startEditing(e);
      }}
    >
      <path
        d={`M${data.x + noteFold} ${data.y} L${data.x + width - noteRadius} ${
          data.y
        } A${noteRadius} ${noteRadius} 0 0 1 ${data.x + width} ${data.y + noteRadius} L${data.x + width} ${
          data.y + data.height - noteRadius
        } A${noteRadius} ${noteRadius} 0 0 1 ${data.x + width - noteRadius} ${data.y + data.height} L${
          data.x + noteRadius
        } ${data.y + data.height} A${noteRadius} ${noteRadius} 0 0 1 ${data.x} ${
          data.y + data.height - noteRadius
        } L${data.x} ${data.y + noteFold}`}
        fill={data.color}
        stroke={
          hovered
            ? "rgb(59 130 246)"
            : isSelected
              ? "rgb(59 130 246)"
              : "rgb(168 162 158)"
        }
        strokeDasharray={hovered ? 5 : 0}
        strokeLinejoin="round"
        strokeWidth="2"
      />
      <path
        d={`M${data.x} ${data.y + noteFold} L${data.x + noteFold - noteRadius} ${
          data.y + noteFold
        } A${noteRadius} ${noteRadius} 0 0 0 ${data.x + noteFold} ${data.y + noteFold - noteRadius} L${
          data.x + noteFold
        } ${data.y} L${data.x} ${data.y + noteFold} Z`}
        fill={data.color}
        stroke={
          hovered
            ? "rgb(59 130 246)"
            : isSelected
              ? "rgb(59 130 246)"
              : "rgb(168 162 158)"
        }
        strokeDasharray={hovered ? 5 : 0}
        strokeLinejoin="round"
        strokeWidth="2"
      />

      {!layout.readOnly && hovered && (
        <g style={{ pointerEvents: "none" }}>
          <circle
            cx={data.x}
            cy={data.y + data.height / 2}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            opacity={1}
          />
          <circle
            cx={data.x + width}
            cy={data.y + data.height / 2}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            opacity={1}
          />
        </g>
      )}
      {!layout.readOnly && (
        <rect
          x={data.x - 4}
          y={data.y + 8}
          width={8}
          height={Math.max(0, data.height - 16)}
          fill="transparent"
          stroke="transparent"
          style={{ cursor: "ew-resize" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            initialWidthRef.current = data.width ?? noteWidth;
            initialXRef.current = data.x;
            setResizing(true);
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!resizing) return;
            const delta = e.movementX / (transform?.zoom || 1);
            const currentWidth = data.width ?? noteWidth;
            let proposedWidth = currentWidth - delta;
            let proposedX = data.x + delta;
            if (proposedWidth < MIN_NOTE_WIDTH) {
              const clampDelta = currentWidth - MIN_NOTE_WIDTH;
              proposedWidth = MIN_NOTE_WIDTH;
              proposedX = data.x + clampDelta;
            }
            if (proposedWidth !== data.width || proposedX !== data.x) {
              updateNote(data.id, { width: proposedWidth, x: proposedX });
            }
          }}
          onPointerUp={(e) => {
            if (!resizing) return;
            setResizing(false);
            e.stopPropagation();
            const finalWidth = data.width ?? noteWidth;
            const finalX = data.x;
            const startWidth = initialWidthRef.current;
            const startX = initialXRef.current;
            if (finalWidth !== startWidth || finalX !== startX) {
              setUndoStack((prev) => [
                ...prev,
                {
                  action: Action.EDIT,
                  element: ObjectType.NOTE,
                  nid: data.id,
                  undo: { width: startWidth, x: startX },
                  redo: { width: finalWidth, x: finalX },
                  message: t("edit_note", {
                    noteTitle: data.title,
                    extra: "[width/x]",
                  }),
                },
              ]);
              setRedoStack([]);
            }
          }}
        />
      )}

      {!layout.readOnly && (
        <rect
          x={data.x + width - 4}
          y={data.y + 8}
          width={8}
          height={Math.max(0, data.height - 16)}
          fill="transparent"
          stroke="transparent"
          style={{ cursor: "ew-resize" }}
          onPointerDown={(e) => {
            e.stopPropagation();
            initialWidthRef.current = data.width ?? noteWidth;
            setResizing(true);
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!resizing) return;
            const delta = e.movementX / (transform?.zoom || 1);
            const next = Math.max(
              MIN_NOTE_WIDTH,
              (data.width ?? noteWidth) + delta,
            );
            if (next !== data.width) {
              updateNote(data.id, { width: next });
            }
          }}
          onPointerUp={(e) => {
            if (!resizing) return;
            setResizing(false);
            e.stopPropagation();
            const finalWidth = data.width ?? noteWidth;
            const startWidth = initialWidthRef.current;
            if (finalWidth !== startWidth) {
              setUndoStack((prev) => [
                ...prev,
                {
                  action: Action.EDIT,
                  element: ObjectType.NOTE,
                  nid: data.id,
                  undo: { width: startWidth },
                  redo: { width: finalWidth },
                  message: t("edit_note", {
                    noteTitle: data.title,
                    extra: "[width]",
                  }),
                },
              ]);
              setRedoStack([]);
            }
          }}
        />
      )}
      <foreignObject
        x={data.x}
        y={data.y}
        width={width}
        height={data.height}
        onPointerDown={() => onPointerDown(data, ObjectType.NOTE)}
      >
        {/*
          The card content must stay statically positioned: a positioned element
          inside a foreignObject is painted at its untransformed diagram
          coordinates by WebKit, which puts the text (and the editing textarea)
          somewhere else on the canvas.
        */}
        <div
          className="text-gray-900 select-none w-full h-full cursor-move px-3 pb-2"
          onDoubleClick={(e) => {
            e.stopPropagation();
            startEditing(e);
          }}
        >
          {/*
            The title sits in the strip taken by the folded corner, so it costs
            no extra height and the content still starts noteContentOffset from
            the top. It is clipped to one line for that reason.
          */}
          <div className="h-6 ms-5 flex items-center overflow-hidden">
            <span className="truncate text-xs font-semibold">{data.title}</span>
          </div>
          {editing ? (
            <textarea
              ref={textareaRef}
              id={`note_${data.id}`}
              readOnly={layout.readOnly}
              value={data.content}
              onChange={handleChange}
              onFocus={(e) =>
                setEditField({
                  content: e.target.value,
                  height: data.height,
                })
              }
              onBlur={(e) => {
                setEditing(false);
                handleBlur(e);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Escape") e.currentTarget.blur();
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              className="w-full resize-none outline-hidden overflow-y-hidden border-none select-text"
              style={{ backgroundColor: data.color }}
            />
          ) : (
            <div
              ref={textRef}
              id={`note_text_${data.id}`}
              className="w-full whitespace-pre-wrap break-words"
              style={{ minHeight: 24 }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startEditing(e);
              }}
            >
              {data.content}
            </div>
          )}
        </div>
      </foreignObject>
      {!layout.readOnly &&
        (hovered ||
          (selectedElement.element === ObjectType.NOTE &&
            selectedElement.id === data.id &&
            selectedElement.open)) && (
          <foreignObject
            x={data.x + width - 32}
            y={data.y + 1}
            width={30}
            height={24}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div>
              <ButtonGroup
                type="tertiary"
                size="small"
                aria-label={t("note_actions")}
              >
                <Button
                  size="small"
                  type="tertiary"
                  icon={<IconEdit size="small" />}
                  title={t("edit")}
                  onClick={edit}
                  disabled={layout.readOnly}
                />
              </ButtonGroup>
            </div>
          </foreignObject>
        )}
    </g>
  );
});
