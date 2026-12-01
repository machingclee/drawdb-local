import { useRef, useState } from "react";
import { Button, Divider, Input, InputNumber, Switch } from "@douyinfe/semi-ui";
import { IconDeleteStroked } from "@douyinfe/semi-icons";
import ColorPicker from "../ColorPicker";
import {
  useAreaMembership,
  useAreas,
  useLayout,
  useUndoRedo,
} from "../../../hooks";
import { Action, ObjectType, minAreaSize } from "../../../data/constants";
import { useTranslation } from "react-i18next";

export default function AreaProperties({ data }) {
  const { t } = useTranslation();
  const { layout } = useLayout();
  const { updateArea, deleteArea } = useAreas();
  const { toggleAreaHidden } = useAreaMembership();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const [editField, setEditField] = useState({});
  const initialColorRef = useRef(data.color);

  const pushEdit = (undo, redo, extra) => {
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.AREA,
        aid: data.id,
        undo,
        redo,
        message: t("edit_area", { areaName: data.name, extra }),
      },
    ]);
    setRedoStack([]);
  };

  const handleColorPick = (color) => {
    setUndoStack((prev) => {
      let undoColor = initialColorRef.current;
      const lastColorChange = prev.findLast(
        (e) =>
          e.element === ObjectType.AREA &&
          e.aid === data.id &&
          e.action === Action.EDIT &&
          e.redo?.color,
      );
      if (lastColorChange) {
        undoColor = lastColorChange.redo.color;
      }

      if (color === undoColor) return prev;

      return [
        ...prev,
        {
          action: Action.EDIT,
          element: ObjectType.AREA,
          aid: data.id,
          undo: { color: undoColor },
          redo: { color: color },
          message: t("edit_area", {
            areaName: data.name,
            extra: "[color]",
          }),
        },
      ];
    });
    setRedoStack([]);
  };

  const commitGeometry = (key, value) => {
    if (layout.readOnly || value === null || value === undefined) return;
    const numeric = Math.round(Number(value));
    if (!Number.isFinite(numeric)) return;

    const clamped =
      key === "width" || key === "height"
        ? Math.max(minAreaSize, numeric)
        : numeric;
    if (clamped === data[key]) return;

    pushEdit({ [key]: data[key] }, { [key]: clamped }, `[${key}]`);
    updateArea(data.id, { [key]: clamped });
  };

  const geometryField = (key, label) => (
    <div className="flex flex-col gap-1">
      <div className="text-xs opacity-60">{label}</div>
      <InputNumber
        value={data[key]}
        min={key === "width" || key === "height" ? minAreaSize : undefined}
        disabled={layout.readOnly}
        hideButtons
        onChange={(value) => commitGeometry(key, value)}
      />
    </div>
  );

  return (
    <div>
      <div className="flex items-center gap-2">
        <Input
          value={data.name}
          placeholder={t("name")}
          readonly={layout.readOnly}
          onChange={(value) => updateArea(data.id, { name: value })}
          onFocus={(e) => setEditField({ name: e.target.value })}
          onBlur={(e) => {
            if (e.target.value === editField.name) return;
            pushEdit(editField, { name: e.target.value }, "[name]");
          }}
        />
        <div className="shrink-0">
          <ColorPicker
            usePopover={true}
            readOnly={layout.readOnly}
            value={data.color}
            onChange={(color) => updateArea(data.id, { color })}
            onColorPick={(color) => handleColorPick(color)}
          />
        </div>
      </div>

      <Divider className="!my-4" />

      <div className="font-semibold mb-2">{t("visibility")}</div>
      <div className="flex items-center justify-between py-1">
        <div className="text-sm">{t("hidden")}</div>
        <Switch
          size="small"
          checked={Boolean(data.hidden)}
          disabled={layout.readOnly}
          onChange={() => toggleAreaHidden(data)}
        />
      </div>

      <Divider className="!my-4" />

      <div className="font-semibold mb-2">{t("position")}</div>
      <div className="grid grid-cols-2 gap-2">
        {geometryField("x", "X")}
        {geometryField("y", "Y")}
      </div>

      <div className="font-semibold mb-2 mt-4">{t("size")}</div>
      <div className="grid grid-cols-2 gap-2">
        {geometryField("width", t("width"))}
        {geometryField("height", t("height"))}
      </div>

      <Divider className="!my-4" />

      <Button
        icon={<IconDeleteStroked />}
        type="danger"
        theme="borderless"
        block
        onClick={() => deleteArea(data.id, true)}
        disabled={layout.readOnly}
      >
        {t("delete")}
      </Button>
    </div>
  );
}
