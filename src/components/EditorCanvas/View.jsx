import { memo, useMemo, useState } from "react";
import {
  Action,
  Tab,
  ObjectType,
  tableFieldHeight,
} from "../../data/constants";
import {
  IconMore,
  IconDeleteStroked,
  IconEditStroked,
  IconCopyStroked,
} from "@douyinfe/semi-icons";
import { nanoid } from "nanoid";
import {
  Popover,
  Button,
  ButtonGroup,
  SideSheet,
  Divider,
} from "@douyinfe/semi-ui";
import {
  useLayout,
  useSettings,
  useDiagram,
  useSelect,
  useViews,
  useUndoRedo,
} from "../../hooks";
import ViewInfo from "../EditorSidePanel/ViewsTab/ViewInfo";
import { useTranslation } from "react-i18next";
import {
  getViewHeight,
  getViewWidth,
  resolveViewColumns,
} from "../../utils/views";
import ResizeHandles from "./ResizeHandles";

export default memo(function View({ viewData, onPointerDown }) {
  const [hovered, setHovered] = useState(false);
  const [resizeEngaged, setResizeEngaged] = useState(false);
  const { layout } = useLayout();
  const { tables } = useDiagram();
  const { views, addView, deleteView, updateView } = useViews();
  const { settings } = useSettings();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { t } = useTranslation();
  const {
    selectedElement,
    setSelectedElement,
    bulkSelectedElements,
    setBulkSelectedElements,
  } = useSelect();

  const borderColor = useMemo(
    () => (settings.mode === "light" ? "border-zinc-300" : "border-zinc-600"),
    [settings.mode],
  );

  const columns = useMemo(
    () => resolveViewColumns(viewData, tables),
    [viewData, tables],
  );

  const width = getViewWidth(viewData);

  const height = getViewHeight(viewData, columns, settings.showComments);

  const isSelected = useMemo(() => {
    return (
      (selectedElement.id === viewData.id &&
        selectedElement.element === ObjectType.VIEW) ||
      bulkSelectedElements.some(
        (e) => e.type === ObjectType.VIEW && e.id === viewData.id,
      )
    );
  }, [selectedElement, viewData, bulkSelectedElements]);

  const duplicateView = () => {
    if (layout.readOnly) return;
    addView({
      view: {
        ...viewData,
        id: nanoid(),
        name: `${viewData.name}_copy`,
        x: viewData.x + 24,
        y: viewData.y + 24,
        columns: viewData.columns.map((c) => ({ ...c, id: nanoid() })),
        joins: viewData.joins.map((j) => ({ ...j, id: nanoid() })),
        conditions: viewData.conditions.map((c) => ({ ...c, id: nanoid() })),
      },
      index: views.length,
    });
  };

  const openEditor = () => {
    if (!layout.sidebar) {
      setSelectedElement((prev) => ({
        ...prev,
        element: ObjectType.VIEW,
        id: viewData.id,
        open: true,
      }));
      return;
    }
    setSelectedElement((prev) => ({
      ...prev,
      currentTab: Tab.VIEWS,
      element: ObjectType.VIEW,
      id: viewData.id,
      open: true,
    }));
    if (selectedElement.currentTab !== Tab.VIEWS) return;
    document
      .getElementById(`scroll_view_${viewData.id}`)
      ?.scrollIntoView({ behavior: "smooth" });
  };

  const resizeView = ({ width: nextWidth, x: nextX }) => {
    updateView(
      viewData.id,
      nextX === undefined
        ? { width: nextWidth }
        : { width: nextWidth, x: nextX },
    );
    if (nextX === undefined) return;
    setBulkSelectedElements((prev) =>
      prev.map((el) =>
        el.type === ObjectType.VIEW && el.id === viewData.id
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
        element: ObjectType.VIEW,
        vid: viewData.id,
        undo: initial,
        redo: final,
        message: t("edit_view", {
          viewName: viewData.name,
          extra: "[width]",
        }),
      },
    ]);
    setRedoStack([]);
  };

  if (viewData.hidden) return null;

  return (
    <>
      <foreignObject
        key={viewData.id}
        x={viewData.x}
        y={viewData.y}
        width={width}
        height={height}
        className="group drop-shadow-lg rounded-md cursor-move"
        onPointerDown={() => onPointerDown(viewData, ObjectType.VIEW)}
        onPointerEnter={(e) => e.isPrimary && setHovered(true)}
        onPointerLeave={(e) => e.isPrimary && setHovered(false)}
      >
        <div
          onDoubleClick={openEditor}
          className={`border-2 border-dashed hover:border-blue-500 select-none rounded-lg w-full ${
            settings.mode === "light"
              ? "bg-zinc-100 text-zinc-800"
              : "bg-zinc-800 text-zinc-200"
          } ${
            resizeEngaged
              ? "border-dashed border-blue-500"
              : isSelected
                ? "border-solid border-blue-500"
                : borderColor
          }`}
          style={{ direction: "ltr" }}
        >
          <div
            className="h-[10px] w-full rounded-t-md"
            style={{ backgroundColor: viewData.color }}
          />
          <div
            className={`${
              columns.length === 0 ? "rounded-b-md" : "border-b border-gray-400"
            } ${
              settings.mode === "light" ? "bg-zinc-100" : "bg-zinc-900"
            } ${viewData.comment && settings.showComments ? "pb-3" : ""}`}
          >
            <div className="overflow-hidden font-bold h-[40px] flex justify-between items-center gap-2">
              <div className="px-3 overflow-hidden text-ellipsis whitespace-nowrap min-w-0 flex-1">
                {viewData.name}
              </div>
              <div className="hidden group-hover:flex items-center shrink-0 pe-2">
                <ButtonGroup
                  type="tertiary"
                  size="small"
                  aria-label={t("view_actions")}
                >
                  <Popover
                    key={viewData.id}
                    content={
                      <div className="popover-theme flex flex-col py-1 min-w-[160px]">
                        <Button
                          icon={<IconEditStroked />}
                          type="tertiary"
                          theme="borderless"
                          block
                          style={{ justifyContent: "flex-start" }}
                          onClick={openEditor}
                        >
                          {t("edit")}
                        </Button>
                        <Button
                          icon={<IconCopyStroked />}
                          type="tertiary"
                          theme="borderless"
                          block
                          style={{ justifyContent: "flex-start" }}
                          onClick={duplicateView}
                          disabled={layout.readOnly}
                        >
                          {t("duplicate")}
                        </Button>
                        <Divider className="!my-1" />
                        <Button
                          icon={<IconDeleteStroked />}
                          type="danger"
                          theme="borderless"
                          block
                          style={{ justifyContent: "flex-start" }}
                          onClick={() => deleteView(viewData.id)}
                          disabled={layout.readOnly}
                        >
                          {t("delete")}
                        </Button>
                      </div>
                    }
                    position="rightTop"
                    style={{ padding: 8 }}
                    showArrow
                    trigger="click"
                  >
                    <Button
                      size="small"
                      type="tertiary"
                      icon={<IconMore size="small" />}
                      title={t("see_more")}
                    />
                  </Popover>
                </ButtonGroup>
              </div>
            </div>
            {viewData.comment && settings.showComments && (
              <div className="text-xs px-3 break-words line-clamp-5">
                {viewData.comment}
              </div>
            )}
          </div>

          {columns.map((column, index) => {
            return (
              <div
                key={column.id ?? index}
                className={`${
                  index === columns.length - 1 ? "" : "border-b border-gray-400"
                } px-3 flex justify-between items-center gap-2 overflow-hidden`}
                style={{ height: tableFieldHeight }}
                title={column.source}
              >
                <span className="overflow-hidden text-ellipsis whitespace-nowrap">
                  {column.name}
                </span>
              </div>
            );
          })}
        </div>
      </foreignObject>
      {!layout.readOnly && (
        <ResizeHandles
          x={viewData.x}
          y={viewData.y}
          width={width}
          height={height}
          visible={hovered}
          onResize={resizeView}
          onResizeEnd={commitResize}
          onEngagedChange={setResizeEngaged}
        />
      )}
      <SideSheet
        title={t("edit")}
        size="small"
        visible={
          selectedElement.element === ObjectType.VIEW &&
          selectedElement.id === viewData.id &&
          selectedElement.open
        }
        onCancel={() =>
          setSelectedElement((prev) => ({ ...prev, open: !prev.open }))
        }
        style={{ paddingBottom: "16px" }}
      >
        <div className="sidesheet-theme">
          <ViewInfo data={viewData} />
        </div>
      </SideSheet>
    </>
  );
});
