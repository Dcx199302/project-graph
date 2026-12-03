import type { Project } from "@/core/Project";
import { ConvexHull } from "@/core/algorithm/geometry/convexHull";
import { computeWeightedTreeLayout } from "@/core/service/controlService/autoLayoutEngine/weightedTreeLayout";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Vector } from "@graphif/data-structures";
import { Line, Rectangle } from "@graphif/shapes";
import { expect, it, vi } from "vitest";
import { LayoutManager } from "./LayoutManager";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (target: unknown) => target }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/association/LineEdge", () => ({ LineEdge: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));
vi.mock("@/core/stage/stageObject/entity/TextNode", () => ({ TextNode: class {} }));

function createNode(x: number, y: number, width: number, height: number) {
  const rect = new Rectangle(new Vector(x, y), new Vector(width, height));
  const node = Object.assign(Object.create(ConnectableEntity.prototype), {
    collisionBox: { getRectangle: () => rect },
    moveTo: vi.fn((location: Vector) => {
      rect.location = location;
    }),
  }) as ConnectableEntity;
  return { node, rect };
}

it.each([
  [
    "two roots",
    [
      [0, 1],
      [2, 1],
    ],
  ],
  [
    "no root",
    [
      [0, 1],
      [1, 0],
    ],
  ],
  [
    "a cycle feeding into a rooted branch",
    [
      [0, 1],
      [2, 1],
      [2, 3],
      [3, 2],
    ],
  ],
  ["an isolated node", [[0, 2]]],
] as const)("does not infer a managed diagram from a single selection with %s", (_, connections) => {
  const nodes = Array.from({ length: 4 }, (_, i) => createNode(i * 120, 0, 80, 40).node);
  const applyFishbone = vi.fn();
  const applyManagedDiagram = vi.fn();
  const layout = new LayoutManager({
    stageManager: {
      getSelectedEntities: () => [nodes[1]],
      getTopLevelEntities: () => nodes,
      getEdges: () => connections.map(([source, target]) => ({ source: nodes[source], target: nodes[target] })),
    },
    autoLayout: { applyFishbone, applyManagedDiagram },
  } as unknown as Project);

  expect(layout.layoutSelectedFishbone()).toBe(false);
  expect(layout.layoutSelectedBilateralMindMap()).toBe(false);
  expect(applyFishbone).not.toHaveBeenCalled();
  expect(applyManagedDiagram).not.toHaveBeenCalled();
});

it("keeps the hub centered and spaces nodes around the rectangle", () => {
  const hub = createNode(60, 40, 200, 120);
  const outer = [
    createNode(80, 120, 180, 80),
    createNode(-20, -90, 90, 100),
    createNode(220, 460, 130, 70),
    createNode(20, 350, 70, 60),
    createNode(460, 0, 150, 110),
  ];
  const items = [hub, ...outer];
  const recordStep = vi.fn();
  const project = {
    stageManager: {
      getSelectedEntities: () => items.map(({ node }) => node),
      getEdges: () => outer.map(({ node }) => ({ source: hub.node, target: node })),
    },
    historyManager: { recordStep },
    sectionMoveDepth: 0,
  } as unknown as Project;
  const layout = new LayoutManager(project);
  const origin = hub.rect.center;
  layout.arrangeSelectedRectangle();
  expect(hub.rect.center).toEqual(origin);

  const offsets = outer.map(({ rect }) => rect.center.subtract(origin));
  const halfWidth = Math.max(...offsets.map(({ x }) => Math.abs(x)));
  const halfHeight = Math.max(...offsets.map(({ y }) => Math.abs(y)));
  expect(halfWidth).toBeGreaterThan(halfHeight);
  expect(halfHeight).toBeCloseTo(246);
  for (const { x, y } of offsets) {
    expect(Math.min(Math.abs(Math.abs(x) - halfWidth), Math.abs(Math.abs(y) - halfHeight))).toBeCloseTo(0);
  }
  for (const [index, { rect }] of items.entries()) {
    for (const { rect: other } of items.slice(index + 1)) {
      const gap = Math.max(
        other.left - rect.right,
        rect.left - other.right,
        other.top - rect.bottom,
        rect.top - other.bottom,
      );
      expect(gap).toBeGreaterThanOrEqual(126);
    }
  }
  layout.arrangeSelectedRectangle();
  expect(recordStep).toHaveBeenCalledOnce();
});

it("leaves the middle of a rectangular layout empty when no node connects to all the others", () => {
  const items = Array.from({ length: 6 }, (_, index) => createNode(index * 31, index * 5, 60, 50));
  const center = Rectangle.getBoundingRectangle(items.map(({ rect }) => rect)).center;
  const recordStep = vi.fn();
  const layout = new LayoutManager({
    stageManager: { getSelectedEntities: () => items.map(({ node }) => node), getEdges: () => [] },
    historyManager: { recordStep },
    sectionMoveDepth: 0,
  } as unknown as Project);
  layout.arrangeSelectedRectangle();
  const bounds = Rectangle.getBoundingRectangle(items.map(({ rect }) => rect));
  expect(bounds.center.distance(center)).toBeCloseTo(0);
  for (const { rect } of items) expect(rect.center.distance(center)).toBeGreaterThan(rect.size.magnitude() / 2);
  layout.arrangeSelectedRectangle();
  expect(recordStep).toHaveBeenCalledOnce();
});

it("spreads weighted branches around the root and counts shared descendants only once despite a cycle", () => {
  const root = createNode(80, -100, 240, 80);
  const branch = createNode(10, -40, 120, 60);
  const smallBranch = createNode(40, 20, 270, 220);
  const sideLeaf = createNode(20, 80, 180, 120);
  const bottomLeaf = createNode(40, 60, 120, 60);
  const shared = createNode(20, 20, 210, 100);
  const otherChild = createNode(15, 30, 160, 100);
  const upstream = createNode(-420, 200, 100, 50);
  const items = { root, branch, smallBranch, sideLeaf, bottomLeaf, shared, otherChild, upstream };
  for (const [uuid, { node }] of Object.entries(items)) node.uuid = uuid;
  const edges = [
    { source: upstream.node, target: root.node },
    { source: root.node, target: branch.node },
    { source: root.node, target: smallBranch.node },
    { source: root.node, target: sideLeaf.node },
    { source: root.node, target: bottomLeaf.node },
    { source: branch.node, target: shared.node },
    { source: branch.node, target: otherChild.node },
    { source: smallBranch.node, target: shared.node },
    { source: shared.node, target: root.node },
  ];
  const stageManager = {
    getSelectedEntities: () => [root.node],
    getConnectableEntity: () => Object.values(items).map(({ node }) => node),
    getEdges: () => edges,
  };
  const recordStep = vi.fn();
  const layout = new LayoutManager({
    stageManager,
    historyManager: { recordStep, batch: (action: () => void) => action() },
    sectionMoveDepth: 0,
  } as unknown as Project);

  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  expect(root.rect.location).toEqual(new Vector(80, -100));
  expect(upstream.node.moveTo).not.toHaveBeenCalled();
  expect(shared.node.moveTo).toHaveBeenCalledOnce();
  const offsets = [branch, smallBranch, sideLeaf, bottomLeaf].map(({ rect }) => rect.center.subtract(root.rect.center));
  expect(offsets.some(({ x }) => x < -20)).toBe(true);
  expect(offsets.some(({ x }) => x > 20)).toBe(true);
  expect(offsets.some(({ y }) => y < -20)).toBe(true);
  expect(offsets.some(({ y }) => y > 20)).toBe(true);
  expect(offsets[0].magnitude()).toBeGreaterThan(offsets[1].magnitude());
  const childOffsets = [shared, otherChild].map(({ rect }) => rect.center.subtract(branch.rect.center));
  expect(childOffsets.every((offset) => offset.angle(offsets[0]) < (3 * Math.PI) / 4)).toBe(true);
  expect(Math.abs(childOffsets[0].cross(childOffsets[1]))).toBeGreaterThan(100);
  const placed = [root, branch, smallBranch, sideLeaf, bottomLeaf, shared, otherChild];
  for (const [index, { rect }] of placed.entries()) {
    expect(placed.slice(index + 1).some((other) => rect.isCollideWithRectangle(other.rect))).toBe(false);
  }
  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  expect(recordStep).toHaveBeenCalledOnce();
});

it("gives a dense radial layout room while leaving a gap for each incoming edge", () => {
  const root = createNode(0, 0, 140, 44);
  const items = [root];
  const links: { source: ConnectableEntity; target: ConnectableEntity }[] = [];
  function addChildren(parentsAtDepth: (typeof items)[number][], count: number, width: number) {
    return parentsAtDepth.flatMap((parent) =>
      Array.from({ length: count }, (_, index) => {
        const child = createNode(0, 0, width + index * 16, 44);
        items.push(child);
        links.push({ source: parent.node, target: child.node });
        return child;
      }),
    );
  }
  const firstLevel = addChildren([root], 4, 120);
  const secondLevel = addChildren(firstLevel, 4, 120);
  addChildren(secondLevel, 7, 80);
  const rectangles = new Map(
    items.map(({ node, rect }, index) => {
      node.uuid = String(index);
      return [node, rect];
    }),
  );
  const layout = new LayoutManager({
    stageManager: {
      getSelectedEntities: () => [root.node],
      getConnectableEntity: () => items.map(({ node }) => node),
      getEdges: () => links,
    },
    historyManager: { recordStep: vi.fn(), batch: (action: () => void) => action() },
    sectionMoveDepth: 0,
  } as unknown as Project);

  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  const parents = new Map(links.map(({ source, target }) => [target, source]));
  const distances = links.map(({ source, target }) =>
    rectangles.get(source)!.center.distance(rectangles.get(target)!.center),
  );
  expect(Math.max(...distances)).toBeLessThan(1300);
  const terminalDistances = distances.slice(firstLevel.length + secondLevel.length).sort((a, b) => a - b);
  const medianTerminalDistance = terminalDistances[Math.floor(terminalDistances.length / 2)];
  expect(medianTerminalDistance).toBeLessThan(300);
  const bridgeDistances = distances.slice(0, firstLevel.length + secondLevel.length).sort((a, b) => a - b);
  expect(bridgeDistances[Math.floor(bridgeDistances.length / 2)]).toBeGreaterThan(medianTerminalDistance * 1.5);
  let hasSideSpoke = false;
  for (const { source, target } of links) {
    const parent = parents.get(source);
    if (!parent) continue;
    const center = rectangles.get(source)!.center;
    const incoming = center.subtract(rectangles.get(parent)!.center);
    const outgoing = rectangles.get(target)!.center.subtract(center);
    expect(incoming.angle(outgoing)).toBeLessThan((3 * Math.PI) / 4);
    hasSideSpoke ||= incoming.dot(outgoing) < 0;
  }
  expect(hasSideSpoke).toBe(true);
  for (const [index, { rect }] of items.entries()) {
    const clearance = rect.expandFromCenter(51);
    expect(items.slice(index + 1).some((other) => clearance.isCollideWithRectangle(other.rect))).toBe(false);
  }
});

it.each([false, true])("uses both shoulders of the incoming edge for short branches (group entry=%s)", (groupEntry) => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 44));
  const group = new Rectangle(Vector.getZero(), new Vector(460, 280));
  const children = ["large1", "large2", "leaf", "short"];
  const rectangles = new Map([
    ["hub", node],
    ["large1", group],
    ["large2", group],
    ["leaf", node],
    ["short", node],
    ["tip", node],
    ...(!groupEntry ? [["parent", node] as const] : []),
  ]);
  const positions = computeWeightedTreeLayout(
    rectangles,
    [
      ...(!groupEntry ? [{ source: "parent", target: "hub" }] : []),
      ...children.map((target) => ({ source: "hub", target })),
      { source: "short", target: "tip" },
    ],
    groupEntry ? "hub" : "parent",
    groupEntry ? new Map([["hub", new Vector(1, 0)]]) : undefined,
    new Map([
      ["large1", 0],
      ["large2", 0],
    ]),
  )!;
  const placed = new Map(
    [...rectangles].map(([id, rectangle]) => [id, new Rectangle(positions.get(id)!, rectangle.size)]),
  );
  const center = placed.get("hub")!.center;
  const incoming = groupEntry ? new Vector(1, 0) : center.subtract(placed.get("parent")!.center);
  const offset = (id: string) => placed.get(id)!.center.subtract(center);
  const shortBranches = [offset("leaf"), offset("short")];
  for (const branch of shortBranches) {
    expect(incoming.angle(branch)).toBeGreaterThan(Math.PI / 2);
    expect(incoming.angle(branch)).toBeLessThan((3 * Math.PI) / 4);
  }
  expect(incoming.cross(shortBranches[0]) * incoming.cross(shortBranches[1])).toBeLessThan(0);
  expect(incoming.dot(offset("large1"))).toBeGreaterThan(0);
  expect(incoming.dot(offset("large2"))).toBeGreaterThan(0);
  const bounds = [...placed.values()];
  for (const [index, first] of bounds.entries()) {
    expect(bounds.slice(index + 1).some((second) => first.isCollideWithRectangle(second))).toBe(false);
  }
});

it("allocates a wider sector to a large branch inside a non-root fan", () => {
  const parent = new Rectangle(Vector.getZero(), new Vector(600, 600));
  const node = new Rectangle(Vector.getZero(), new Vector(48, 48));
  const children = ["large", "side1", "side2", "small1", "small2"];
  const leaves = Array.from({ length: 8 }, (_, index) => `leaf${index}`);
  const rectangles = new Map([
    ["root", node],
    ["parent", parent],
    ...[...children, ...leaves].map((id) => [id, node] as const),
  ]);
  const positions = computeWeightedTreeLayout(rectangles, [
    { source: "root", target: "parent" },
    ...children.map((target) => ({ source: "parent", target })),
    ...leaves.map((target) => ({ source: "large", target })),
  ])!;
  const center = positions.get("parent")!.add(parent.size.divide(2));
  const offset = (id: string) => positions.get(id)!.add(node.size.divide(2)).subtract(center);
  const large = offset("large");
  const small1 = offset("small1");
  const small2 = offset("small2");

  expect(large.angle(small1)).toBeGreaterThan(1.4 * small1.angle(small2));
  expect(large.magnitude()).toBeGreaterThan(small1.magnitude());
});

it("keeps unobstructed branches with the same number of descendants on the same ring", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const rectangles = new Map([
    ["root", node],
    ["small", node],
    ["large", node],
    ["small-leaf", node],
    ["large-leaf", new Rectangle(Vector.getZero(), new Vector(600, 380))],
  ]);
  const positions = computeWeightedTreeLayout(rectangles, [
    { source: "root", target: "large" },
    { source: "root", target: "small" },
    { source: "large", target: "large-leaf" },
    { source: "small", target: "small-leaf" },
  ])!;
  const origin = positions.get("root")!;
  const outward = positions.get("large")!.subtract(origin);
  expect(outward.magnitude()).toBeCloseTo(positions.get("small")!.distance(origin));
});

it("increases the preferred radius with the descendant count and compresses large radii", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const distances = [0, 1, 2, 3, 16].map((count) => {
    const ids = ["root", "branch", ...Array.from({ length: count }, (_, index) => `descendant-${index}`)];
    const positions = computeWeightedTreeLayout(
      new Map(ids.map((id) => [id, node])),
      ids.slice(1).map((target, index) => ({ source: ids[index], target })),
      "root",
    )!;
    return positions.get("branch")!.distance(positions.get("root")!);
  });
  const step = distances[1] - distances[0];
  expect(step).toBeGreaterThan(0);
  expect(distances[2] - distances[1]).toBeCloseTo(step);
  expect(distances[3] - distances[2]).toBeCloseTo(step);
  expect(distances[4]).toBeGreaterThan(distances[3]);
  expect(distances[4] - distances[0]).toBeLessThan(16 * step);
});

it("keeps local leaves close while giving a larger child cluster a longer connection", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const smallLeaves = ["small-1", "small-2"];
  const largeLeaves = Array.from({ length: 8 }, (_, index) => `large-${index}`);
  const rectangles = new Map(
    ["root", "near", "small", "large", ...smallLeaves, ...largeLeaves].map((id) => [id, node]),
  );
  const positions = computeWeightedTreeLayout(rectangles, [
    { source: "root", target: "large" },
    { source: "root", target: "small" },
    { source: "root", target: "near" },
    ...smallLeaves.map((target) => ({ source: "small", target })),
    ...largeLeaves.map((target) => ({ source: "large", target })),
  ])!;
  const distance = (source: string, target: string) => positions.get(source)!.distance(positions.get(target)!);

  expect(distance("root", "near")).toBeLessThan(175);
  expect(distance("root", "small")).toBeGreaterThan(distance("root", "near") + 40);
  expect(distance("root", "large")).toBeGreaterThan(distance("root", "small") + 20);
  expect(Math.max(...largeLeaves.map((id) => distance("large", id)))).toBeLessThan(300);
});

it("shares directions evenly between a large group and small siblings on different rings", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const group = new Rectangle(Vector.getZero(), new Vector(1400, 500));
  const children = ["group", "left", "right"];
  const rectangles = new Map([
    ["root", node],
    ["group", group],
    ["left", node],
    ["right", node],
  ]);
  const positions = computeWeightedTreeLayout(
    rectangles,
    children.map((target) => ({ source: "root", target })),
    "root",
    undefined,
    new Map([["group", 1000]]),
  )!;
  const offsets = children.map((id) =>
    positions.get(id)!.add(rectangles.get(id)!.size.divide(2)).subtract(node.center),
  );
  for (const [index, offset] of offsets.entries()) {
    for (const other of offsets.slice(index + 1)) {
      expect(offset.normalize().dot(other.normalize())).toBeLessThan(Math.cos((100 * Math.PI) / 180));
    }
  }
  expect(offsets[0].magnitude()).toBeGreaterThan(Math.max(offsets[1].magnitude(), offsets[2].magnitude()));
});

it("gives tall groups more breathing room than single-line nodes", () => {
  const root = new Rectangle(Vector.getZero(), new Vector(120, 60));
  const wideLabel = new Rectangle(Vector.getZero(), new Vector(1000, 52));
  const tallGroup = new Rectangle(Vector.getZero(), new Vector(800, 720));
  const rectangles = new Map([
    ["root", root],
    ["label", wideLabel],
    ["group", tallGroup],
  ]);
  const positions = computeWeightedTreeLayout(
    rectangles,
    [
      { source: "root", target: "label" },
      { source: "root", target: "group" },
    ],
    "root",
    undefined,
    new Map([["group", 0]]),
  )!;
  const placedLabel = new Rectangle(positions.get("label")!, wideLabel.size);
  const placedGroup = new Rectangle(positions.get("group")!, tallGroup.size);

  expect(placedLabel.isCollideWithRectangle(root.expandFromCenter(51))).toBe(false);
  expect(placedLabel.isCollideWithRectangle(root.expandFromCenter(53))).toBe(true);
  expect(placedGroup.isCollideWithRectangle(root.expandFromCenter(159))).toBe(false);
});

it("gives a group extra distance from its parent while keeping a nearby sibling in place", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const rectangles = new Map([
    ["root", node],
    ["group", new Rectangle(Vector.getZero(), new Vector(420, 200))],
    ["leaf", node],
    ["sibling", node],
  ]);
  const edges = [
    { source: "root", target: "group" },
    { source: "group", target: "leaf" },
    { source: "root", target: "sibling" },
  ];
  const regular = computeWeightedTreeLayout(rectangles, edges, "root")!;
  const grouped = computeWeightedTreeLayout(rectangles, edges, "root", undefined, new Map([["group", 0]]))!;
  const halfSize = rectangles.get("group")!.size.divide(2);
  const groupDistance = (positions: ReadonlyMap<string, Vector>) =>
    positions.get("group")!.add(halfSize).distance(node.center);
  expect(groupDistance(grouped) - groupDistance(regular)).toBeCloseTo(24);
  expect(grouped.get("sibling")).toEqual(regular.get("sibling"));
});

it("separates the footprints of neighboring fans without stretching their spokes", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(80, 50));
  const label = new Rectangle(Vector.getZero(), new Vector(260, 75));
  const hubs = ["north", "east", "south", "west"];
  const leaves = hubs.map((hub) => Array.from({ length: 5 }, (_, index) => `${hub}-${index}`));
  const rectangles = new Map([
    ...["root", ...hubs].map((id) => [id, node] as const),
    ...leaves.flat().map((id) => [id, label] as const),
  ]);
  const positions = computeWeightedTreeLayout(rectangles, [
    ...hubs.map((target) => ({ source: "root", target })),
    ...hubs.flatMap((source, index) => leaves[index].map((target) => ({ source, target }))),
  ])!;
  const footprints = hubs.map((hub, index) =>
    ConvexHull.computeConvexHull(
      [hub, ...leaves[index]].flatMap((id) =>
        new Rectangle(positions.get(id)!, rectangles.get(id)!.size).getBoundingLines().map((line) => line.start),
      ),
    ),
  );
  for (const [index, first] of footprints.entries()) {
    for (const second of footprints.slice(index + 1)) {
      const axes = [first, second].flatMap((hull) =>
        hull.map((point, i) => hull[(i + 1) % hull.length].subtract(point).getPerpendicular()),
      );
      expect(
        axes.some((axis) => {
          const a = first.map((point) => point.dot(axis));
          const b = second.map((point) => point.dot(axis));
          return Math.max(Math.min(...a) - Math.max(...b), Math.min(...b) - Math.max(...a)) > 87;
        }),
      ).toBe(true);
    }
  }
  const center = (id: string) => positions.get(id)!.add(rectangles.get(id)!.size.divide(2));
  expect(Math.max(...leaves[0].map((id) => center(id).distance(center("north"))))).toBeLessThan(450);
});

it("uses a nearby angle when a fixed cluster blocks the preferred direction", () => {
  const node = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const rectangles = new Map([
    ["root", node],
    ["group", new Rectangle(Vector.getZero(), new Vector(340, 150))],
    ["other", new Rectangle(new Vector(260, -390), new Vector(260, 280))],
    ["leaf", node],
  ]);
  const positions = computeWeightedTreeLayout(
    rectangles,
    [
      { source: "root", target: "group" },
      { source: "other", target: "leaf" },
    ],
    undefined,
    undefined,
    new Map([["group", 0]]),
  )!;
  const group = new Rectangle(positions.get("group")!, rectangles.get("group")!.size);
  const other = rectangles.get("other")!;
  expect(group.center.distance(node.center)).toBeLessThan(750);
  expect(group.isCollideWithRectangle(other.expandFromCenter(111))).toBe(false);
  expect(positions.get("other")).toEqual(other.location);
});

it("turns a large group toward open space before its preferred position overlaps a neighbor", () => {
  const root = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const group = new Rectangle(Vector.getZero(), new Vector(420, 360));
  const groups = new Map([
    ["group", 24],
    ["neighbor", 0],
  ]);
  const rectangles = new Map([
    ["root", root],
    ["group", group],
  ]);
  const edges = [{ source: "root", target: "group" }];
  const preferred = computeWeightedTreeLayout(rectangles, edges, "root", undefined, groups)!;
  const original = new Rectangle(preferred.get("group")!, group.size);
  const neighbor = new Rectangle(new Vector(original.right + 130, original.top), new Vector(280, 300));
  const positions = computeWeightedTreeLayout(
    new Map([...rectangles, ["neighbor", neighbor], ["leaf", root]]),
    [...edges, { source: "neighbor", target: "leaf" }],
    undefined,
    undefined,
    groups,
  )!;
  const placed = new Rectangle(positions.get("group")!, group.size);
  expect(placed.isCollideWithRectangle(neighbor.expandFromCenter(150))).toBe(false);
  expect(placed.center.distance(root.center)).toBeLessThan(original.center.distance(root.center) + 30);
  expect(positions.get("neighbor")).toEqual(neighbor.location);
});

it("turns a long branch away from another node along its connection", () => {
  const root = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const group = new Rectangle(Vector.getZero(), new Vector(420, 360));
  const entryOffset = new Vector(-40, 50);
  const rectangles = new Map([
    ["root", root],
    ["group", group],
  ]);
  const edges = [{ source: "root", target: "group", targetOffset: entryOffset }];
  const groups = new Map([["group", 24]]);
  const baseline = computeWeightedTreeLayout(rectangles, edges, "root", undefined, groups)!;
  const original = new Rectangle(baseline.get("group")!, group.size);
  const obstacleCenter = root.center.add(
    original.center.add(entryOffset).subtract(root.center).normalize().multiply(200),
  );
  const obstacle = new Rectangle(obstacleCenter.subtract(Vector.same(24)), Vector.same(48));
  const entryDirections = new Map([["obstacle", new Vector(-1, -1)]]);
  expect(original.isCollideWithRectangle(obstacle.expandFromCenter(111))).toBe(false);

  const positions = computeWeightedTreeLayout(
    new Map([...rectangles, ["obstacle", obstacle], ["leaf", obstacle]]),
    [...edges, { source: "obstacle", target: "leaf" }],
    undefined,
    entryDirections,
    groups,
  )!;
  const placed = new Rectangle(positions.get("group")!, group.size);
  const connection = new Line(root.center, placed.center.add(entryOffset));
  expect(obstacle.expandFromCenter(16).isCollideWithLine(connection)).toBe(false);
  expect(placed.center.distance(root.center)).toBeLessThan(original.center.distance(root.center) + 35);
  expect(positions.get("obstacle")).toEqual(obstacle.location);
});

it("does not push a clear branch farther out when a sibling detours around an obstacle", () => {
  const root = new Rectangle(Vector.getZero(), new Vector(100, 60));
  const rectangles = new Map([
    ["root", root],
    ["blocked", new Rectangle(Vector.getZero(), new Vector(340, 150))],
    ["clear", new Rectangle(Vector.getZero(), new Vector(520, 280))],
    ["obstacle", new Rectangle(new Vector(-650, -410), new Vector(380, 380))],
    ["leaf", root],
  ]);
  const edges = [
    { source: "root", target: "blocked" },
    { source: "root", target: "clear" },
  ];
  const groups = new Map(["blocked", "clear", "obstacle"].map((id) => [id, 0]));
  const baseline = computeWeightedTreeLayout(rectangles, edges, undefined, undefined, groups)!;
  const positions = computeWeightedTreeLayout(
    rectangles,
    [...edges, { source: "obstacle", target: "leaf" }],
    undefined,
    undefined,
    groups,
  )!;
  expect(positions.get("blocked")!.distance(baseline.get("blocked")!)).toBeGreaterThan(100);
  expect(positions.get("clear")).toEqual(baseline.get("clear"));
  const blocked = new Rectangle(positions.get("blocked")!, rectangles.get("blocked")!.size);
  expect(blocked.isCollideWithRectangle(rectangles.get("obstacle")!.expandFromCenter(111))).toBe(false);
});

it.each([false, true])(
  "spreads consecutive large clusters apart and keeps small clusters near the hub (entry=%s)",
  (hasEntry) => {
    const hub = new Rectangle(Vector.getZero(), new Vector(100, 60));
    const small = new Rectangle(Vector.getZero(), new Vector(120, 72));
    const first = new Rectangle(Vector.getZero(), new Vector(800, 400));
    const second = new Rectangle(Vector.getZero(), new Vector(720, 400));
    const groups = ["large1", "large2", "small1", "small2"];
    const rectangles = new Map([
      ["root", hub],
      ["large1", first],
      ["large2", second],
      ["small1", small],
      ["small2", small],
    ]);
    const positions = computeWeightedTreeLayout(
      rectangles,
      groups.map((target) => ({ source: "root", target })),
      "root",
      hasEntry ? new Map([["root", new Vector(1, 0)]]) : undefined,
      new Map(groups.map((id) => [id, 0])),
    )!;
    const placed = groups.map((id) => new Rectangle(positions.get(id)!, rectangles.get(id)!.size));
    const [large1, large2, small1, small2] = placed.map((rect) => rect.center.subtract(hub.center));
    expect(large1.normalize().dot(large2.normalize())).toBeLessThan(Math.cos(1.85));
    expect(Math.max(small1.magnitude(), small2.magnitude())).toBeLessThan(
      Math.min(large1.magnitude(), large2.magnitude()),
    );
    if (hasEntry) {
      expect([large1, large2, small1, small2].every((direction) => direction.x > 0)).toBe(true);
    } else {
      expect(large1.cross(small1) * large1.cross(small2)).toBeLessThan(0);
    }
    for (const [index, first] of placed.entries()) {
      const clearance = first.expandFromCenter(87);
      expect(placed.slice(index + 1).some((second) => clearance.isCollideWithRectangle(second))).toBe(false);
    }
  },
);

it("uses selection order for a cycle and preserves the natural root of another selected tree", () => {
  const cycleStart = createNode(600, 250, 100, 60);
  const cycleEnd = createNode(500, 250, 120, 60);
  const root = createNode(50, 40, 100, 60);
  const child = createNode(20, 40, 100, 60);
  const items = { cycleEnd, child, cycleStart, root };
  for (const [uuid, { node }] of Object.entries(items)) node.uuid = uuid;
  for (const [index, { node }] of [cycleStart, cycleEnd, child, root].entries()) {
    Object.defineProperty(node, "selectionOrder", { value: index });
  }
  const layout = new LayoutManager({
    stageManager: {
      getSelectedEntities: () => Object.values(items).map(({ node }) => node),
      getEdges: () => [
        { source: root.node, target: child.node },
        { source: cycleStart.node, target: cycleEnd.node },
        { source: cycleEnd.node, target: cycleStart.node },
      ],
    },
    historyManager: { recordStep: vi.fn(), batch: (action: () => void) => action() },
    sectionMoveDepth: 0,
  } as unknown as Project);

  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  expect(root.node.moveTo).not.toHaveBeenCalled();
  expect(cycleStart.node.moveTo).not.toHaveBeenCalled();
  expect(child.rect.center.distance(root.rect.center)).toBeGreaterThan(100);
  expect(cycleEnd.rect.center.distance(cycleStart.rect.center)).toBeGreaterThan(100);
});
