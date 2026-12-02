// Multiplicity labels are drawn on top of a class connector, so the renderer
// masks a gap out of the line behind each label. A connector that is too short
// for that puts the labels beside the line instead, one on each side, so the
// two multiplicities can never be drawn over each other. This module works out
// where the labels sit along the path and which rectangles have to disappear
// from the stroke. Keeping the geometry out of the component makes the
// placement easy to reason about (and to preview) on its own.

export const MULTIPLICITY_FONT_SIZE = 15;
export const MULTIPLICITY_FONT_WEIGHT = 600;

// Distance from the connector's start / end where the label is centred. The
// start distance is deliberately longer than the source stub (32px) so the
// label lands on a straight run instead of on the first corner.
const START_DISTANCE = 50;
// The composition / aggregation diamond reaches 28px in from the tip, so the
// label has to start past it.
const END_DISTANCE = 50;
const INHERITANCE_END_DISTANCE = 34;

// Least distance between a label's centre and the card edge it belongs to.
// Both ends keep this minimum, so neither multiplicity is ever drawn on the
// card edge or over the corner where the line leaves the card. The end also
// has to clear the 28px composition / aggregation diamond, which is what sets
// the shared floor.
const MIN_EDGE_DISTANCE = 42;
// The inheritance triangle is only 14px deep, so its end floor can be smaller.
const MIN_INHERITANCE_EDGE_DISTANCE = 26;

// Empty line that always stays between the two labels. This is the difference
// between "0..*  1..*" and the two multiplicities being drawn on top of each
// other when a connector is short.
export const MULTIPLICITY_LABEL_GAP = 16;

// When a connector is too short for both labels on the line, the labels step
// to opposite sides of it instead of covering each other. The step is at least
// half a label plus half the regular gap, so the two boxes clear each other.
const MIN_LABEL_SIDE_OFFSET = 16;

// Minimum length of the final straight run when the end carries a label. The
// gap is 35px long and starts 32.5px from the tip, so a run any shorter than
// this lets the gap swallow the corner and leave the end marker disconnected.
// Class routing reserves this much straight line before the target card.
export const MULTIPLICITY_END_CLEARANCE = 72;

// Extra room around the text where the line is hidden. The gap follows the
// local direction of the connector: it is as long as the text along the line
// and only wide enough to cover the stroke across it, so it cannot bite into
// a segment around the corner.
const GAP_PADDING_ALONG = 10;
// The gap only has to be as wide as the stroke, plus enough margin that the
// hidden line does not peek out beside the text.
const GAP_ACROSS = 16;

// The mask region has to cover the whole stroke, including the parts of the
// labels that stick out of the path's bounding box.
const MASK_PADDING = 80;

let measureContext;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function measureWidth(text, fontFamily) {
  const fallback = text.length * MULTIPLICITY_FONT_SIZE * 0.6;
  if (typeof document === "undefined") return fallback;
  if (!measureContext) {
    measureContext = document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) return fallback;
  measureContext.font = `${MULTIPLICITY_FONT_WEIGHT} ${MULTIPLICITY_FONT_SIZE}px ${
    fontFamily || "sans-serif"
  }`;
  const width = measureContext.measureText(text).width;
  return Number.isFinite(width) ? width : fallback;
}

/**
 * Works out how far along the connector each multiplicity sits.
 *
 * Both labels keep their preferred spot when the connector is long enough to
 * hold them with a clear gap between the two text boxes. When it is not, they
 * keep their minimum distance from their own card edge and are reported as
 * `beside`, so the caller can put them on opposite sides of the line instead
 * of drawing "0..*" and "1..*" on top of each other.
 *
 * @param {{
 *   pathLength: number,
 *   kind?: string,
 *   hasStart?: boolean,
 *   hasEnd?: boolean,
 *   startWidth?: number,
 *   endWidth?: number,
 * }} options
 * @returns {{
 *   start: number,
 *   end: number,
 *   beside: boolean,
 * } | null}
 */
export function planMultiplicityAnchors({
  pathLength,
  kind,
  hasStart = false,
  hasEnd = false,
  startWidth = 0,
  endWidth = 0,
}) {
  if (!pathLength || pathLength <= 0 || (!hasStart && !hasEnd)) return null;

  const endPreference =
    kind === "inheritance" ? INHERITANCE_END_DISTANCE : END_DISTANCE;
  const endFloor =
    kind === "inheritance" ? MIN_INHERITANCE_EDGE_DISTANCE : MIN_EDGE_DISTANCE;

  // A label never crosses the middle of the connector: past it, it would sit
  // nearer the opposite end than its own.
  const reach = Math.min(pathLength / 2, pathLength - 12);

  // A lone label has nothing to collide with: keep it near its own end and
  // only pull it in when the connector is shorter than the preferred spot.
  if (!hasStart || !hasEnd) {
    if (hasStart) {
      return {
        start: clamp(START_DISTANCE, MIN_EDGE_DISTANCE, reach),
        end: 0,
        beside: false,
      };
    }
    return {
      start: 0,
      end: clamp(endPreference, endFloor, reach),
      beside: false,
    };
  }

  // The two text boxes need this much line between their centres, on top of
  // the room each label takes from its own end.
  const separation = startWidth / 2 + endWidth / 2 + MULTIPLICITY_LABEL_GAP;

  if (pathLength >= START_DISTANCE + endPreference + separation) {
    return { start: START_DISTANCE, end: endPreference, beside: false };
  }

  // Too short for both on the line: keep each label its minimum distance from
  // its own card edge and let them sit on opposite sides of the line, where
  // they cannot cover each other however short the connector is.
  return {
    start: Math.min(MIN_EDGE_DISTANCE, reach),
    end: Math.min(endFloor, reach),
    beside: true,
  };
}

function localDirection(path, length, pathLength) {
  const before = path.getPointAtLength(Math.max(0, length - 3));
  const after = path.getPointAtLength(Math.min(pathLength, length + 3));
  return {
    x: after.x - before.x,
    y: after.y - before.y,
  };
}

function placeLabel(path, length, pathLength, side, offset) {
  const point = path.getPointAtLength(clamp(length, 0, pathLength));
  if (!side) return point;

  const direction = localDirection(path, length, pathLength);
  const magnitude = Math.hypot(direction.x, direction.y);
  if (magnitude < 0.001) return point;

  // Unit normal of the line at this point, so the text can step aside.
  const nx = (-direction.y / magnitude) * offset * side;
  const ny = (direction.x / magnitude) * offset * side;
  return { x: point.x + nx, y: point.y + ny };
}

/**
 * Places the multiplicities of a class relationship and returns the mask that
 * hides the connector underneath them.
 *
 * @param {SVGPathElement} path - Rendered connector, used for measuring.
 * @param {{
 *   kind?: string,
 *   startLabel?: string,
 *   endLabel?: string,
 *   fontFamily?: string,
 * }} options
 * @returns {{
 *   anchors: {
 *     start: { x: number, y: number } | null,
 *     end: { x: number, y: number } | null,
 *   },
 *   mask: {
 *     x: number,
 *     y: number,
 *     width: number,
 *     height: number,
 *     holes: { x: number, y: number, width: number, height: number }[],
 *   },
 * } | null}
 */
export function buildMultiplicityLayout(
  path,
  { kind, startLabel, endLabel, fontFamily = "" },
) {
  if (!path || (!startLabel && !endLabel)) return null;

  const pathLength = path.getTotalLength();
  if (pathLength <= 0) return null;

  const startWidth = startLabel ? measureWidth(startLabel, fontFamily) : 0;
  const endWidth = endLabel ? measureWidth(endLabel, fontFamily) : 0;

  const plan = planMultiplicityAnchors({
    pathLength,
    kind,
    hasStart: Boolean(startLabel),
    hasEnd: Boolean(endLabel),
    startWidth,
    endWidth,
  });
  if (!plan) return null;

  const startLength = startLabel ? plan.start : null;
  const endLength = endLabel ? pathLength - plan.end : null;

  // Labels that had to step aside are beside the stroke already, so the step
  // has to be wide enough for the two text boxes to clear each other.
  const sideOffset = Math.max(
    MIN_LABEL_SIDE_OFFSET,
    Math.max(startWidth, endWidth) / 2 + MULTIPLICITY_LABEL_GAP / 2,
  );
  const startSide = plan.beside ? 1 : 0;
  const endSide = plan.beside ? -1 : 0;

  const startAnchor =
    startLength === null
      ? null
      : placeLabel(path, startLength, pathLength, startSide, sideOffset);
  const endAnchor =
    endLength === null
      ? null
      : placeLabel(path, endLength, pathLength, endSide, sideOffset);

  const holes = [];
  const addHole = (anchor, text, lengthAlongPath) => {
    if (!anchor || !text) return;
    const direction = localDirection(path, lengthAlongPath, pathLength);
    const horizontal = Math.abs(direction.x) >= Math.abs(direction.y);
    const textWidth = measureWidth(text, fontFamily);
    const along = horizontal
      ? textWidth + GAP_PADDING_ALONG * 2
      : MULTIPLICITY_FONT_SIZE + GAP_PADDING_ALONG * 2;
    const across = GAP_ACROSS;
    holes.push(
      horizontal
        ? {
            x: anchor.x - along / 2,
            y: anchor.y - across / 2,
            width: along,
            height: across,
          }
        : {
            x: anchor.x - across / 2,
            y: anchor.y - along / 2,
            width: across,
            height: along,
          },
    );
  };
  if (!plan.beside) {
    addHole(startAnchor, startLabel, startLength);
    addHole(endAnchor, endLabel, endLength);
  }

  if (!startAnchor && !endAnchor) return null;

  const box = path.getBBox();
  return {
    anchors: { start: startAnchor, end: endAnchor },
    mask: {
      x: box.x - MASK_PADDING,
      y: box.y - MASK_PADDING,
      width: box.width + MASK_PADDING * 2,
      height: box.height + MASK_PADDING * 2,
      holes,
    },
  };
}
