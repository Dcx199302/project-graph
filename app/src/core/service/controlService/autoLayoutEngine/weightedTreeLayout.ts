import { ConvexHull } from "@/core/algorithm/geometry/convexHull";
import { Vector } from "@graphif/data-structures";
import type { Rectangle } from "@graphif/shapes";

const incomingGap = Math.PI / 2;
const minimumNodeGap = 52;
const maximumNodeGap = 160;
const clusterGap = 88;
const groupOuterMargin = 24;
const minimumLargeGroupShortSide = 240;
const maximumGroupClearance = 96;
const connectionClearance = 16;
const connectionObstructionCost = 2 * minimumNodeGap;
const descendantDistanceStep = 30;
const maximumDescendantDistance = 240;
const maximumAngleAdjustment = Math.PI / 6;
const incomingGapCosine = Math.cos(Math.PI - incomingGap / 2);
const minimumWeightDifference = 0.35;
const maximumSideBranchDescendants = 3;

type Branch = {
  id: string;
  rectangle: Rectangle;
  children: Branch[];
  descendants: number;
  area: number;
  isGroup: boolean;
  entryOffset?: Vector;
  incomingAngle?: number;
  angle?: number;
  preferredDistance?: number;
  sector?: { heading: number; allowedTurn: number };
};
type LayoutEdge = { source: string; target: string; targetOffset?: Vector };

type NodeBounds = { center: Vector; halfSize: Vector };
type Hull = readonly Vector[];
type Interval = { enter: number; exit: number };

function getBranchWeight(branch: Branch): number {
  return Math.log2(1 + branch.descendants) + Math.log2(1 + Math.sqrt(branch.area) / 160);
}

function isCluster(branch: Branch): boolean {
  return branch.isGroup || branch.children.length > 0;
}

function getGroupClearance(branch: Branch): number {
  const shortSide = Math.min(branch.rectangle.width, branch.rectangle.height);
  return branch.isGroup && shortSide >= minimumLargeGroupShortSide ? Math.min(maximumGroupClearance, shortSide / 5) : 0;
}

function getRingStep(branch: Branch): number {
  const largestCount = branch.children.reduce((max, child) => Math.max(max, child.descendants), 1);
  // 大树共用较小的层距，子孙数量仍然决定半径的先后。
  return Math.min(descendantDistanceStep, maximumDescendantDistance / largestCount);
}

function compareBranchRings(a: Branch, b: Branch): number {
  return a.descendants - b.descendants || Number(isCluster(a)) - Number(isCluster(b)) || a.area - b.area;
}

function spreadHeavyBranches(children: { child: Branch; load: number }[], fullFan: boolean) {
  if (children.length < 3) return children;
  const ranked = children.toSorted((a, b) => a.load - b.load);
  let split = 0;
  let largestGap = minimumWeightDifference;
  for (let index = 1; index < ranked.length - 1; index++) {
    const gap = ranked[index].load - ranked[index - 1].load;
    if (!isCluster(ranked[index].child) || gap <= largestGap) continue;
    split = index;
    largestGap = gap;
  }
  if (split === 0) return children;

  const heavySet = new Set(ranked.slice(split).filter(({ child }) => isCluster(child)));
  const heavy = children.filter((item) => heavySet.has(item));
  if (heavy.length < 2) return children;
  const light = children.filter((item) => !heavySet.has(item));
  // 大簇先均匀占位，其余分支按原顺序填入空位。
  const slots = new Map(
    heavy.map((item, index) => {
      const slot = fullFan
        ? Math.floor((index * children.length) / heavy.length)
        : Math.round((index * (children.length - 1)) / (heavy.length - 1));
      return [slot, item];
    }),
  );
  let nextLight = 0;
  return children.map((_, index) => slots.get(index) ?? light[nextLight++]);
}

function getChildSectors(branch: Branch) {
  const angle = branch.angle ?? branch.incomingAngle;
  const children = branch.children.map((child) => ({ child, load: getBranchWeight(child) }));
  const mixed =
    children.length > 2 && children.some(({ child }) => child.isGroup) && children.some(({ child }) => !child.isGroup);
  const halfSpan = angle === undefined ? Math.PI : Math.PI - incomingGap / 2;
  const sideBranches =
    angle === undefined || children.length < 3
      ? []
      : children
          .filter(({ child }) => !child.isGroup && child.descendants <= maximumSideBranchDescendants)
          .sort((a, b) => a.load - b.load)
          .slice(0, 2);
  const outward = angle ?? -Math.PI / 4;
  const sideWidth = halfSpan - Math.PI / 2;
  // 短枝可以绕到来线两侧，给大簇留出向外展开的空间。
  const sides = sideBranches.map((item, index) => ({
    ...item,
    heading: outward + (index === 0 ? -1 : 1) * (Math.PI / 2 + sideWidth / 2),
    width: sideWidth,
  }));
  const forward = spreadHeavyBranches(
    children.filter((item) => !sideBranches.includes(item)),
    angle === undefined,
  );
  const start = branch.incomingAngle !== undefined || sides.length > 0 ? Math.PI / 2 : halfSpan;
  const end = branch.incomingAngle !== undefined || sides.length > 1 ? Math.PI / 2 : halfSpan;
  const totalShares = forward.reduce((sum, { load }) => sum + 1 + load / 2, 0);
  const span = start + end;
  let startAngle = outward - start;
  return [
    ...sides,
    ...forward.map(({ child, load }) => {
      const weightedWidth = (span * (1 + load / 2)) / totalShares;
      // 混排时给每条辐射方向保留大致相同的空间，大分组仍有更大的避让余量。
      const width = mixed ? (4 * (span / forward.length) + weightedWidth) / 5 : weightedWidth;
      const heading = startAngle + width / 2;
      startAngle += width;
      return { child, load, heading, width };
    }),
  ].map(({ child, heading, width }) => ({
    child,
    heading,
    allowedTurn: Math.min(maximumAngleAdjustment, width * (!mixed ? 0.45 : getGroupClearance(child) > 0 ? 0.38 : 0.25)),
  }));
}

function getNodeGap(firstHalfSize: Vector, secondHalfSize: Vector): number {
  // 按较大节点的短边留白，单行长标题也能保持紧凑。
  const halfShortSide = Math.max(
    Math.min(firstHalfSize.x, firstHalfSize.y),
    Math.min(secondHalfSize.x, secondHalfSize.y),
  );
  return Math.max(minimumNodeGap, Math.min(maximumNodeGap, halfShortSide / 2));
}

function axisInterval(offset: number, extent: number, direction: number): [number, number] {
  if (Math.abs(direction) < 1e-9) {
    return Math.abs(offset) < extent ? [-Infinity, Infinity] : [Infinity, -Infinity];
  }
  const first = (offset - extent) / direction;
  const last = (offset + extent) / direction;
  return [Math.min(first, last), Math.max(first, last)];
}

function skipBlockedDistances(blocked: Interval[], distance: number): number {
  blocked.sort((a, b) => a.enter - b.enter);
  for (const { enter, exit } of blocked) {
    if (enter >= distance) break;
    distance = Math.max(distance, exit);
  }
  return distance;
}

function findClearDistance(
  center: Vector,
  direction: Vector,
  halfSize: Vector,
  occupied: readonly NodeBounds[],
  distance: number,
): number {
  const blocked: Interval[] = [];
  for (const other of occupied) {
    const gap = getNodeGap(halfSize, other.halfSize);
    const [left, right] = axisInterval(other.center.x - center.x, other.halfSize.x + halfSize.x + gap, direction.x);
    const [top, bottom] = axisInterval(other.center.y - center.y, other.halfSize.y + halfSize.y + gap, direction.y);
    const enter = Math.max(left, top);
    const exit = Math.min(right, bottom);
    if (enter < exit && exit > distance) blocked.push({ enter, exit });
  }
  return skipBlockedDistances(blocked, distance);
}

function getNodeHull(halfSize: Vector): Hull {
  const { x, y } = halfSize;
  return [new Vector(-x, -y), new Vector(x, -y), new Vector(x, y), new Vector(-x, y)];
}

function projectHull(hull: Hull, axis: Vector): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const point of hull) {
    const value = point.dot(axis);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return [min, max];
}

function getHullCollision(moving: Hull, obstacle: Hull, direction: Vector, clearance: number): Interval | undefined {
  let enter = -Infinity;
  let exit = Infinity;
  // 各投影都重叠的距离区间，才会发生整簇碰撞。
  for (const hull of [moving, obstacle]) {
    for (const [index, point] of hull.entries()) {
      const axis = hull[(index + 1) % hull.length].subtract(point).getPerpendicular();
      if (axis.isZero()) continue;
      const [movingMin, movingMax] = projectHull(moving, axis);
      const [obstacleMin, obstacleMax] = projectHull(obstacle, axis);
      const offset = (obstacleMax + obstacleMin - movingMax - movingMin) / 2;
      const gap = clearance * (Math.abs(axis.x) + Math.abs(axis.y));
      const extent = (obstacleMax - obstacleMin + movingMax - movingMin) / 2 + gap;
      const [start, end] = axisInterval(offset, extent, direction.dot(axis));
      enter = Math.max(enter, start);
      exit = Math.min(exit, end);
      if (enter >= exit) return;
    }
  }
  return { enter, exit };
}

function packBranchHulls(branches: readonly Branch[], positions: Map<string, Vector>): void {
  const origin = Vector.getZero();
  const originHull = [origin];
  const hulls = new Map<Branch, Hull>();
  const offsets = new Map<Branch, Vector>();
  const centers = new Map(
    branches.map((branch) => [branch, positions.get(branch.id)!.add(branch.rectangle.size.divide(2))]),
  );
  const fixedRoots = new Map(
    branches
      .filter((branch) => branch.angle === undefined)
      .map((root) => [root, getNodeHull(root.rectangle.size.divide(2))]),
  );
  for (const branch of [...branches].reverse()) {
    const center = centers.get(branch)!;
    const occupied = [getNodeHull(branch.rectangle.size.divide(2))];
    const obstacles = [{ hull: occupied[0], cluster: false, isGroup: branch.isGroup }];
    const connections: Hull[] = [];
    if (branch.angle === undefined) {
      for (const [root, hull] of fixedRoots) {
        if (root === branch) continue;
        const offset = centers.get(root)!.subtract(center);
        obstacles.push({
          hull: hull.map((point) => point.add(offset)),
          cluster: isCluster(root),
          isGroup: root.isGroup,
        });
      }
    }
    const ringStep = getRingStep(branch);
    const children = branch.children.toSorted(compareBranchRings);
    let lastCount = 0;
    let farthestPreferredDistance = 0;
    let minimumDistance = 0;
    for (const child of children) {
      const hull = hulls.get(child)!;
      const cluster = isCluster(child);
      const groupClearance = getGroupClearance(child);
      const offset = centers.get(child)!.subtract(center);
      const direction = offset.normalize();
      const originalDistance = offset.magnitude();
      if (child.descendants > lastCount) {
        // 兄弟簇的避让位移不应把其他方向上的簇一并推远。
        minimumDistance = farthestPreferredDistance + (child.descendants - lastCount) * ringStep;
        lastCount = child.descendants;
      }
      const placeOnRay = (direction: Vector, targetDistance: number) => {
        // 连到组内节点时，沿射线对齐实际入口，同时带着整个组框做碰撞检测。
        const shift = child.entryOffset
          ? direction.multiply(direction.dot(child.entryOffset)).subtract(child.entryOffset)
          : undefined;
        const alignedHull = shift ? hull.map((point) => point.add(shift)) : hull;
        const blocked: Interval[] = [];
        const nearby: Interval[] = [];
        const connectionObstacles: Interval[] = [];
        for (const [index, other] of obstacles.entries()) {
          const gap = cluster && other.cluster ? clusterGap : minimumNodeGap;
          const clearance = gap + (child.isGroup || other.isGroup ? groupOuterMargin : 0);
          const collision = getHullCollision(alignedHull, other.hull, direction, clearance);
          if (collision && collision.exit > targetDistance) blocked.push(collision);
          if (index > 0) {
            const obstruction = getHullCollision(originHull, other.hull, direction, connectionClearance);
            if (obstruction && obstruction.exit > 0) connectionObstacles.push(obstruction);
          }
          if (groupClearance > 0 && index > 0) {
            const proximity = getHullCollision(alignedHull, other.hull, direction, clearance + groupClearance);
            if (proximity && proximity.exit > targetDistance) nearby.push(proximity);
          }
        }
        const distance = skipBlockedDistances(blocked, targetDistance);
        // 额外留白只用来挑方向，距离仍由权重和实际碰撞决定。
        const crowding = nearby.length
          ? Math.min(groupClearance, skipBlockedDistances(nearby, distance) - distance)
          : 0;
        const translation = direction.multiply(distance);
        // 用节点中心到实际接线点的线段预留通道，曲线仍交给渲染器。
        const connectionLength = distance + (child.entryOffset?.dot(direction) ?? 0);
        let obstructions = connectionObstacles.filter(({ enter }) => enter < connectionLength).length;
        for (const connection of connections) {
          const obstruction = getHullCollision(alignedHull, connection, direction, connectionClearance);
          if (obstruction && obstruction.enter < distance && distance < obstruction.exit) obstructions++;
        }
        return { distance, crowding, obstructions, translation: shift ? translation.add(shift) : translation };
      };
      const targetDistance = Math.max(child.preferredDistance!, minimumDistance);
      const placement = placeOnRay(direction, targetDistance);
      const { distance, crowding, obstructions } = placement;
      let translation =
        !child.entryOffset && Math.abs(distance - originalDistance) <= 1e-8 ? offset : placement.translation;
      if (obstructions > 0 || crowding > 0 || distance > targetDistance + minimumNodeGap / 2) {
        const { heading, allowedTurn } = child.sector!;
        let score = distance + crowding / 2 + obstructions * connectionObstructionCost;
        // 整簇可在原扇区内换一条射线，簇内节点的相对位置保持固定。
        for (const fraction of [0, -0.5, 0.5, -1, 1]) {
          const angle = heading + allowedTurn * fraction;
          const candidate = Vector.fromAngle(angle);
          if (child.children.some((node) => offsets.get(node)!.normalize().dot(candidate) < incomingGapCosine)) {
            continue;
          }
          const placement = placeOnRay(candidate, targetDistance);
          const candidateScore =
            placement.distance +
            placement.crowding / 2 +
            placement.obstructions * connectionObstructionCost +
            (minimumNodeGap / 2) * Math.abs(angle - child.angle!);
          if (candidateScore + 1e-6 >= score) continue;
          translation = placement.translation;
          score = candidateScore;
        }
      }
      offsets.set(child, translation);
      const movedHull = hull.map((point) => point.add(translation));
      occupied.push(movedHull);
      obstacles.push({ hull: movedHull, cluster, isGroup: child.isGroup });
      connections.push([origin, child.entryOffset ? translation.add(child.entryOffset) : translation]);
      hulls.delete(child);
      farthestPreferredDistance = Math.max(farthestPreferredDistance, targetDistance);
    }
    const hull = occupied.length === 1 ? occupied[0] : ConvexHull.computeConvexHull(occupied.flat());
    if (branch.angle === undefined) fixedRoots.set(branch, hull);
    else hulls.set(branch, hull);
  }

  for (const branch of branches) {
    const center = centers.get(branch)!;
    for (const child of branch.children) {
      const childCenter = center.add(offsets.get(child)!);
      centers.set(child, childCenter);
      positions.set(child.id, childCenter.subtract(child.rectangle.size.divide(2)));
    }
  }
}

export function computeWeightedTreeLayout(
  rectangles: ReadonlyMap<string, Rectangle>,
  edges: readonly LayoutEdge[],
  rootId?: string,
  entryDirections?: ReadonlyMap<string, Vector>,
  groupMemberCounts?: ReadonlyMap<string, number>,
): Map<string, Vector> | undefined {
  const outgoing = new Map<string, LayoutEdge[]>();
  const hasParent = new Set<string>();
  for (const edge of edges) {
    const { source, target } = edge;
    if (source === target || !rectangles.has(source) || !rectangles.has(target)) continue;
    const targets = outgoing.get(source) ?? [];
    targets.push(edge);
    outgoing.set(source, targets);
    hasParent.add(target);
  }
  const candidates = [...rectangles.keys()].filter((id) => outgoing.has(id));
  const roots =
    rootId === undefined
      ? [
          ...candidates.filter((id) => !hasParent.has(id)),
          ...candidates.filter((id) => entryDirections?.has(id)),
          ...candidates,
        ]
      : [rootId];

  const makeBranch = (id: string): Branch => {
    const rectangle = rectangles.get(id)!;
    return {
      id,
      rectangle,
      children: [],
      descendants: groupMemberCounts?.get(id) ?? 0,
      area: rectangle.width * rectangle.height,
      isGroup: groupMemberCounts?.has(id) ?? false,
    };
  };
  const branches: Branch[] = [];
  const visited = new Set<string>();
  const positions = new Map<string, Vector>();
  for (const root of roots) {
    if (visited.has(root) || !outgoing.has(root)) continue;
    const start = branches.length;
    const branch = makeBranch(root);
    const entryDirection = entryDirections?.get(root);
    if (entryDirection && !entryDirection.isZero()) {
      branch.incomingAngle = Math.atan2(entryDirection.y, entryDirection.x);
    }
    visited.add(root);
    branches.push(branch);
    positions.set(root, branch.rectangle.location);
    // 首次发现时确定父节点，回边和指向共享子节点的后续连线不再展开。
    for (let index = start; index < branches.length; index++) {
      const parent = branches[index];
      for (const { target: id, targetOffset } of outgoing.get(parent.id) ?? []) {
        if (visited.has(id)) continue;
        visited.add(id);
        const child = makeBranch(id);
        child.entryOffset = targetOffset;
        parent.children.push(child);
        branches.push(child);
      }
    }
  }
  if (positions.size === branches.length) return;

  for (let index = branches.length - 1; index >= 0; index--) {
    const branch = branches[index];
    for (const child of branch.children) {
      branch.descendants += child.descendants + 1;
      branch.area += child.area;
    }
  }

  for (const branch of branches) {
    if (branch.children.length === 0) continue;
    const parentHalfSize = branch.rectangle.size.divide(2);
    const center = positions.get(branch.id)!.add(parentHalfSize);
    const occupied = [{ center, halfSize: parentHalfSize }];
    const ringStep = getRingStep(branch);
    const childSectors = getChildSectors(branch);
    childSectors.sort((a, b) => compareBranchRings(a.child, b.child));
    for (const { child, heading, allowedTurn } of childSectors) {
      const halfSize = child.rectangle.size.divide(2);
      const gap = getNodeGap(parentHalfSize, halfSize);
      const clearance = parentHalfSize.add(halfSize).add(Vector.same(gap));
      // 避让时仍沿分到的角度范围展开，保持同级分支的顺序。
      const extraDistance = child.descendants * ringStep + (child.isGroup ? groupOuterMargin : 0);
      let bestPlacement: { angle: number; center: Vector; distance: number; targetDistance: number } | undefined;
      for (const fraction of [0, -1 / 3, 1 / 3, -2 / 3, 2 / 3, -1, 1]) {
        const offset = allowedTurn * fraction;
        const angle = heading + offset;
        const direction = Vector.fromAngle(angle);
        const parentDistance = Math.min(clearance.x / Math.abs(direction.x), clearance.y / Math.abs(direction.y));
        const targetDistance = parentDistance + extraDistance;
        const distance = findClearDistance(center, direction, halfSize, occupied, targetDistance);
        if (!bestPlacement || distance < bestPlacement.distance) {
          bestPlacement = { angle, center: center.add(direction.multiply(distance)), distance, targetDistance };
        }
        if (offset === 0 && distance === targetDistance) break;
      }
      const placement = bestPlacement!;
      child.angle = placement.angle;
      child.preferredDistance = placement.targetDistance;
      child.sector = { heading, allowedTurn };
      positions.set(child.id, placement.center.subtract(halfSize));
      occupied.push({ center: placement.center, halfSize });
    }
  }
  packBranchHulls(branches, positions);
  return positions;
}
