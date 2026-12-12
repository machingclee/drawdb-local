import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Action, ObjectType } from "../../data/constants";
import { DiagramActionsContext } from "../../context/DiagramContext";
import { UndoRedoActionsContext } from "../../context/UndoRedoContext";
import { useLayout, useTransform } from "../../hooks";
import { hasTableNote } from "../../utils/markdown";
import MarkdownView from "../MarkdownView";

const POPOVER_WIDTH = 340;
const memoPaper = "#f3fbea";
const memoEdge = "#b7d7a8";
const memoInk = "#1d3b24";

function readAnchor(anchorRef, cardRef, pinToCard) {
  const rect = anchorRef.current?.getBoundingClientRect();
  if (!rect || rect.width === 0 || rect.height === 0) return null;
  let top = rect.top;
  let right = rect.right;
  const card = cardRef?.current?.getBoundingClientRect();
  const hasCard = card && card.width > 0 && card.height > 0;
  // Always sit a fixed distance from the table's right edge, not from the
  // icon that opened the note (its x differs between the header and rows).
  if (hasCard) right = card.right;
  // The header button is centred in the title row, so its top sits below
  // the table. Pin that card to the table's top edge instead.
  if (pinToCard && hasCard) top = card.top;
  return {
    left: rect.left,
    top,
    right,
    bottom: rect.bottom,
  };
}

function placePopover(anchor, zoom) {
  const screenMargin = 8;
  const gap = 8 * zoom;
  // Stay on the table's right. Flipping left would lay the card over the
  // table it belongs to, which gets worse as zoom grows the card.
  let left = Math.max(screenMargin, anchor.right + gap);

  // Header plus footer, in the popover's own unscaled pixels.
  const chrome = 72;
  const minVisual = (chrome + 120) * zoom;
  let top = anchor.top;
  const maxTop = window.innerHeight - screenMargin - minVisual;
  if (top > maxTop) top = Math.max(screenMargin, maxTop);
  const available = window.innerHeight - screenMargin - top;
  const maxBody = Math.max(120, available / zoom - chrome);
  return { left, top, maxBody };
}

export default function TableNotePopover({
  table,
  field = null,
  anchorRef,
  cardRef,
  pinToCard = true,
  onClose,
}) {
  const { t } = useTranslation();
  const { layout } = useLayout();
  const { transform } = useTransform();
  const { updateTable, updateField } = useContext(DiagramActionsContext);
  const { setUndoStack, setRedoStack } = useContext(UndoRedoActionsContext);
  const source = field ?? table;
  const saved = typeof source.note === "string" ? source.note : "";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(saved);
  const textareaRef = useRef(null);
  const dialogRef = useRef(null);
  const saveRef = useRef(() => {});
  const onCloseRef = useRef(onClose);
  const zoom = transform.zoom || 1;
  const [anchor, setAnchor] = useState(() =>
    readAnchor(anchorRef, cardRef, pinToCard),
  );
  const title = field?.name
    ? `${t("table_note")} · ${field.name}`
    : t("table_note");

  onCloseRef.current = onClose;

  // The table is drawn in the canvas viewBox, so its screen size follows zoom.
  // This card is portaled to the page and would otherwise stay a fixed size.
  useLayoutEffect(() => {
    const sync = () => setAnchor(readAnchor(anchorRef, cardRef, pinToCard));
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [
    anchorRef,
    cardRef,
    pinToCard,
    field?.id,
    zoom,
    transform.pan.x,
    transform.pan.y,
  ]);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (dialogRef.current?.contains(event.target)) return;
      // Another note's icon: close this one but let the press through so
      // that note opens right away.
      if (event.target?.closest?.("[data-note-trigger]")) {
        onCloseRef.current();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    const onContextMenu = (event) => {
      event.preventDefault();
      event.stopPropagation();
      onCloseRef.current();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, []);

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
        field
          ? {
              action: Action.EDIT,
              element: ObjectType.TABLE,
              component: "field",
              tid: table.id,
              fid: field.id,
              undo: { note: saved },
              redo: { note: draft },
              message: t("edit_table", {
                tableName: table.name,
                extra: `[${field.name} note]`,
              }),
            }
          : {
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
      if (field) updateField(table.id, field.id, { note: draft });
      else updateTable(table.id, { note: draft });
    }
    setEditing(false);
    onCloseRef.current();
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

  if (!anchor) return null;
  const { left, top, maxBody } = placePopover(anchor, zoom);

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-label={title}
      className="fixed"
      style={{ left, top, zIndex: 1000 }}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      {/* CSS `zoom` re-lays out and re-rasterizes text at the final size.
          transform: scale() would stretch a cached bitmap and blur it. */}
      <div
        className="border rounded-md shadow-lg flex flex-col"
        style={{
          width: POPOVER_WIDTH,
          zoom,
          backgroundColor: memoPaper,
          color: memoInk,
          borderColor: memoEdge,
        }}
      >
        <div
          className="flex items-center gap-2 px-3 py-2 border-b"
          style={{ borderColor: memoEdge, backgroundColor: "#e5f6d8" }}
        >
          <span className="text-sm font-semibold truncate">{title}</span>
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
