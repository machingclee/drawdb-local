// Multiplicity labels are drawn on top of a class connector, so the renderer
// masks a gap out of the line behind each label. This module works out where
// the labels sit along the path and which rectangles have to disappear from
// the stroke. Keeping the geometry out of the component makes the placement
// easy to reason about (and to preview) on its own.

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
  const halfLength = pathLength / 2;
  if (pathLength <= 0) return null;

  const startAnchor = startLabel
    ? path.getPointAtLength(Math.min(START_DISTANCE, halfLength))
    : null;
  const endDistance =
    kind === "inheritance" ? INHERITANCE_END_DISTANCE : END_DISTANCE;
  const endAnchor = endLabel
    ? path.getPointAtLength(
        Math.max(0, pathLength - Math.min(endDistance, halfLength)),
      )
    : null;

  const holes = [];
  const addHole = (anchor, text, lengthAlongPath) => {
    if (!anchor || !text) return;
    const before = path.getPointAtLength(Math.max(0, lengthAlongPath - 3));
    const after = path.getPointAtLength(
      Math.min(pathLength, lengthAlongPath + 3),
    );
    const horizontal =
      Math.abs(after.x - before.x) >= Math.abs(after.y - before.y);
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
  addHole(startAnchor, startLabel, Math.min(START_DISTANCE, halfLength));
  addHole(endAnchor, endLabel, pathLength - Math.min(endDistance, halfLength));

  if (holes.length === 0) return null;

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
