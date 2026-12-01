const EPSILON = 0.01;

function round(value) {
  return Math.round(value * 100) / 100;
}

/**
 * Builds an SVG path through the given orthogonal points using only straight
 * segments. Every bend is a sharp right angle: the path never contains an arc
 * or a curve command, so no corner is ever rounded. Consecutive duplicate
 * points are skipped.
 *
 * @param {{x: number, y: number}[]} points
 * @returns {string}
 */
export function buildOrthogonalPath(points) {
  const deduped = [];
  for (const point of points) {
    const previous = deduped[deduped.length - 1];
    if (
      !previous ||
      Math.abs(previous.x - point.x) > EPSILON ||
      Math.abs(previous.y - point.y) > EPSILON
    ) {
      deduped.push(point);
    }
  }

  if (deduped.length < 2) return "";

  let path = `M ${round(deduped[0].x)} ${round(deduped[0].y)}`;
  for (let i = 1; i < deduped.length; i++) {
    path += ` L ${round(deduped[i].x)} ${round(deduped[i].y)}`;
  }
  return path;
}
