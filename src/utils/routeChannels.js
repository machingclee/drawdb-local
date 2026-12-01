// Shared bookkeeping for relationship routing.
//
// Every connector in the diagram - foreign key, composite foreign key and
// class relationship - is routed through one occupancy map. A connector first
// asks for free channels (vertical lanes and horizontal rows) and then commits
// the segments it actually drew, so a later connector can never reuse a run
// that is already taken. This is what keeps two lines from being drawn on top
// of each other, whatever their kind.

export const EPSILON = 0.2;

// Two parallel runs closer than this read as one line, so they count as an
// overlap. It also sets the default step of the channel searches.
export const MIN_SEPARATION = 10;

// A connector keeps this much space from a table card, so a lane never runs
// along a card border.
export const WALL_PADDING = 8;

function isVerticalSegment(segment) {
  return Math.abs(segment.x2 - segment.x1) < 0.01;
}

/**
 * Parses the absolute "M x y L x y ..." path strings built by
 * buildOrthogonalPath() back into points. Used to register paths that were
 * produced elsewhere (composite forks, class routes) in the occupancy map.
 *
 * @param {string} path
 * @returns {{x: number, y: number}[]}
 */
export function parsePathPoints(path) {
  const numbers = path?.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const points = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    points.push({ x: numbers[i], y: numbers[i + 1] });
  }
  return points;
}

/**
 * Parses a path made of several "M ... L ..." sub-paths (the fork of a
 * composite foreign key) into one polyline per sub-path.
 *
 * @param {string} path
 * @returns {{x: number, y: number}[][]}
 */
export function parsePathSubpaths(path) {
  if (!path) return [];
  return path
    .split("M")
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => parsePathPoints(chunk));
}

/**
 * Turns a polyline into axis-aligned segments with the values the searches
 * need: the fixed coordinate (`offset`), the coordinate the segment spans
 * (`low` / `high`) and its orientation.
 *
 * @param {{x: number, y: number}[]} points
 * @returns {{
 *   vertical: boolean,
 *   x1: number, y1: number, x2: number, y2: number,
 *   offset: number, low: number, high: number,
 * }[]}
 */
export function segmentsOfPoints(points = []) {
  const segments = [];
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i];
    const to = points[i + 1];
    if (Math.abs(from.x - to.x) < 0.01 && Math.abs(from.y - to.y) < 0.01) {
      continue;
    }
    const vertical = isVerticalSegment({ x1: from.x, x2: to.x });
    segments.push({
      vertical,
      x1: from.x,
      y1: from.y,
      x2: to.x,
      y2: to.y,
      offset: vertical ? from.x : from.y,
      low: vertical ? Math.min(from.y, to.y) : Math.min(from.x, to.x),
      high: vertical ? Math.max(from.y, to.y) : Math.max(from.x, to.x),
    });
  }
  return segments;
}

/**
 * Creates the shared occupancy map for one routing pass.
 *
 * @param {{x: number, y: number, width: number, height: number}[]} tableRects
 */
export function createOccupancy(tableRects = []) {
  return {
    rects: tableRects.map((rect) => ({ ...rect })),
    verticals: [],
    horizontals: [],
    // Table-edge points that a connector already owns, such as the column
    // branches of a composite foreign key.
    ports: [],
  };
}

/**
 * Registers drawn segments so later connectors keep clear of them.
 *
 * @param {ReturnType<typeof createOccupancy>} occupancy
 * @param {ReturnType<typeof segmentsOfPoints>} segments
 * @param {string} owner - relationship id, used only for debugging.
 */
export function addSegments(occupancy, segments, owner) {
  for (const segment of segments) {
    if (segment.high - segment.low < 0.5) continue;
    const entry = {
      offset: segment.offset,
      low: segment.low,
      high: segment.high,
      owner,
    };
    if (segment.vertical) occupancy.verticals.push(entry);
    else occupancy.horizontals.push(entry);
  }
}

export function overlapLength(aLow, aHigh, bLow, bHigh) {
  return Math.min(aHigh, bHigh) - Math.max(aLow, bLow);
}

/**
 * True when a vertical run at `x` between `low` and `high` is clear of every
 * table card and of every vertical run already drawn.
 */
export function isVerticalFree(
  occupancy,
  x,
  low,
  high,
  separation = MIN_SEPARATION,
) {
  for (const rect of occupancy.rects) {
    if (
      x > rect.x - WALL_PADDING &&
      x < rect.x + rect.width + WALL_PADDING &&
      overlapLength(low, high, rect.y, rect.y + rect.height) > 0.5
    ) {
      return false;
    }
  }
  for (const vertical of occupancy.verticals) {
    if (
      Math.abs(vertical.offset - x) < separation &&
      overlapLength(low, high, vertical.low, vertical.high) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

/** Horizontal counterpart of isVerticalFree(). */
export function isHorizontalFree(
  occupancy,
  y,
  low,
  high,
  separation = MIN_SEPARATION,
) {
  for (const rect of occupancy.rects) {
    if (
      y > rect.y - WALL_PADDING &&
      y < rect.y + rect.height + WALL_PADDING &&
      overlapLength(low, high, rect.x, rect.x + rect.width) > 0.5
    ) {
      return false;
    }
  }
  for (const horizontal of occupancy.horizontals) {
    if (
      Math.abs(horizontal.offset - y) < separation &&
      overlapLength(low, high, horizontal.low, horizontal.high) > 0.5
    ) {
      return false;
    }
  }
  return true;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// When a corridor is too narrow for every connector to keep MIN_SEPARATION,
// the lines are packed tighter rather than drawn on top of each other. Even the
// last level leaves a visible gap between two strokes.
const SEPARATION_FLOOR = 4;
const SEPARATION_LEVELS = [MIN_SEPARATION, 8, 6, SEPARATION_FLOOR];

function separationLevels(separation) {
  return [
    ...new Set([
      separation,
      ...SEPARATION_LEVELS.filter((level) => level < separation),
    ]),
  ].filter((level) => level >= SEPARATION_FLOOR);
}

/**
 * Runs the outward scan at the requested separation first, then at tighter
 * separations, and only clamps when the corridor cannot host the run at all.
 */
function scanForChannel(
  { preferred, direction, min, max, step, maxSteps },
  fits,
) {
  for (const separation of fits.separationLevels) {
    const free = (candidate) =>
      candidate >= min && candidate <= max && fits.at(candidate, separation);
    if (free(preferred)) return preferred;
    const stride = Math.max(step, EPSILON);
    for (let index = 1; index <= maxSteps; index++) {
      for (const sign of [direction, -direction]) {
        const candidate = preferred + sign * stride * index;
        if (candidate < min || candidate > max) continue;
        if (free(candidate)) return candidate;
      }
    }
  }
  return clamp(preferred, min, max);
}

/**
 * Finds the free vertical channel closest to `preferred`, searching towards
 * `direction` first. `low` / `high` delimit the run along the y axis, so two
 * lanes only conflict where they actually share rows.
 *
 * @returns {number} the chosen x, clamped into [min, max] when nothing fits.
 */
export function findFreeLane(
  occupancy,
  {
    preferred,
    direction = 1,
    min = -Infinity,
    max = Infinity,
    low,
    high,
    separation = MIN_SEPARATION,
    step = MIN_SEPARATION,
    maxSteps = 240,
  },
) {
  return scanForChannel(
    { preferred, direction, min, max, step, maxSteps },
    {
      separationLevels: separationLevels(separation),
      at: (x, level) => isVerticalFree(occupancy, x, low, high, level),
    },
  );
}

/**
 * Horizontal counterpart of findFreeLane(). `low` / `high` delimit the run
 * along the x axis.
 */
export function findFreeRow(
  occupancy,
  {
    preferred,
    direction = 1,
    min = -Infinity,
    max = Infinity,
    low,
    high,
    separation = MIN_SEPARATION,
    step = MIN_SEPARATION,
    maxSteps = 240,
  },
) {
  return scanForChannel(
    { preferred, direction, min, max, step, maxSteps },
    {
      separationLevels: separationLevels(separation),
      at: (y, level) => isHorizontalFree(occupancy, y, low, high, level),
    },
  );
}

/**
 * True when an axis-aligned segment cuts through the inside of a card. A
 * segment that only touches an edge (a stub leaving the card) is not a
 * crossing.
 */
export function segmentCrossesRect(segment, rect, inset = 0.5) {
  const minX = Math.min(segment.x1, segment.x2);
  const maxX = Math.max(segment.x1, segment.x2);
  const minY = Math.min(segment.y1, segment.y2);
  const maxY = Math.max(segment.y1, segment.y2);
  return (
    maxX > rect.x + inset &&
    minX < rect.x + rect.width - inset &&
    maxY > rect.y + inset &&
    minY < rect.y + rect.height - inset
  );
}

/**
 * Number of already drawn runs this segment would be stacked on (collinear or
 * too close to be told apart).
 */
export function countSegmentOverlaps(
  segment,
  occupancy,
  separation = MIN_SEPARATION,
) {
  const pool = segment.vertical ? occupancy.verticals : occupancy.horizontals;
  let count = 0;
  for (const other of pool) {
    if (
      Math.abs(other.offset - segment.offset) < separation &&
      overlapLength(segment.low, segment.high, other.low, other.high) > 1
    ) {
      count++;
    }
  }
  return count;
}

/** Number of perpendicular runs this segment cuts through. */
export function countSegmentCrossings(segment, occupancy) {
  const pool = segment.vertical ? occupancy.horizontals : occupancy.verticals;
  let count = 0;
  for (const other of pool) {
    if (
      other.offset > segment.low + 1 &&
      other.offset < segment.high - 1 &&
      segment.offset > other.low + 1 &&
      segment.offset < other.high - 1
    ) {
      count++;
    }
  }
  return count;
}
