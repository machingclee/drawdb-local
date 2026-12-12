import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Action, ObjectType } from "../../data/constants";
import {
  calcPath,
  calcClassPath,
  calcCompositePath,
} from "../../utils/calcPath";
import {
  Cardinality,
  fkCardinalities,
  classMultiplicityOptions,
  drawnMultiplicity,
  classRelationshipLabelColor,
  isClassRelationship,
  tableBorderColor,
} from "../../data/constants";
import {
  useSettings,
  useLayout,
  useSelect,
  useDiagram,
  useUndoRedo,
} from "../../hooks";
import { buildRelationshipGeometry } from "../../utils/relationshipGeometry";
import {
  buildMultiplicityLayout,
  MULTIPLICITY_FONT_SIZE,
  MULTIPLICITY_FONT_WEIGHT,
} from "../../utils/multiplicityLayout";
import { useTranslation } from "react-i18next";
import { createPortal } from "react-dom";
import { Select, SideSheet } from "@douyinfe/semi-ui";
import RelationshipInfo from "../EditorSidePanel/RelationshipsTab/RelationshipInfo";

export default memo(function Relationship({
  data,
  startTable,
  endTable,
  startRelatedFieldKeys,
  endRelatedFieldKeys,
  route,
}) {
  return (
    <RelationshipPath
      data={data}
      startTable={startTable}
      endTable={endTable}
      startRelatedFieldKeys={startRelatedFieldKeys}
      endRelatedFieldKeys={endRelatedFieldKeys}
      route={route}
    />
  );
});

export function RelationshipEditSheet() {
  const { selectedElement, setSelectedElement } = useSelect();
  const { relationships } = useDiagram();
  const { t } = useTranslation();

  const data =
    selectedElement.element === ObjectType.RELATIONSHIP && selectedElement.open
      ? relationships.find((r) => r.id === selectedElement.id)
      : null;

  return (
    <SideSheet
      title={t("edit")}
      size="small"
      visible={Boolean(data)}
      onCancel={() => {
        setSelectedElement((prev) => ({
          ...prev,
          open: false,
        }));
      }}
      style={{ paddingBottom: "16px" }}
    >
      <div className="sidesheet-theme">
        {data && <RelationshipInfo data={data} />}
      </div>
    </SideSheet>
  );
}

const RelationshipPath = memo(function RelationshipPath({
  data,
  startTable,
  endTable,
  startRelatedFieldKeys,
  endRelatedFieldKeys,
  route,
}) {
  const { settings } = useSettings();
  const { layout } = useLayout();
  const { updateRelationship, deleteRelationship } = useDiagram();
  const { setUndoStack, setRedoStack } = useUndoRedo();
  const { t } = useTranslation();
  const classRelation = isClassRelationship(data);
  const kind = data.kind ?? "fk";
  // Inheritance is 1:1 by stored convention, but the end labels are still
  // editable: "1" means "draw nothing", "1..*" documents a shared base row.
  const showMultiplicity = classRelation;
  const startLabel = showMultiplicity
    ? drawnMultiplicity(kind, data.startLabel)
    : "";
  const endLabel = showMultiplicity
    ? drawnMultiplicity(kind, data.endLabel)
    : "";

  // The foreign key lives on the start (child) side; its NOT NULL decides whether
  // the child end is "one or many" or "zero or many".
  const fkChildFieldId = data.startFieldId ?? data.fields?.[0]?.startFieldId;
  const fkChildField = startTable?.fields?.find(
    (field) => field.id === fkChildFieldId,
  );
  const fkChildOptional = fkChildField ? !fkChildField.notNull : false;

  const changeKind = (value) => {
    if (layout.readOnly || value === kind) return;
    const undo = { kind };
    const redo = { kind: value };
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.RELATIONSHIP,
        rid: data.id,
        undo,
        redo,
        message: t("edit_relationship", {
          refName: data.name,
          extra: "[kind]",
        }),
      },
    ]);
    setRedoStack([]);
    updateRelationship(data.id, redo);
  };

  const changeCardinality = (value) => {
    if (layout.readOnly || value === data.cardinality) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.RELATIONSHIP,
        rid: data.id,
        undo: { cardinality: data.cardinality },
        redo: { cardinality: value },
        message: t("edit_relationship", {
          refName: data.name,
          extra: "[cardinality]",
        }),
      },
    ]);
    setRedoStack([]);
    updateRelationship(data.id, { cardinality: value });
  };

  const changeMultiplicity = (key, value) => {
    if (layout.readOnly) return;
    const previous = data[key] ?? "";
    if (value === previous) return;
    setUndoStack((prev) => [
      ...prev,
      {
        action: Action.EDIT,
        element: ObjectType.RELATIONSHIP,
        rid: data.id,
        undo: { [key]: previous },
        redo: { [key]: value },
        message: t("edit_relationship", {
          refName: data.name,
          extra: "[multiplicity]",
        }),
      },
    ]);
    setRedoStack([]);
    updateRelationship(data.id, { [key]: value });
  };

  const pathValues = useMemo(() => {
    if (!startTable || !endTable || startTable.hidden || endTable.hidden)
      return null;

    return buildRelationshipGeometry(
      data,
      startTable,
      endTable,
      startRelatedFieldKeys,
      endRelatedFieldKeys,
    );
  }, [startTable, endTable, startRelatedFieldKeys, endRelatedFieldKeys, data]);

  const isComposite =
    !classRelation && (pathValues?.startFieldIndices?.length ?? 0) > 1;

  const composite = useMemo(() => {
    if (!pathValues || !isComposite) return null;
    return calcCompositePath(
      {
        startTable: pathValues.startTable,
        endTable: pathValues.endTable,
        startFieldIndices: pathValues.startFieldIndices,
        endFieldIndices: pathValues.endFieldIndices,
      },
      1,
      settings.showComments,
    );
  }, [pathValues, isComposite, settings.showComments]);

  const d = useMemo(() => {
    if (!pathValues) return null;
    if (classRelation) {
      if (route?.path) return route.path;
      return calcClassPath(
        pathValues.startTable,
        pathValues.endTable,
        settings.showComments,
      ).path;
    }
    if (composite) return composite.path;
    if (route?.path) return route.path;
    return calcPath(pathValues, 1, settings.showComments);
  }, [pathValues, composite, classRelation, settings.showComments, route]);

  const pathRef = useRef();
  const labelMaskId = `relationship-label-mask-${data.id}`;
  const [hovered, setHovered] = useState(false);
  const [arrow, setArrow] = useState(null);
  const [ends, setEnds] = useState(null);
  const [labelLayout, setLabelLayout] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const [editing, setEditing] = useState(false);

  useLayoutEffect(() => {
    if (!d || !pathRef.current) {
      setArrow(null);
      setLabelLayout(null);
      return;
    }

    // The path is drawn from the referencing table (the one holding the
    // foreign key) to the referenced table, so the arrowhead sits at the
    // path's end and points at the table being referenced.
    if (composite) {
      // A composite path ends on the shared trunk, not on the table, so the
      // arrow is placed on the referenced table's facing edge instead.
      const startCenter =
        pathValues.startTable.x + pathValues.startTable.width / 2;
      const endCenter = pathValues.endTable.x + pathValues.endTable.width / 2;
      const startIsLeft = startCenter <= endCenter;
      setArrow({
        x: startIsLeft
          ? pathValues.endTable.x
          : pathValues.endTable.x + pathValues.endTable.width,
        y: composite.endCardinality.y,
        angle: startIsLeft ? 0 : Math.PI,
      });
      setLabelLayout(null);
      return;
    }

    const path = pathRef.current;
    const pathLength = path.getTotalLength();
    const tip = path.getPointAtLength(pathLength);
    const behind = path.getPointAtLength(Math.max(0, pathLength - 4));
    const head = path.getPointAtLength(0);
    const afterHead = path.getPointAtLength(Math.min(4, pathLength));

    setArrow({
      x: tip.x,
      y: tip.y,
      angle: Math.atan2(tip.y - behind.y, tip.x - behind.x),
    });
    setEnds({
      start: {
        x: head.x,
        y: head.y,
        angle: Math.atan2(head.y - afterHead.y, head.x - afterHead.x),
      },
      end: {
        x: tip.x,
        y: tip.y,
        angle: Math.atan2(tip.y - behind.y, tip.x - behind.x),
      },
    });

    // Class relationships can carry multiplicity labels. Place each label a
    // fixed distance along the connector (past the end marker) and cut a gap
    // out of the line underneath it so the text is not struck through.
    if (!classRelation) {
      setLabelLayout(null);
      return;
    }

    const fontFamily =
      typeof window === "undefined"
        ? ""
        : window.getComputedStyle(path.parentElement ?? path).fontFamily;

    setLabelLayout(
      buildMultiplicityLayout(path, {
        kind,
        startLabel,
        endLabel,
        fontFamily,
      }),
    );
  }, [
    d,
    composite,
    pathValues,
    classRelation,
    kind,
    showMultiplicity,
    startLabel,
    endLabel,
  ]);

  if (!d) return null;

  // Class relationships are part of the fixed card theme: they always use the
  // gold outline, so stored colors no longer drive their styling.
  const relationColor = classRelation
    ? tableBorderColor
    : data.color ?? (settings.mode === "dark" ? "lightgrey" : "#333");
  const relationLabelColor =
    classRelation && settings.mode !== "dark"
      ? classRelationshipLabelColor
      : relationColor;
  // Labels placed beside a short connector do not cover it, so nothing has to
  // be masked out of the stroke for them.
  const labelMaskVisible = Boolean(labelLayout?.mask.holes.length);

  return (
    <g
      className="select-none group"
      onDoubleClick={(e) => {
        setMenuPos({ x: e.clientX, y: e.clientY });
        setEditing(true);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuPos({ x: e.clientX, y: e.clientY });
        setMenuOpen(true);
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      {/* invisible wider path for better hover ux */}
      <path
        d={d}
        fill="none"
        stroke="transparent"
        strokeWidth={12}
        cursor="pointer"
      />
      {labelMaskVisible && (
        <defs>
          <mask
            id={labelMaskId}
            maskUnits="userSpaceOnUse"
            x={labelLayout.mask.x}
            y={labelLayout.mask.y}
            width={labelLayout.mask.width}
            height={labelLayout.mask.height}
          >
            <rect
              x={labelLayout.mask.x}
              y={labelLayout.mask.y}
              width={labelLayout.mask.width}
              height={labelLayout.mask.height}
              fill="white"
            />
            {labelLayout.mask.holes.map((hole, index) => (
              <rect
                key={index}
                x={hole.x}
                y={hole.y}
                width={hole.width}
                height={hole.height}
                fill="black"
              />
            ))}
          </mask>
        </defs>
      )}
      <path
        ref={pathRef}
        d={d}
        className="relationship-path"
        style={{ stroke: hovered ? undefined : relationColor }}
        fill="none"
        cursor="pointer"
        mask={labelMaskVisible ? `url(#${labelMaskId})` : undefined}
      />
      {kind === "fk" || !kind
        ? arrow && (
            <>
              <DirectionArrow {...arrow} color={relationColor} />
              {ends &&
                data.cardinality &&
                data.cardinality !== Cardinality.NONE && (
                  <ForeignKeyEndMarks
                    end={ends.start}
                    many={fkChildEndIsMany(data.cardinality)}
                    optional={fkChildOptional}
                    color={relationColor}
                  />
                )}
            </>
          )
        : ends && (
            <ClassRelationMarks
              kind={kind}
              ends={ends}
              color={relationColor}
              labelColor={relationLabelColor}
              labels={labelLayout?.anchors}
              startLabel={startLabel}
              endLabel={endLabel}
            />
          )}
      {menuOpen &&
        createPortal(
          <div
            className="fixed inset-0"
            style={{ zIndex: 1000 }}
            onPointerDown={() => setMenuOpen(false)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenuOpen(false);
            }}
          >
            <div
              className="absolute popover-theme border border-color rounded-md shadow-lg py-1 w-48"
              style={{ left: menuPos.x, top: menuPos.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {[["fk", "Foreign key"], ...UML_KINDS].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="w-full px-3 py-1.5 text-left hover-1 flex items-center gap-2"
                  onClick={() => {
                    changeKind(value);
                    setMenuOpen(false);
                  }}
                >
                  {label}
                  {kind === value && <span className="ms-auto">✓</span>}
                </button>
              ))}
              <div className="border-t border-color my-1" />
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover-1 text-red-600"
                onClick={() => {
                  deleteRelationship(data.id);
                  setMenuOpen(false);
                }}
              >
                Delete relation
              </button>
            </div>
          </div>,
          document.body,
        )}
      {editing &&
        createPortal(
          <div
            className="fixed inset-0"
            style={{ zIndex: 1000 }}
            onPointerDown={() => setEditing(false)}
          >
            <div
              className="absolute popover-theme border border-color rounded-md shadow-lg p-3 w-56"
              style={{ left: menuPos.x, top: menuPos.y }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {showMultiplicity && (
                <>
                  <div className="text-xs font-semibold mb-1">
                    Multiplicities
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-xs opacity-70 mb-1">
                        {t("whole_end")}
                      </div>
                      <Select
                        size="small"
                        className="w-full"
                        disabled={layout.readOnly}
                        value={data.endLabel ?? ""}
                        optionList={classMultiplicityOptions(
                          data.endLabel,
                          undefined,
                          kind,
                        )}
                        onChange={(value) =>
                          changeMultiplicity("endLabel", value)
                        }
                      />
                    </div>
                    <div>
                      <div className="text-xs opacity-70 mb-1">
                        {t("part_end")}
                      </div>
                      <Select
                        size="small"
                        className="w-full"
                        disabled={layout.readOnly}
                        value={data.startLabel ?? ""}
                        optionList={classMultiplicityOptions(
                          data.startLabel,
                          undefined,
                          kind,
                        )}
                        onChange={(value) =>
                          changeMultiplicity("startLabel", value)
                        }
                      />
                    </div>
                  </div>
                </>
              )}
              {!classRelation && (
                <>
                  <div className="text-xs font-semibold mb-1">
                    {t("cardinality")}
                  </div>
                  <Select
                    size="small"
                    className="w-full"
                    disabled={layout.readOnly}
                    value={
                      data.cardinality === Cardinality.MANY_TO_ONE
                        ? Cardinality.MANY_TO_ONE
                        : Cardinality.NONE
                    }
                    optionList={fkCardinalities.map((value) => ({
                      // The direction is spelled out: the FK edge runs from the
                      // referencing (start) table to the referenced (end) one, so
                      // "Many to one (child → parent)" is the normal foreign key.
                      label:
                        value === Cardinality.NONE
                          ? t("multiplicity_none")
                          : `${t(value)} (${startTable?.name} → ${endTable?.name})`,
                      value,
                    }))}
                    onChange={changeCardinality}
                  />
                </>
              )}
              {classRelation && (
                <>
                  <div
                    className={`text-xs font-semibold mb-1 ${showMultiplicity ? "mt-3" : ""}`}
                  >
                    Kind
                  </div>
                  <Select
                    size="small"
                    className="w-full"
                    disabled={layout.readOnly}
                    value={kind}
                    onChange={(value) => changeKind(value)}
                    optionList={[["fk", "Foreign key"], ...UML_KINDS].map(
                      ([value, label]) => ({ value, label }),
                    )}
                  />
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </g>
  );
});

// A foreign-key edge runs from the referencing (child) table to the referenced
// (parent) table. Only the child end needs a marker: the arrow already says
// "points at exactly one row", so the child end shows the "many" side of
// `many_to_one` (crow's foot, with a bar for 1..* or a circle for 0..*).
const FK_MARKER_SIZE = 12;
const FK_MARKER_SPREAD = 0.6;
const FK_MARKER_GAP = 4;

function fkChildEndIsMany(cardinality) {
  // `one_to_many` and `many_to_one` describe the same physical FK from the two
  // reading directions; the child side is the "many" end in both.
  return (cardinality ?? Cardinality.ONE_TO_ONE) !== Cardinality.ONE_TO_ONE;
}

const UML_KINDS = [
  ["composition", "Composition"],
  ["aggregation", "Aggregation"],
  ["inheritance", "Inheritance"],
];

/**
 * Crow's-foot markers for a foreign-key edge, drawn at the referencing (child)
 * end. The arrow at the other end already means "exactly one referenced row",
 * so only the child end needs the many/optional notation:
 * `|<` = 1..*, `o<` = 0..*, `|` = 1, `o` = 0..1.
 */
function ForeignKeyEndMarks({ end, many, optional, color }) {
  const { x, y, angle } = end;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const backX = x - cos * FK_MARKER_SIZE;
  const backY = y - sin * FK_MARKER_SIZE;
  const spreadX = -sin * FK_MARKER_SIZE * FK_MARKER_SPREAD;
  const spreadY = cos * FK_MARKER_SIZE * FK_MARKER_SPREAD;
  const gateX = x - cos * (FK_MARKER_SIZE + FK_MARKER_GAP);
  const gateY = y - sin * (FK_MARKER_SIZE + FK_MARKER_GAP);
  const gateSpread = FK_MARKER_SIZE * 0.5;
  const gateGapX = -sin * gateSpread;
  const gateGapY = cos * gateSpread;

  return (
    <g
      className="pointer-events-none"
      stroke={color}
      strokeWidth={1.6}
      strokeLinecap="round"
      fill="none"
    >
      {many && (
        <>
          <line x1={backX} y1={backY} x2={x} y2={y} />
          <line x1={backX} y1={backY} x2={x + spreadX} y2={y + spreadY} />
          <line x1={backX} y1={backY} x2={x - spreadX} y2={y - spreadY} />
        </>
      )}
      {optional ? (
        <circle cx={gateX} cy={gateY} r={3.4} />
      ) : (
        <line
          x1={gateX - gateGapX}
          y1={gateY - gateGapY}
          x2={gateX + gateGapX}
          y2={gateY + gateGapY}
        />
      )}
    </g>
  );
}

function ClassRelationMarks({
  kind,
  ends,
  color,
  labelColor,
  labels,
  startLabel,
  endLabel,
}) {
  const size = 14;

  return (
    <g className="pointer-events-none">
      {kind === "composition" && (
        <Diamond {...ends.end} color={color} size={size} filled />
      )}
      {kind === "aggregation" && (
        <Diamond {...ends.end} color={color} size={size} />
      )}
      {kind === "inheritance" && (
        <Triangle {...ends.end} color={color} size={size} />
      )}
      {startLabel && labels?.start && (
        <text
          x={labels.start.x}
          y={labels.start.y}
          fill={labelColor}
          fontSize={MULTIPLICITY_FONT_SIZE}
          fontWeight={MULTIPLICITY_FONT_WEIGHT}
          textAnchor="middle"
          dominantBaseline="central"
        >
          {startLabel}
        </text>
      )}
      {endLabel && labels?.end && (
        <text
          x={labels.end.x}
          y={labels.end.y}
          fill={labelColor}
          fontSize={MULTIPLICITY_FONT_SIZE}
          fontWeight={MULTIPLICITY_FONT_WEIGHT}
          textAnchor="middle"
          dominantBaseline="central"
        >
          {endLabel}
        </text>
      )}
    </g>
  );
}

function Diamond({ x, y, angle, color, size, filled }) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tip = { x, y };
  const midA = {
    x: x - cos * size + sin * size * 0.55,
    y: y - sin * size - cos * size * 0.55,
  };
  const midB = {
    x: x - cos * size - sin * size * 0.55,
    y: y - sin * size + cos * size * 0.55,
  };
  const back = { x: x - cos * size * 2, y: y - sin * size * 2 };

  return (
    <polygon
      points={`${tip.x},${tip.y} ${midA.x},${midA.y} ${back.x},${back.y} ${midB.x},${midB.y}`}
      fill={filled ? color : "white"}
      stroke={color}
      strokeWidth={1.5}
    />
  );
}

function Triangle({ x, y, angle, color, size }) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const baseX = x - cos * size;
  const baseY = y - sin * size;
  const perpX = -sin * size * 0.6;
  const perpY = cos * size * 0.6;

  return (
    <polygon
      points={`${x},${y} ${baseX + perpX},${baseY + perpY} ${baseX - perpX},${baseY - perpY}`}
      fill="white"
      stroke={color}
      strokeWidth={1.5}
    />
  );
}

function DirectionArrow({ x, y, angle, color, size = 15 }) {
  const backX = x - size * Math.cos(angle);
  const backY = y - size * Math.sin(angle);
  const perpX = -Math.sin(angle) * size * 0.45;
  const perpY = Math.cos(angle) * size * 0.45;

  return (
    <polygon
      points={`${x},${y} ${backX + perpX},${backY + perpY} ${backX - perpX},${backY - perpY}`}
      fill={color}
      className="group-hover:fill-sky-600 pointer-events-none"
    />
  );
}
