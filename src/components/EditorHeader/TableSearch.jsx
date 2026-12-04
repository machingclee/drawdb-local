import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Action, ObjectType, State } from "../../data/constants";
import {
  useAreas,
  useDiagram,
  useSaveState,
  useSelect,
  useSettings,
  useTransform,
  useUndoRedo,
} from "../../hooks";
import { getTableCenter } from "../../utils/utils";

const regexSpecials = /[.*+?^${}()|[\]\\]/g;

// "a b c" matches a name containing those pieces in order: a.*b.*c
function filterTablesByName(tables, query) {
  const parts = query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.replace(regexSpecials, "\\$&"));
  if (parts.length === 0) return tables;
  const pattern = new RegExp(parts.join(".*"), "i");
  return tables.filter((table) => pattern.test(table.name ?? ""));
}

export default function TableSearch({ open, onClose }) {
  const { t } = useTranslation();
  const { tables, updateTable } = useDiagram();
  const { areas, updateArea } = useAreas();
  const { settings } = useSettings();
  const { setTransform } = useTransform();
  const { setSelectedElement, setBulkSelectedElements } = useSelect();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { setSaveState } = useSaveState();
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const matches = useMemo(
    () => filterTablesByName(tables, query),
    [tables, query],
  );
  const index =
    matches.length === 0 ? 0 : Math.min(activeIndex, matches.length - 1);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current
      ?.querySelector("[data-active='true']")
      ?.scrollIntoView({ block: "nearest" });
  }, [open, index, matches]);

  const move = (delta) => {
    if (matches.length === 0) return;
    setActiveIndex((current) => {
      const start = Math.min(current, matches.length - 1);
      return (start + delta + matches.length) % matches.length;
    });
  };

  const confirm = (table) => {
    if (!table) return;

    const edits = [];
    if (table.hidden) {
      updateTable(table.id, { hidden: false });
      edits.push({
        id: table.id,
        type: ObjectType.TABLE,
        undo: { hidden: true },
        redo: { hidden: false },
      });
    }
    const area = areas.find((item) => item.id === table.areaId && item.hidden);
    if (area) {
      updateArea(area.id, { hidden: false });
      edits.push({
        id: area.id,
        type: ObjectType.AREA,
        undo: { hidden: true },
        redo: { hidden: false },
      });
    }
    if (edits.length > 0) {
      setUndoStack((prev) => [
        ...prev,
        {
          action: Action.EDIT,
          bulk: true,
          message: t("edit_table", {
            tableName: table.name,
            extra: "[hidden]",
          }),
          elements: edits,
        },
      ]);
      setRedoStack([]);
      setSaveState(State.SAVING);
    }

    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.TABLE,
      id: table.id,
      fid: null,
      open: false,
    }));
    setBulkSelectedElements([
      {
        id: table.id,
        type: ObjectType.TABLE,
        currentCoords: { x: table.x, y: table.y },
        initialCoords: { x: table.x, y: table.y },
      },
    ]);
    setTransform({ pan: getTableCenter(table, settings.showComments) });
    onClose();
  };

  const onKeyDown = (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      move(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      e.stopPropagation();
      move(1);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      move(-1);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      confirm(matches[index]);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  if (!open) return null;

  return createPortal(
    <div className="fixed inset-0 z-[1100] bg-black/20" onMouseDown={onClose}>
      <div
        className="mx-auto mt-[12vh] w-[440px] max-w-[calc(100%-32px)] rounded-lg border border-color shadow-lg popover-theme overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={onKeyDown}
          placeholder={t("find_table_placeholder")}
          aria-label={t("find_table")}
          aria-controls="table-search-list"
          aria-activedescendant={
            matches.length > 0 ? `table-search-option-${index}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          className="w-full bg-transparent outline-none px-3 py-2.5 text-sm border-b border-color"
        />
        <div
          id="table-search-list"
          ref={listRef}
          role="listbox"
          aria-label={t("tables")}
          className="max-h-80 overflow-auto py-1"
        >
          {matches.length === 0 ? (
            <div className="px-3 py-2 text-sm opacity-60">{t("not_found")}</div>
          ) : (
            matches.map((table, itemIndex) => {
              const active = itemIndex === index;
              const concealed =
                table.hidden ||
                areas.some((area) => area.id === table.areaId && area.hidden);
              return (
                <button
                  key={table.id}
                  id={`table-search-option-${itemIndex}`}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-active={active ? "true" : "false"}
                  className={`w-full text-left px-3 py-1.5 text-sm flex items-center gap-2 ${
                    active ? "bg-[rgba(var(--semi-blue-5),0.16)]" : "hover-1"
                  }`}
                  onMouseEnter={() => setActiveIndex(itemIndex)}
                  onClick={() => confirm(table)}
                >
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                    {table.name}
                  </span>
                  {concealed && (
                    <span className="shrink-0 text-xs opacity-60">
                      {t("hidden")}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
        <div className="px-3 py-1.5 text-xs opacity-60 border-t border-color">
          {t("find_table_hint")}
        </div>
      </div>
    </div>,
    document.body,
  );
}
