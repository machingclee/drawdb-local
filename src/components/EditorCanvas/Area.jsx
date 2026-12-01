import { memo, useMemo, useRef } from "react";
import { Button, SideSheet } from "@douyinfe/semi-ui";
import { IconEdit, IconEyeClosed } from "@douyinfe/semi-icons";
import { ObjectType, State } from "../../data/constants";
import {
  useLayout,
  useSettings,
  useSelect,
  useAreas,
  useAreaMembership,
  useSaveState,
} from "../../hooks";
import { useTranslation } from "react-i18next";
import { useHover } from "usehooks-ts";
import AreaProperties from "../EditorSidePanel/AreasTab/AreaProperties";

const collapsedHeight = 40;

export default memo(function Area({
  data,
  tableCount,
  onPointerDown,
  setResize,
  setInitDimensions,
}) {
  const { t } = useTranslation();
  const ref = useRef(null);

  const isHovered = useHover(ref);
  const { layout } = useLayout();
  const { settings } = useSettings();
  const { toggleAreaHidden } = useAreaMembership();
  const { selectedElement, setSelectedElement, bulkSelectedElements } =
    useSelect();

  const handleResize = (e, dir) => {
    setResize({ id: data.id, dir: dir });
    setInitDimensions({
      x: data.x,
      y: data.y,
      width: data.width,
      height: data.height,
    });
  };

  const edit = () => {
    setSelectedElement((prev) => ({
      ...prev,
      element: ObjectType.AREA,
      id: data.id,
      open: true,
    }));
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

  const borderClass = isHovered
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
            onDoubleClick={edit}
          >
            <div className="text-color select-none overflow-hidden text-ellipsis whitespace-nowrap font-semibold">
              {data.name}
            </div>
            <div className="text-color select-none whitespace-nowrap text-xs opacity-70 flex-1">
              {t("area_table_count", { count: tableCount })}
            </div>
            <Button
              size="small"
              type="tertiary"
              theme="borderless"
              icon={<IconEyeClosed size="small" />}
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
          style={{ backgroundColor: `${data.color}66` }}
          onDoubleClick={edit}
        >
          <div className="flex justify-between gap-1 w-full">
            <div className="text-color select-none overflow-hidden text-ellipsis">
              {data.name}
            </div>
            {isHovered && (
              <Button
                size="small"
                type="tertiary"
                aria-label={t("edit")}
                title={t("edit")}
                icon={<IconEdit size="small" />}
                onClick={edit}
              />
            )}
          </div>
        </div>
      </foreignObject>
      {isHovered && (
        <>
          <circle
            cx={data.x}
            cy={data.y}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            cursor="nwse-resize"
            onPointerDown={(e) => e.isPrimary && handleResize(e, "tl")}
          />
          <circle
            cx={data.x + data.width}
            cy={data.y}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            cursor="nesw-resize"
            onPointerDown={(e) => e.isPrimary && handleResize(e, "tr")}
          />
          <circle
            cx={data.x}
            cy={data.y + data.height}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            cursor="nesw-resize"
            onPointerDown={(e) => e.isPrimary && handleResize(e, "bl")}
          />
          <circle
            cx={data.x + data.width}
            cy={data.y + data.height}
            r={6}
            fill={settings.mode === "light" ? "white" : "rgb(28, 31, 35)"}
            stroke="#5891db"
            strokeWidth={2}
            cursor="nwse-resize"
            onPointerDown={(e) => e.isPrimary && handleResize(e, "br")}
          />
        </>
      )}
    </g>
  );
});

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
