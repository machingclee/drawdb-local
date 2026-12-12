import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Button, SideSheet } from "@douyinfe/semi-ui";
import { IconEyeClosed } from "@douyinfe/semi-icons";
import { Action, ObjectType, State } from "../../data/constants";
import {
  useCanvas,
  useLayout,
  useSettings,
  useSelect,
  useAreas,
  useAreaMembership,
  useSaveState,
  useUndoRedo,
} from "../../hooks";
import { useTranslation } from "react-i18next";
import { useHover } from "usehooks-ts";
import AreaProperties from "../EditorSidePanel/AreasTab/AreaProperties";

const collapsedHeight = 40;
const edgeHandleRadius = 6;
const edgeHit = edgeHandleRadius * 2 + 2;
const edgeInset = 6;

export function areaResizeCursor(dir) {
  switch (dir) {
    case "l":
    case "r":
      return "ew-resize";
    case "t":
    case "b":
      return "ns-resize";
    case "tr":
    case "bl":
      return "nesw-resize";
    default:
      return "nwse-resize";
  }
}

export default memo(function Area({
  data,
  tableCount,
  onPointerDown,
  setResize,
  setInitDimensions,
}) {
  const { t } = useTranslation();
  const ref = useRef(null);
  const detachResizeRef = useRef(null);
  const editingRef = useRef(false);
  const [resizing, setResizing] = useState(false);
  const [resizeDir, setResizeDir] = useState(null);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  const isHovered = useHover(ref);
  const { pointer } = useCanvas();
  const { layout } = useLayout();
  const { settings } = useSettings();
  const { updateArea } = useAreas();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { toggleAreaHidden } = useAreaMembership();
  const { selectedElement, bulkSelectedElements } = useSelect();

  useEffect(() => () => detachResizeRef.current?.(), []);

  const handleResize = (e, dir) => {
    if (!e.isPrimary) return;
    e.stopPropagation();
    setResizing(true);
    setResizeDir(dir);
    pointer.setStyle(areaResizeCursor(dir));
    setResize({ id: data.id, dir: dir });
    setInitDimensions({
      x: data.x,
      y: data.y,
      width: data.width,
      height: data.height,
    });

    const stop = () => {
      detachResizeRef.current?.();
      detachResizeRef.current = null;
      setResizing(false);
      setResizeDir(null);
      pointer.setStyle("default");
    };
    detachResizeRef.current?.();
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
    detachResizeRef.current = () => {
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
  };

  const beginEditName = (e) => {
    e.stopPropagation();
    if (layout.readOnly) return;
    editingRef.current = true;
    setNameDraft(data.name ?? "");
    setEditingName(true);
  };

  const cancelEditName = () => {
    editingRef.current = false;
    setEditingName(false);
  };

  const commitName = (value) => {
    if (!editingRef.current) return;
    editingRef.current = false;
    setEditingName(false);
    const name = value.trim();
    if (!name || name === data.name) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.AREA,
        aid: data.id,
        undo: { name: data.name },
        redo: { name },
        message: t("edit_area", { areaName: name, extra: "[name]" }),
      },
    ]);
    setRedoStack([]);
    updateArea(data.id, { name });
  };

  const isSelected = useMemo(() => {
    return (
      (selectedElement.id === data.id &&
        selectedElement.element === ObjectType.AREA) ||
      bulkSelectedElements.some(
        (e) => e.type === ObjectType.AREA && e.id === data.id,
      )
    );
  }, [selectedElement, data, bulkSelectedElements]);

  const engaged = isHovered || resizing;
  const borderClass = engaged
    ? "border-dashed border-blue-500"
    : isSelected
      ? "border-blue-500"
      : "border-slate-400";

  if (data.hidden) {
    return (
      <g ref={ref}>
        <foreignObject
          x={data.x}
          y={data.y}
          width={Math.max(Math.min(data.width, 280), 180)}
          height={collapsedHeight}
          onPointerDown={() => onPointerDown(data, ObjectType.AREA)}
        >
          <div
            className={`w-full h-full px-2 rounded cursor-move border-2 flex items-center gap-2 ${borderClass}`}
            style={{ backgroundColor: `${data.color}66` }}
            onDoubleClick={beginEditName}
          >
            {editingName ? (
              <input
                type="text"
                autoFocus
                value={nameDraft}
                className="text-color min-w-0 flex-1 bg-transparent border-none outline-none font-semibold p-0 cursor-text"
                onFocus={(e) => e.target.select()}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={(e) => commitName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitName(e.currentTarget.value);
                  } else if (e.key === "Escape") {
                    cancelEditName();
                  }
                }}
              />
            ) : (
              <>
                <div className="text-color select-none overflow-hidden text-ellipsis whitespace-nowrap font-semibold">
                  {data.name}
                </div>
                <div className="text-color select-none whitespace-nowrap text-xs opacity-70 flex-1">
                  {t("area_table_count", { count: tableCount })}
                </div>
              </>
            )}
            <Button
              size="small"
              type="tertiary"
              theme="borderless"
              icon={<IconEyeClosed size="small" />}
              onPointerDown={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onClick={() => toggleAreaHidden(data)}
              disabled={layout.readOnly}
            />
          </div>
        </foreignObject>
      </g>
    );
  }

  return (
    <g ref={ref}>
      <foreignObject
        key={data.id}
        x={data.x}
        y={data.y}
        width={data.width > 0 ? data.width : 0}
        height={data.height > 0 ? data.height : 0}
        onPointerDown={() => onPointerDown(data, ObjectType.AREA)}
      >
        <div
          className={`w-full h-full p-2 rounded cursor-move border-2 ${borderClass}`}
          style={{
            backgroundColor: `${data.color}66`,
            cursor: resizing ? areaResizeCursor(resizeDir) : undefined,
          }}
          onDoubleClick={beginEditName}
        >
          <div className="flex justify-between gap-1 w-full">
            {editingName ? (
              <input
                type="text"
                autoFocus
                value={nameDraft}
                className="text-color w-full min-w-0 bg-transparent border-none outline-none font-semibold p-0 cursor-text"
                style={{ fontSize: "2em", lineHeight: 1.2 }}
                onFocus={(e) => e.target.select()}
                onPointerDown={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={(e) => commitName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitName(e.currentTarget.value);
                  } else if (e.key === "Escape") {
                    cancelEditName();
                  }
                }}
              />
            ) : (
              <div
                className="text-color select-none overflow-hidden text-ellipsis font-semibold"
                style={{ fontSize: "2em", lineHeight: 1.2 }}
              >
                {data.name}
              </div>
            )}
          </div>
        </div>
      </foreignObject>
      {!layout.readOnly && (
        <AreaResizeHandles
          data={data}
          visible={engaged}
          fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
          onResize={handleResize}
        />
      )}
    </g>
  );
});

function AreaResizeHandles({ data, visible, fill, onResize }) {
  const edges = [
    {
      dir: "l",
      cursor: "ew-resize",
      x: data.x - edgeHit / 2,
      y: data.y + edgeInset,
      width: edgeHit,
      height: Math.max(0, data.height - edgeInset * 2),
      cx: data.x,
      cy: data.y + data.height / 2,
    },
    {
      dir: "r",
      cursor: "ew-resize",
      x: data.x + data.width - edgeHit / 2,
      y: data.y + edgeInset,
      width: edgeHit,
      height: Math.max(0, data.height - edgeInset * 2),
      cx: data.x + data.width,
      cy: data.y + data.height / 2,
    },
    {
      dir: "t",
      cursor: "ns-resize",
      x: data.x + edgeInset,
      y: data.y - edgeHit / 2,
      width: Math.max(0, data.width - edgeInset * 2),
      height: edgeHit,
      cx: data.x + data.width / 2,
      cy: data.y,
    },
    {
      dir: "b",
      cursor: "ns-resize",
      x: data.x + edgeInset,
      y: data.y + data.height - edgeHit / 2,
      width: Math.max(0, data.width - edgeInset * 2),
      height: edgeHit,
      cx: data.x + data.width / 2,
      cy: data.y + data.height,
    },
  ];
  const corners = [
    { dir: "tl", cx: data.x, cy: data.y, cursor: "nwse-resize" },
    { dir: "tr", cx: data.x + data.width, cy: data.y, cursor: "nesw-resize" },
    { dir: "bl", cx: data.x, cy: data.y + data.height, cursor: "nesw-resize" },
    {
      dir: "br",
      cx: data.x + data.width,
      cy: data.y + data.height,
      cursor: "nwse-resize",
    },
  ];

  return (
    <>
      {edges.map((edge) => (
        <g key={edge.dir}>
          {visible && (
            <circle
              cx={edge.cx}
              cy={edge.cy}
              r={edgeHandleRadius}
              fill={fill}
              stroke="#5891db"
              strokeWidth={2}
              className="pointer-events-none"
            />
          )}
          <rect
            x={edge.x}
            y={edge.y}
            width={edge.width}
            height={edge.height}
            fill="transparent"
            style={{ cursor: edge.cursor, touchAction: "none" }}
            onPointerDown={(e) => onResize(e, edge.dir)}
          />
        </g>
      ))}
      {visible &&
        corners.map((corner) => (
          <circle
            key={corner.dir}
            cx={corner.cx}
            cy={corner.cy}
            r={edgeHandleRadius}
            fill={fill}
            stroke="#5891db"
            strokeWidth={2}
            style={{ cursor: corner.cursor }}
            onPointerDown={(e) => onResize(e, corner.dir)}
          />
        ))}
    </>
  );
}

export function AreaEditSheet() {
  const { selectedElement, setSelectedElement } = useSelect();
  const { areas } = useAreas();
  const { setSaveState } = useSaveState();
  const { t } = useTranslation();

  const area =
    selectedElement.element === ObjectType.AREA && selectedElement.open
      ? areas.find((a) => a.id === selectedElement.id)
      : null;

  return (
    <SideSheet
      title={t("edit")}
      size="small"
      visible={Boolean(area)}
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
        {area && <AreaProperties data={area} />}
      </div>
    </SideSheet>
  );
}
