export const defaultBlue = "#175e7a";
export const defaultAreaColor = "#f2fcf7";
export const defaultNoteTheme = "#fcf7ac";
export const defaultRelationshipColor = "#808080";
export const noteWidth = 180;
export const noteRadius = 3;
export const noteFold = 24;
// Vertical space the note box adds around its text: the folded corner clearance
// on top (pt-6) plus the bottom padding (pb-2). Kept in one place so the auto
// height in Note.jsx and NoteFields.jsx stay in sync.
export const noteContentOffset = noteFold + 8;
export const darkBgTheme = "#16161A";
export const stringColor = "text-orange-500";
export const intColor = "text-yellow-500";
export const decimalColor = "text-lime-500";
export const booleanColor = "text-violet-500";
export const binaryColor = "text-emerald-500";
export const enumSetColor = "text-sky-500";
export const documentColor = "text-indigo-500";
export const networkIdColor = "text-rose-500";
export const geometricColor = "text-fuchsia-500";
export const vectorColor = "text-slate-500";
export const otherColor = "text-zinc-500";
export const dateColor = "text-cyan-500";
export const tableHeaderHeight = 44;
export const tableWidth = 300;
export const minTableWidth = 180;
export const maxTableWidth = 480;
export const gridSize = 24;
export const gridCircleRadius = 0.85;
export const tableFieldHeight = 44;
// Fixed card theme (pale gold fill, gold outline). Table colour data is kept per table
// but no longer drives the card styling.
export const tableBorderColor = "#d1b765";
// Multiplicity text needs more contrast than the connector line it sits on.
export const classRelationshipLabelColor = "#8a6a1f";
export const tableHeaderTint = "#fdf2d0";
export const tableTitleFontSize = 18;
export const tableFieldFontSize = 17;
export const tableColorStripHeight = 0;
export const pngExportPixelRatio = 4;
export const minAreaSize = 120;
export const keyboardPanStep = 60;

export const RelationshipKind = {
  FOREIGN_KEY: "fk",
  COMPOSITION: "composition",
  AGGREGATION: "aggregation",
  INHERITANCE: "inheritance",
};

export const classRelationshipKinds = [
  RelationshipKind.COMPOSITION,
  RelationshipKind.AGGREGATION,
  RelationshipKind.INHERITANCE,
];

export const relationshipKindLabels = {
  [RelationshipKind.COMPOSITION]: "Composition",
  [RelationshipKind.AGGREGATION]: "Aggregation",
  [RelationshipKind.INHERITANCE]: "Inheritance",
};

// The UML multiplicities offered for a class relationship end. The stored
// value stays a free string so older diagrams with custom text still render.
export const classMultiplicities = ["1", "0..1", "0..*", "1..*"];

// An inheritance (generalization) is 1:1 — a specialization row belongs to
// exactly one base row — so "1" is the implied default and is not drawn. The
// only annotation worth offering is the one-to-many case used by physical
// schemas where one base row is shared by several specialization rows.
export const inheritanceMultiplicities = ["1..*"];

export function classMultiplicityOptions(current, noneLabel = "None", kind) {
  const value = current ?? "";

  if (kind === RelationshipKind.INHERITANCE) {
    const options = [
      // "1" is stored as an empty label: it means "draw nothing".
      { label: "1", value: "" },
      ...inheritanceMultiplicities.map((multiplicity) => ({
        label: multiplicity,
        value: multiplicity,
      })),
    ];
    // Keep a legacy/custom value selectable instead of silently dropping it.
    if (value && value !== "1" && !inheritanceMultiplicities.includes(value)) {
      options.push({ label: value, value });
    }
    return options;
  }

  return [
    ...classMultiplicities.map((multiplicity) => ({
      label: multiplicity,
      value: multiplicity,
    })),
    ...(value && !classMultiplicities.includes(value)
      ? [{ label: value, value }]
      : []),
    { label: noneLabel, value: "" },
  ];
}

/**
 * The label actually drawn for a class relationship end. Inheritance defaults to
 * 1:1, so a stored "1" (from an older file) means "no label".
 */
export function drawnMultiplicity(kind, label) {
  if (!label) return "";
  return kind === RelationshipKind.INHERITANCE && label === "1" ? "" : label;
}

export function isClassRelationship(relationship) {
  return Boolean(
    relationship?.kind && relationship.kind !== RelationshipKind.FOREIGN_KEY,
  );
}

/**
 * Parent and child of a class relationship.
 *
 * `from` is the parent: the table that owns the diamond or the inheritance
 * triangle. `to` is the child. Older files stored that marker on `endTableId`
 * and the other table on `startTableId`, and did not have these fields.
 */
export function classEndpoints(relationship) {
  if (relationship?.from != null && relationship?.to != null) {
    return { from: relationship.from, to: relationship.to };
  }
  return {
    from: relationship?.endTableId,
    to: relationship?.startTableId,
  };
}

/** Adds `from` and `to` to a class relationship loaded from an older file. */
export function normalizeClassRelationship(relationship) {
  if (!isClassRelationship(relationship)) return relationship;
  const { from, to } = classEndpoints(relationship);
  const stored =
    relationship.from === from &&
    relationship.to === to &&
    relationship.startTableId === to &&
    relationship.endTableId === from;
  if (stored) return relationship;
  return {
    ...relationship,
    from,
    to,
    // The line still runs from the child to the parent, so the marker stays
    // on `from`. Foreign-key rows keep their own start and end fields.
    startTableId: to,
    endTableId: from,
  };
}

export const Cardinality = {
  /** No cardinality annotation: the FK edge is drawn as a plain arrow. */
  NONE: "none",
  ONE_TO_ONE: "one_to_one",
  ONE_TO_MANY: "one_to_many",
  MANY_TO_ONE: "many_to_one",
};

// A foreign-key edge only annotates the one case the picture cannot show by
// itself: the referenced row may be shared by several referencing rows. "One to
// one" is the plain meaning of an FK arrow, so it is not offered — an edge with
// no annotation is a 1:1. `one_to_many` is just the inverted reading of
// `many_to_one` (the edge runs start -> end), so it is folded into it.
export const fkCardinalities = [Cardinality.NONE, Cardinality.MANY_TO_ONE];

/** Folds older FK values into the two the editor offers. */
export function normalizeFkCardinality(relationship) {
  if (isClassRelationship(relationship)) return relationship;
  const cardinality = relationship?.cardinality;
  if (cardinality === Cardinality.ONE_TO_MANY) {
    return { ...relationship, cardinality: Cardinality.MANY_TO_ONE };
  }
  if (cardinality === Cardinality.ONE_TO_ONE) {
    // 1:1 is the implied default; drop the redundant annotation.
    return { ...relationship, cardinality: Cardinality.NONE };
  }
  return relationship;
}

export const Constraint = {
  NONE: "No action",
  RESTRICT: "Restrict",
  CASCADE: "Cascade",
  SET_NULL: "Set null",
  SET_DEFAULT: "Set default",
};

export const Tab = {
  TABLES: "1",
  RELATIONSHIPS: "2",
  AREAS: "3",
  NOTES: "4",
  TYPES: "5",
  ENUMS: "6",
  VIEWS: "7",
  SQL_HEADER: "8",
};

export const ObjectType = {
  NONE: 0,
  TABLE: 1,
  AREA: 2,
  NOTE: 3,
  RELATIONSHIP: 4,
  TYPE: 5,
  ENUM: 6,
  DBML: 7,
  VIEW: 8,
  // A row inside a table card. It is a separate selection target from its
  // table: `id` is the table id and `fid` is the field id.
  FIELD: 9,
};

export const Action = {
  ADD: 0,
  MOVE: 1,
  DELETE: 2,
  EDIT: 3,
};

export const State = {
  NONE: 0,
  SAVING: 1,
  SAVED: 2,
  LOADING: 3,
  ERROR: 4,
  FAILED_TO_LOAD: 5,
};

export const MODAL = {
  NONE: 0,
  IMG: 1,
  CODE: 2,
  IMPORT: 3,
  RENAME: 4,
  OPEN: 5,
  SAVEAS: 6,
  IMPORT_SRC: 8,
  LANGUAGE: 10,
  SHARE: 11,
  CONFIG_CUSTOM_TYPES: 12,
  IMPORT_DB: 13,
};

export const STATUS = {
  NONE: 0,
  WARNING: 1,
  ERROR: 2,
  OK: 3,
};

export const SIDESHEET = {
  NONE: 0,
  TIMELINE: 1,
  VERSIONS: 2,
};

export const DB = {
  MYSQL: "mysql",
  POSTGRES: "postgresql",
  MSSQL: "transactsql",
  SQLITE: "sqlite",
  MARIADB: "mariadb",
  ORACLESQL: "oraclesql",
  GENERIC: "generic",
};

export const IMPORT_FROM = {
  JSON: 0,
  DBML: 1,
};
