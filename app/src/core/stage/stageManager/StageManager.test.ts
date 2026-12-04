import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import { Line, Rectangle } from "@graphif/shapes";
import { EventEmitter } from "events";
import i18next from "i18next";
import { isContextActionVisible } from "@/components/context-menu-content";

vi.mock("@/core/Project", () => ({
  Project: class Project {},
  ProjectState: { Saved: "saved", Unsaved: "unsaved" },
  service: (id: string) => (target: { id?: string }) => {
    target.id = id;
    return target;
  },
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 24, NODE_PADDING: 10 },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: vi.fn(), historySize: 100 } }));
vi.mock("@/core/service/Telemetry", () => ({ Telemetry: {} }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({
  SoundService: {
    play: { associationAdjustSoundFile: vi.fn(), treeGenerateDeepSoundFile: vi.fn(), connectLineStart: vi.fn() },
  },
}));
vi.mock("@/core/service/dataGenerateService/generateScreenshot", () => ({ GenerateScreenshot: {} }));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@/utils/font", () => ({
  getMultiLineTextSize: (text: string) => new Vector(Math.max(20, text.length * 10), text.split("\n").length * 20),
  getTextSize: () => new Vector(20, 20),
}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), warning: vi.fn() }) }));
vi.mock("@/core/service/dataManageService/copyEngine/systemClipboard", () => ({
  readStageClipboard: vi.fn(),
  writeStageClipboard: vi.fn(),
}));

import { StageManager } from "./StageManager";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import type { Project } from "@/core/Project";
import { LayoutManager } from "./concreteMethods/LayoutManager";
import { NodeAdder } from "./concreteMethods/StageNodeAdder";
import { DeleteManager } from "./concreteMethods/StageDeleteManager";
import { EntityMoveManager } from "./concreteMethods/StageEntityMoveManager";
import { SectionInOutManager } from "./concreteMethods/StageSectionInOutManager";
import { SectionPackManager } from "./concreteMethods/StageSectionPackManager";
import { StageObjectColorManager } from "./concreteMethods/StageObjectColorManager";
import { Direction } from "@/types/directions";
import { HistoryManager } from "./StageHistoryManager";
import { NodeConnector } from "./concreteMethods/StageNodeConnector";
import { SectionMethods } from "./basicMethods/SectionMethods";
import { GraphMethods } from "./basicMethods/GraphMethods";
import { ConnectNodeSmartTools } from "@/core/service/dataManageService/connectNodeSmartTools";
import { ArcEdge } from "@/core/stage/stageObject/association/ArcEdge";
import { Settings } from "@/core/service/Settings";
import { SectionCollisionSolver } from "./concreteMethods/SectionCollisionSolver";
import { AutoLayoutFastTree } from "@/core/service/controlService/autoLayoutEngine/autoLayoutFastTreeMode";
import { AutoLayout } from "@/core/service/controlService/autoLayoutEngine/mainTick";
import { KeyboardOnlyTreeEngine } from "@/core/service/controlService/keyboardOnlyEngine/keyboardOnlyTreeEngine";
import { AutoAlign } from "./concreteMethods/StageAutoAlignManager";
import { EntityRenderer } from "@/core/render/canvas2d/entityRenderer/EntityRenderer";
import { EdgeRenderer } from "@/core/render/canvas2d/entityRenderer/edge/EdgeRenderer";
import { StraightEdgeRenderer } from "@/core/render/canvas2d/entityRenderer/edge/concrete/StraightEdgeRenderer";
import { SectionRenderer } from "@/core/render/canvas2d/entityRenderer/section/SectionRenderer";
import { TreeImporter } from "@/core/service/dataGenerateService/stageImportEngine/TreeImporter";
import { ControllerNodeConnectionClass } from "@/core/service/controlService/controller/concrete/ControllerNodeConnection";
import { ControllerContextMenuClass } from "@/core/service/controlService/controller/concrete/ControllerContextMenu";
import { AICanvasActivity } from "@/core/service/dataManageService/aiEngine/AICanvasActivity";
import { AIObjectReferenceRegistry } from "@/core/service/dataManageService/aiEngine/AIObjectReferenceRegistry";
import { createBuiltInToolAgentTools } from "@/core/service/dataManageService/aiEngine/BuiltInToolAgentAdapter";
import { analyzeGraphStructures } from "@/core/algorithm/graphStructureAnalysis";
import { RectangleTransformEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleTransformEffect";
import { CopyEngine, type PasteAdjustment } from "@/core/service/dataManageService/copyEngine/copyEngine";
import { createSelectedEntityDeepLink } from "@/core/service/dataFileService/DeepLinkHandler";
import { readStageClipboard, writeStageClipboard } from "@/core/service/dataManageService/copyEngine/systemClipboard";
import { VirtualClipboard } from "@/core/service/dataManageService/copyEngine/VirtualClipboard";
import { StageImport } from "@/core/service/dataGenerateService/stageImportEngine/stageImportEngine";
import { activeTabAtom, store } from "@/state";

function createStageManager(stage: object[]) {
  return new StageManager({ stage } as never);
}

function textNode(uuid: string, x = 0, y = 0): TextNode {
  return Object.assign(Object.create(TextNode.prototype), {
    uuid,
    collisionBox: new CollisionBox([new Rectangle(new Vector(x, y), new Vector(100, 80))]),
    unknown: false,
  }) as TextNode;
}

/** 反序列化过程中尚未加载的占位节点：uuid 已知、unknown 为 true */
function unknownEntity(uuid: string): TextNode {
  return Object.assign(Object.create(TextNode.prototype), {
    uuid,
    collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(100, 80))]),
    unknown: true,
  }) as TextNode;
}

function section(uuid: string, children: Entity[]): Section {
  const collisionBox = new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(300, 200))]);
  return Object.assign(Object.create(Section.prototype), {
    uuid,
    text: "",
    children,
    isCollapsed: false,
    locked: false,
    unknown: false,
    // Section.collisionBox 是 getter，读取这两个内部字段
    _collisionBoxNormal: collisionBox,
    _collisionBoxWhenCollapsed: collisionBox,
    adjustLocationAndSize: () => {},
    adjustChildrenStateByCollapse: () => {},
  }) as Section;
}

function lineEdge(associationList: ConnectableEntity[], uuid = crypto.randomUUID()): LineEdge {
  return new LineEdge({} as never, { associationList, uuid });
}

describe("StageManager.selectAll", () => {
  it("selects downstream nodes first, then the connected components without unrelated nodes", () => {
    const a = textNode("a");
    const b = textNode("b");
    const c = textNode("c");
    const d = textNode("d");
    const e = textNode("e");
    const f = textNode("f");
    const upstream = textNode("upstream");
    const sibling = textNode("sibling");
    const isolated = textNode("isolated");
    const manager = createStageManager([
      a,
      b,
      c,
      d,
      e,
      f,
      upstream,
      sibling,
      isolated,
      lineEdge([upstream, b]),
      lineEdge([b, a]),
      lineEdge([b, sibling]),
      lineEdge([a, c]),
      lineEdge([c, d]),
      lineEdge([c, a]),
      new MultiTargetUndirectedEdge({} as Project, { associationList: [f, e] }),
    ]);
    a.isSelected = e.isSelected = true;

    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([a, c, d, e, f]);
    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([a, b, c, d, e, f, upstream, sibling]);
    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([a, b, c, d, e, f, upstream, sibling]);
  });

  it("starts a new sequence when the selection changes or is cleared", () => {
    const a = textNode("a");
    const b = textNode("b");
    const c = textNode("c");
    const d = textNode("d");
    const manager = createStageManager([a, b, c, d, lineEdge([a, b]), lineEdge([c, d])]);
    a.isSelected = true;
    expect(manager.selectAll()).toBe("local");

    a.isSelected = b.isSelected = false;
    c.isSelected = true;
    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([c, d]);

    manager.clearSelectAll();
    expect(manager.getSelectedStageObjects()).toEqual([]);
    expect(manager.selectAll()).toBe("global");
    expect(manager.getStageObjects().every((object) => object.isSelected)).toBe(true);
    expect(manager.selectAll()).toBe("global");
  });

  it("keeps the starting node selected on the first press when there are no downstream nodes", () => {
    const isolated = textNode("isolated");
    const unrelated = textNode("unrelated");
    const loop = lineEdge([isolated, isolated]);
    const manager = createStageManager([isolated, unrelated, loop]);
    isolated.isSelected = true;

    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([isolated]);
    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([isolated]);
  });

  it("keeps an edge-only selection local and selects the entire canvas after clearing it", () => {
    const source = textNode("source");
    const target = textNode("target");
    const edge = lineEdge([source, target]);
    const manager = createStageManager([source, target, edge]);
    edge.isSelected = true;

    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual([edge]);
    manager.clearSelectAll();
    expect(manager.selectAll()).toBe("global");
    expect(manager.getSelectedStageObjects()).toEqual([source, target, edge]);
  });

  it("selects the outer section, nested contents, and internal connections", () => {
    const project = createProjectWithHistory();
    const directChild = textNode("direct");
    const nestedChild = textNode("nested");
    const outside = textNode("outside");
    const nested = section("nested-section", [nestedChild]);
    const outer = section("outer", [directChild, nested]);
    const internal = lineEdge([directChild, nestedChild]);
    const groupConnection = lineEdge([outer, directChild]);
    const internalUndirected = new MultiTargetUndirectedEdge(project, { associationList: [directChild, nestedChild] });
    const external = lineEdge([nestedChild, outside]);
    const spanning = new MultiTargetUndirectedEdge(project, { associationList: [directChild, nestedChild, outside] });
    project.stage.push(
      outer,
      directChild,
      nested,
      nestedChild,
      outside,
      internal,
      groupConnection,
      internalUndirected,
      external,
      spanning,
    );
    outer.isSelected = true;
    nested.isCollapsed = nestedChild.isHiddenBySectionCollapse = true;
    const manager = project.stageManager;
    const expected = [outer, directChild, nested, nestedChild, internal, groupConnection, internalUndirected];

    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual(expected);
    expect(manager.selectAll()).toBe("local");
    expect(manager.getSelectedStageObjects()).toEqual(expected);
  });

  it("keeps an empty section selected without expanding to the entire canvas", () => {
    const project = createProjectWithHistory();
    const empty = section("empty", []);
    project.stage.push(empty, textNode("outside"));
    empty.isSelected = true;

    expect(project.stageManager.selectAll()).toBe("local");
    expect(project.stageManager.getSelectedStageObjects()).toEqual([empty]);
  });

  it("deletes the group and its selected contents in one undo step", () => {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "Member" });
    const outside = new TextNode(project, { text: "Outside" });
    const group = new Section(project, { children: [member] });
    project.stage.push(member, outside, group);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    group.isSelected = true;

    project.stageManager.selectAll();
    project.stageManager.deleteSelectedStageObjects();

    expect(project.stage.map((object) => object.uuid)).toEqual([outside.uuid]);
    project.historyManager.undo();
    expect(project.stageManager.getSections()[0].children.map((child) => child.uuid)).toEqual([member.uuid]);
    expect(project.historyManager.canUndo).toBe(false);
    project.historyManager.redo();
    expect(project.stage.map((object) => object.uuid)).toEqual([outside.uuid]);
  });
});

it("summarizes the selected object types and excludes background images", () => {
  const text = textNode("text");
  const group = section("group", []);
  const edge = lineEdge([text, group]);
  const background = Object.assign(Object.create(ImageNode.prototype), { isBackground: true, isSelected: true });
  const manager = createStageManager([text, group, edge, background]);

  expect(manager.getSelectionSummary()).toBe("0:0:0:0:0");
  text.isSelected = true;
  edge.isSelected = true;
  expect(manager.getSelectionSummary()).toBe("1:1:1:0:1");
  text.isSelected = false;
  group.isSelected = true;
  expect(manager.getSelectionSummary()).toBe("1:1:0:1:1");
});

it.each(["horizontal", "vertical"] as const)("arranges nodes on the %s axis around the first selected node", (axis) => {
  const vertical = axis === "vertical";
  const anchor = textNode("anchor", 100, 100);
  const before = textNode("before", vertical ? 240 : -200, vertical ? -200 : 240);
  const after = textNode("after", 480, 360);
  const untouched = textNode("untouched", 40, 40);
  (before.collisionBox.shapes[0] as Rectangle).size = new Vector(60, 40);
  (after.collisionBox.shapes[0] as Rectangle).size = new Vector(130, 120);
  const project = {
    stage: [before, after, untouched, anchor],
    sectionMoveDepth: 0,
    historyManager: { recordStep: vi.fn() },
  } as unknown as Project;
  for (const node of [before, after, untouched, anchor]) Object.assign(node, { project });
  project.stageManager = new StageManager(project);
  const layout = new LayoutManager(project);
  anchor.isSelected = true;
  expect(layout.canArrangeSelectedLine()).toBe(false);
  before.isSelected = true;
  after.isSelected = true;
  anchor.isSelected = true;
  expect(layout.canArrangeSelectedLine()).toBe(true);

  layout.arrangeSelectedLine(axis);

  expect(anchor.rectangle.location).toEqual(new Vector(100, 100));
  expect(before.rectangle.location).toEqual(vertical ? new Vector(120, 40) : new Vector(20, 120));
  expect(after.rectangle.location).toEqual(vertical ? new Vector(85, 200) : new Vector(220, 80));
  expect(untouched.rectangle.location).toEqual(new Vector(40, 40));
  layout.arrangeSelectedLine(axis);
  expect(project.historyManager.recordStep).toHaveBeenCalledOnce();
});

it("toggles line arrangement from horizontal to vertical and restarts after reselecting nodes", () => {
  const project = createProjectWithHistory();
  project.historyManager = { recordStep: vi.fn() } as unknown as Project["historyManager"];
  const anchor = Object.assign(textNode("anchor", 100, 100), { project, isSelected: true });
  const node = Object.assign(textNode("other", 400, 300), { project, isSelected: true });
  project.stage.push(node, anchor);
  const layout = new LayoutManager(project);

  layout.toggleSelectedLineArrangement();
  expect(node.rectangle.location).toEqual(new Vector(272, 100));
  layout.toggleSelectedLineArrangement();
  expect(node.rectangle.location).toEqual(new Vector(100, 252));
  layout.toggleSelectedLineArrangement();
  expect(node.rectangle.location).toEqual(new Vector(272, 100));

  project.stageManager.clearSelectAll();
  anchor.isSelected = node.isSelected = true;
  layout.toggleSelectedLineArrangement();
  expect(node.rectangle.location).toEqual(new Vector(272, 100));
  expect(anchor.rectangle.location).toEqual(new Vector(100, 100));
  expect(project.historyManager.recordStep).toHaveBeenCalledTimes(3);
});

it.each(["edge", "undirected edge", "different parents"] as const)(
  "skips the whole line arrangement selection with %s",
  (blocker) => {
    const project = createProjectWithHistory();
    project.historyManager = { recordStep: vi.fn() } as unknown as Project["historyManager"];
    const first = Object.assign(textNode("first", 100, 100), { project, isSelected: true });
    const second = Object.assign(textNode("second", 400, 300), { project, isSelected: true });
    const outside = textNode("outside");
    project.stage.push(first, second, outside);
    if (blocker === "edge") project.stage.push(lineEdge([outside, first]));
    if (blocker === "undirected edge") {
      project.stage.push(new MultiTargetUndirectedEdge(project, { associationList: [outside, second] }));
    }
    if (blocker === "different parents") {
      first.parentSection = section("first-parent", [first]);
      second.parentSection = section("second-parent", [second]);
      project.stage.push(first.parentSection, second.parentSection);
    }

    new LayoutManager(project).toggleSelectedLineArrangement();

    expect(first.rectangle.location).toEqual(new Vector(100, 100));
    expect(second.rectangle.location).toEqual(new Vector(400, 300));
    expect(project.historyManager.recordStep).not.toHaveBeenCalled();
  },
);

it("arranges sibling groups together and carries their contents with them", () => {
  const project = createProjectWithHistory();
  project.historyManager = { recordStep: vi.fn() } as unknown as Project["historyManager"];
  const firstChild = Object.assign(textNode("first-child", 100, 100), { project });
  const secondChild = Object.assign(textNode("second-child", 400, 300), { project });
  const first = new Section(project, { text: "First", children: [firstChild] });
  const second = new Section(project, { text: "Second", children: [secondChild] });
  const parent = new Section(project, { text: "Parent", children: [first, second] });
  project.stage.push(parent, first, second, firstChild, secondChild);
  project.stageManager.updateReferences();
  first.isSelected = second.isSelected = true;
  const offset = secondChild.rectangle.location.subtract(second.rectangle.location);
  const layout = new LayoutManager(project);

  layout.toggleSelectedLineArrangement();
  expect(second.rectangle.center.y).toBe(first.rectangle.center.y);
  expect(second.rectangle.left - first.rectangle.right).toBe(72);
  layout.toggleSelectedLineArrangement();
  expect(second.rectangle.center.x).toBe(first.rectangle.center.x);
  expect(Math.max(second.rectangle.top - first.rectangle.bottom, first.rectangle.top - second.rectangle.bottom)).toBe(
    72,
  );
  expect(secondChild.rectangle.location.subtract(second.rectangle.location)).toEqual(offset);
  expect(project.historyManager.recordStep).toHaveBeenCalledTimes(2);
});

it.each([
  [Direction.Left, "right"],
  [Direction.Up, "bottomCenter"],
  [Direction.Right, undefined],
  [Direction.Down, "topCenter"],
] as const)(
  "places a newly named node clear of its source and keeps the gap while editing in direction %s",
  async (direction, resizeAnchor) => {
    const source = textNode("source", 200, 200);
    source.isSelected = true;
    const add = vi.fn();
    const project = {
      stageManager: {
        getSelectedEntities: () => [source],
        getEntities: () => [source],
        getTextNodes: () => [source],
        getTextNodeByUUID: () => add.mock.calls[0][0],
        getAssociations: () => [],
        add,
      },
      nodeConnector: { connectConnectableEntity: vi.fn() },
      sectionInOutManager: { goInSections: vi.fn() },
      stageUtils: { replaceAutoNameTemplate: () => "A deliberately wide label" },
      syncAssociationManager: { syncFrom: vi.fn() },
      historyManager: { recordStep: vi.fn() },
    } as unknown as Project;
    const uuid = await new NodeAdder(project).addTextNodeFromCurrentSelectedNode(direction);
    const node: TextNode = add.mock.calls[0][0];
    const gap = () => {
      switch (direction) {
        case Direction.Left:
          return source.rectangle.left - node.rectangle.right;
        case Direction.Right:
          return node.rectangle.left - source.rectangle.right;
        case Direction.Up:
          return source.rectangle.top - node.rectangle.bottom;
        case Direction.Down:
          return node.rectangle.top - source.rectangle.bottom;
      }
    };
    expect(node.uuid).toBe(uuid);
    expect(node.rectangle.width).toBeGreaterThan(source.rectangle.width);
    expect(gap()).toBe(64);
    expect(project.nodeConnector.connectConnectableEntity).not.toHaveBeenCalled();
    expect(project.historyManager.recordStep).toHaveBeenCalledOnce();

    node.rename("An even wider title than the original one\nwith a second line", resizeAnchor);
    expect(gap()).toBe(64);
    if (direction === Direction.Up || direction === Direction.Down) {
      expect(node.rectangle.center.x).toBeCloseTo(source.rectangle.center.x);
    }
  },
);

it.each([
  [Direction.Up, new Vector(0, -85), new Vector(0, -185), new Vector(0.5, 0.01), new Vector(0.5, 0.99)],
  [Direction.Down, new Vector(0, 125), new Vector(0, 225), new Vector(0.5, 0.99), new Vector(0.5, 0.01)],
  [Direction.Left, new Vector(-225, 0), new Vector(-350, 0), new Vector(0.01, 0.5), new Vector(0.99, 0.5)],
  [Direction.Right, new Vector(225, 0), new Vector(350, 0), new Vector(0.99, 0.5), new Vector(0.01, 0.5)],
] as const)(
  "finds space past two obstacles and connects on side %s",
  async (direction, first, second, sourceRate, targetRate) => {
    const project = createDirectionalGrowthProject();
    const source = new TextNode(project, { text: "source" });
    const incoming = new TextNode(project, { text: "parent" });
    const horizontal = direction === Direction.Left || direction === Direction.Right;
    incoming.moveTo(horizontal ? new Vector(0, 450) : new Vector(450, 0));
    const obstacles = [first, second].map((position) => {
      const node = new TextNode(project, { text: "occupied" });
      node.moveTo(position);
      return node;
    });
    project.stage.push(source, incoming, obstacles[1], obstacles[0], lineEdge([incoming, source]));
    project.stageManager.updateReferences();
    source.isSelected = true;
    const recordStep = vi.fn();
    project.historyManager = { recordStep } as unknown as HistoryManager;

    const uuid = await project.nodeAdder.addTextNodeFromCurrentSelectedNode(direction, true);
    const created = project.stageManager.getTextNodeByUUID(uuid)!;
    const [edge] = project.graphMethods.getEdgesBetween(source, created);
    expect(edge.sourceRectangleRate).toEqual(sourceRate);
    expect(edge.targetRectangleRate).toEqual(targetRate);
    expect(project.stageManager.getSelectedEntities()).toEqual([created]);

    const backward = direction === Direction.Left || direction === Direction.Up;
    const axis = horizontal ? "x" : "y";
    const last = obstacles[1].rectangle;
    const location = created.rectangle.location;
    expect(horizontal ? location.y : created.rectangle.center.x).toBeCloseTo(
      horizontal ? source.rectangle.location.y : source.rectangle.center.x,
    );
    expect(location[axis]).toBe(
      backward ? last.location[axis] - created.rectangle.size[axis] - 16 : last.location[axis] + last.size[axis] + 16,
    );
    expect(recordStep).toHaveBeenCalledOnce();
  },
);

it.each([
  [Direction.Right, 150],
  [Direction.Down, 74],
  [Direction.Up, 74],
] as const)("uses the tree template and spacing for a connected node on side %s", async (direction, gap) => {
  const project = createDirectionalGrowthProject();
  project.historyManager = { recordStep: vi.fn() } as unknown as HistoryManager;
  project.syncAssociationManager.syncFrom = vi.fn();
  const name = vi.spyOn(project.stageUtils, "replaceAutoNameTemplate").mockReturnValue("Child");
  const source = new TextNode(project, { text: "source" });
  const parent = new TextNode(project, { text: "parent" });
  parent.moveTo(new Vector(-400, -400));
  const edge = lineEdge([parent, source]);
  edge.graphLayout = "mindMap";
  project.stage.push(source, parent, edge);
  source.isSelected = true;

  const uuid = await project.nodeAdder.addTextNodeFromCurrentSelectedNode(direction);
  const created = project.stageManager.getTextNodeByUUID(uuid)!;
  expect(name).toHaveBeenCalledWith(Settings.autoNamerTreeNodeTemplate, source);
  expect(created.text).toBe("Child");
  expect(project.graphMethods.getEdgesBetween(source, created)[0].graphLayout).toBe("mindMap");
  if (direction === Direction.Right) {
    expect(created.rectangle.left - source.rectangle.right).toBe(gap);
  } else {
    created.rename("A much wider child label\non two lines", direction === Direction.Up ? "bottomCenter" : "topCenter");
    expect(created.rectangle.center.x).toBeCloseTo(source.rectangle.center.x);
    const distance =
      direction === Direction.Up
        ? source.rectangle.top - created.rectangle.bottom
        : created.rectangle.top - source.rectangle.bottom;
    expect(distance).toBeCloseTo(gap);
  }
});

function createDirectionalGrowthProject() {
  const project = createProjectWithHistory();
  Object.assign(project, {
    nodeAdder: new NodeAdder(project),
    keyboardOnlyTreeEngine: new KeyboardOnlyTreeEngine(project),
    autoLayout: new AutoLayout(project),
    camera: { clearMoveCommander: vi.fn() },
    edgeRenderer: { getConnectedEffects: () => [] },
  });
  return project;
}

it.each([Direction.Left, Direction.Down])(
  "places a connected branch beside existing branches on side %s",
  async (direction) => {
    const project = createDirectionalGrowthProject();
    project.historyManager = { recordStep: vi.fn() } as unknown as HistoryManager;
    const left = direction === Direction.Left;
    const source = new TextNode(project, { text: "selected" });
    const branch = new TextNode(project, { text: "existing" });
    const other = new TextNode(project, { text: "other" });
    branch.moveTo(left ? new Vector(-300, 0) : new Vector(0, 250));
    other.moveTo(left ? new Vector(300, 360) : new Vector(420, -300));
    const incoming = lineEdge([branch, source]);
    incoming.sourceRectangleRate = left ? new Vector(0.99, 0.5) : new Vector(0.5, 0.01);
    incoming.targetRectangleRate = left ? new Vector(0.01, 0.5) : new Vector(0.5, 0.99);
    project.stage.push(source, branch, other, incoming, lineEdge([source, other]));
    source.isSelected = true;

    const uuid = await project.nodeAdder.addTextNodeFromCurrentSelectedNode(direction, true);
    const created = project.stageManager.getTextNodeByUUID(uuid)!;
    const [edge] = project.graphMethods.getEdgesBetween(source, created);
    if (left) {
      expect(created.rectangle.right).toBeLessThan(source.rectangle.left);
      expect(created.rectangle.top).toBe(branch.rectangle.bottom + 32);
      expect(edge.isRightToLeft()).toBe(true);
    } else {
      expect(created.rectangle.top).toBeGreaterThan(source.rectangle.bottom);
      expect(created.rectangle.left).toBe(branch.rectangle.right + 32);
      expect(edge.isTopToBottom()).toBe(true);
    }
    expect(created.rectangle.isCollideWith(branch.rectangle)).toBe(false);
    expect(project.historyManager.recordStep).toHaveBeenCalledOnce();
  },
);

it("fills the square grid by rows by default and transposes it for vertical layout", () => {
  const project = { sectionMoveDepth: 0, historyManager: { recordStep: vi.fn() } } as unknown as Project;
  const layout = new LayoutManager(project);
  const step = 150;
  const at = (x: number, y: number) => ({ x: expect.closeTo(x * step, 8), y: expect.closeTo(y * step, 8) });
  const layoutPositions = (axis?: "horizontal" | "vertical") => {
    const nodes = ["a", "b", "c", "d", "e"].map((id) => textNode(id));
    const moveTo = nodes.map((node) => vi.spyOn(node, "moveTo").mockImplementation(() => {}));
    layout.layoutToSquare(nodes, axis);
    return moveTo.map((move) => move.mock.lastCall?.[0]);
  };

  expect(layoutPositions()).toEqual([at(-1, -0.5), at(0, -0.5), at(1, -0.5), at(-1, 0.5), at(0, 0.5)]);
  expect(layoutPositions("vertical")).toEqual([at(-0.5, -1), at(-0.5, 0), at(-0.5, 1), at(0.5, -1), at(0.5, 0)]);
});

it("adjusts selected-node spacing around the selection center and stops at the minimum gap", () => {
  const left = textNode("left");
  const right = textNode("right", 125);
  const untouched = textNode("untouched", 250);
  (right.collisionBox.shapes[0] as Rectangle).size.x = 60;
  left.isSelected = right.isSelected = true;
  const project = {
    stage: [left, right, untouched],
    sectionMoveDepth: 0,
    historyManager: { recordStep: vi.fn() },
  } as unknown as Project;
  for (const node of [left, right, untouched]) Object.assign(node, { project });
  project.stageManager = new StageManager(project);
  const layout = new LayoutManager(project);
  const gap = () => right.rectangle.left - left.rectangle.right;
  const center = () => (left.rectangle.left + right.rectangle.right) / 2;
  const originalCenter = center();

  layout.adjustSelectedNodeSpacing(true);
  expect(gap()).toBeGreaterThan(25);
  expect(center()).toBeCloseTo(originalCenter);
  expect(left.rectangle.width).toBe(100);
  expect(right.rectangle.width).toBe(60);
  expect(untouched.rectangle.left).toBe(250);
  layout.adjustSelectedNodeSpacing(false);
  expect(gap()).toBeCloseTo(25);
  layout.adjustSelectedNodeSpacing(false);
  layout.adjustSelectedNodeSpacing(false);
  expect(gap()).toBeCloseTo(12);
  expect(center()).toBeCloseTo(originalCenter);
  expect(layout.canAdjustSelectedNodeSpacing(false)).toBe(false);
  layout.adjustSelectedNodeSpacing(false);
  expect(project.historyManager.recordStep).toHaveBeenCalledTimes(4);
});

it("ungroups a collapsed nested section without deleting its nodes or their connection", () => {
  const first = textNode("first");
  const second = textNode("second");
  const connection = lineEdge([first, second]);
  const group = section("group", [first, second]);
  const parent = section("parent", [group]);
  group.isCollapsed = true;
  group.isSelected = true;
  const project = {
    stage: [parent, group, first, second, connection],
    syncAssociationManager: { onStageObjectDeleted: vi.fn() },
    historyManager: { recordStep: vi.fn() },
  } as unknown as Project;
  project.stageManager = new StageManager(project);
  project.deleteManager = new DeleteManager(project);
  project.sectionInOutManager = new SectionInOutManager(project);
  project.stageManager.updateReferences();

  new SectionPackManager(project).ungroupSection(group);

  expect(project.stage).toEqual([parent, first, second, connection]);
  expect(parent.children).toEqual([first, second]);
  expect(project.stageManager.getSelectedEntities()).toEqual([first, second]);
  expect(project.historyManager.recordStep).toHaveBeenCalledOnce();
});

function createProjectWithHistory() {
  const project = {
    stage: [],
    sectionMoveDepth: 0,
    emit: vi.fn(),
    effects: { addEffect: vi.fn(), addEffects: vi.fn(), addMoveShadow: vi.fn() },
    edgeRenderer: { getCuttingEffects: () => [] },
    syncAssociationManager: { onStageObjectDeleted: vi.fn() },
    stageUtils: { replaceAutoNameTemplate: () => "New group" },
  } as unknown as Project;
  project.stageManager = new StageManager(project);
  project.deleteManager = new DeleteManager(project);
  project.nodeConnector = new NodeConnector(project);
  project.graphMethods = new GraphMethods(project);
  project.sectionMethods = new SectionMethods(project);
  project.sectionInOutManager = new SectionInOutManager(project);
  project.sectionPackManager = new SectionPackManager(project);
  project.sectionCollisionSolver = new SectionCollisionSolver(project);
  return project;
}

describe("canvas clipboard", () => {
  function clipboardProject() {
    const project = createProjectWithHistory();
    const events = new EventEmitter();
    Object.assign(project, {
      uri: {},
      isDraft: true,
      camera: { currentScale: 1 },
      keyboardOnlyEngine: { isOpenning: () => true },
      autoAlign: { autoLayoutSelectedFastTreeMode: vi.fn() },
      attachments: new Map<string, Blob>(),
      addAttachment(blob: Blob, id = crypto.randomUUID()) {
        project.attachments.set(id, blob);
        return id;
      },
      loop: vi.fn(),
      on: events.on.bind(events),
      off: events.off.bind(events),
      emit: events.emit.bind(events),
    });
    project.stageImport = new StageImport(project);
    project.nodeAdder = new NodeAdder(project);
    project.copyEngine = new CopyEngine(project);
    project.historyManager = new HistoryManager(project);
    return project;
  }

  function activate(project: Project) {
    store.set(activeTabAtom, project);
  }

  beforeEach(() => {
    vi.mocked(writeStageClipboard).mockImplementation(async (copy) => VirtualClipboard.replace(copy));
    vi.mocked(readStageClipboard).mockImplementation(async () => VirtualClipboard.copy ?? { items: [], files: [] });
  });

  afterEach(() => {
    VirtualClipboard.replace();
    vi.mocked(readStageClipboard).mockReset();
    vi.mocked(writeStageClipboard).mockReset();
    vi.unstubAllGlobals();
    store.set(activeTabAtom, undefined);
  });

  it("keeps a cut group on the source until it is pasted into another project", async () => {
    const source = clipboardProject();
    const target = clipboardProject();
    const first = new TextNode(source, { text: "First" });
    const second = new TextNode(source, { text: "Second" });
    const group = new Section(source, { text: "Group", children: [first, second] });
    const edge = lineEdge([first, second]);
    const keep = new TextNode(source, { text: "Keep" });
    source.stage.push(group, first, second, edge, keep);
    source.stageManager.updateReferences();
    source.historyManager.recordStep();
    group.isSelected = true;

    expect(source.copyEngine.canCut).toBe(true);
    await source.copyEngine.cut();
    expect(source.stage).toEqual([group, first, second, edge, keep]);
    expect(source.copyEngine.pendingCutRoots).toEqual([group]);
    expect(source.historyManager.commitRevision).toBe(1);

    activate(target);
    await target.copyEngine.paste("smart", new Vector(60, 60));
    const [pastedGroup] = target.stageManager.getSections();
    const [pastedFirst, pastedSecond] = target.stageManager.getTextNodes();
    expect(pastedGroup.children).toEqual([pastedFirst, pastedSecond]);
    expect(target.stageManager.getLineEdges()[0].associationList).toEqual([pastedFirst, pastedSecond]);
    expect(source.stage).toEqual([keep]);
    expect(source.copyEngine.pendingCutRoots).toEqual([]);
    expect(source.historyManager.commitRevision).toBe(2);
    await target.copyEngine.paste("smart", new Vector(60, 60));
    expect(target.stage).toHaveLength(4);

    source.historyManager.undo();
    expect(source.stageManager.getSections()[0].children.map((node) => (node as TextNode).text)).toEqual([
      "First",
      "Second",
    ]);
    expect(source.stageManager.getLineEdges()).toHaveLength(1);
    source.copyEngine.dispose();
    target.copyEngine.dispose();
  });

  it("moves the original group into another group with its external edge in one undo step", async () => {
    const project = clipboardProject();
    const node = new TextNode(project, { text: "Move" });
    const group = new Section(project, { text: "Group", children: [node] });
    const outside = new TextNode(project, { text: "Outside" });
    outside.moveTo(new Vector(500, 500));
    const target = new Section(project, { text: "Target", children: [outside] });
    const edge = lineEdge([node, outside]);
    project.stage.push(group, node, target, outside, edge);
    project.stageManager.updateReferences();
    project.historyManager.recordStep();
    const originalPosition = group.rectangle.leftTop;
    const originalNodePosition = node.rectangle.leftTop;
    const anchor = outside.rectangle.center;
    group.isSelected = node.isSelected = true;
    await project.copyEngine.cut();

    activate(project);
    await project.copyEngine.paste("smart", anchor);
    expect(target.children).toContain(group);
    expect(project.stageManager.getLineEdges()).toEqual([edge]);
    expect(edge.associationList).toEqual([node, outside]);
    expect(group.rectangle.leftTop).toEqual(anchor);
    expect(node.rectangle.leftTop).toEqual(originalNodePosition.add(anchor.subtract(originalPosition)));
    expect(project.historyManager.commitRevision).toBe(2);
    project.historyManager.undo();
    const restoredGroup = project.stageManager.getSections().find((section) => section.uuid === group.uuid)!;
    expect(restoredGroup.parentSection).toBeNull();
    expect(restoredGroup.rectangle.leftTop).toEqual(originalPosition);
    project.copyEngine.dispose();
  });

  it("keeps a cut pending if the target fails to restore it, then moves it on retry", async () => {
    const source = clipboardProject();
    const target = clipboardProject();
    const attachmentId = source.addAttachment(new Blob(["image"], { type: "image/png" }));
    const image = new ImageNode(source, { attachmentId });
    const group = new Section(source, { children: [image] });
    source.stage.push(group, image);
    source.stageManager.updateReferences();
    group.isSelected = true;
    await source.copyEngine.cut();
    vi.spyOn(target, "addAttachment").mockImplementationOnce(() => {
      throw new Error("Cannot store attachment");
    });

    activate(target);
    const anchor = new Vector(60, 60);
    await target.copyEngine.paste("smart", anchor);
    expect(target.stage).toEqual([]);
    expect(source.stage).toEqual([group, image]);
    expect(source.copyEngine.pendingCutRoots).toEqual([group]);
    await target.copyEngine.paste("smart", anchor);
    expect(target.stage).toHaveLength(2);
    expect(target.stageManager.getSections()[0].rectangle.leftTop).toEqual(anchor);
    expect(source.stage).toEqual([]);
  });

  it.each([true, false])(
    "moves a reference block only with its preview attachment (available=%s)",
    async (available) => {
      vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 20, height: 10 }));
      const source = clipboardProject();
      const target = clipboardProject();
      const preview = new Blob(["preview"], { type: "image/png" });
      const attachmentId = available ? source.addAttachment(preview) : "missing";
      const reference = new ReferenceBlockNode(source, { attachmentId, fileName: "reference.prg" });
      if (available) await vi.waitFor(() => expect(reference.state).toBe("success"));
      source.stageManager.add(reference);
      reference.isSelected = true;
      await source.copyEngine.cut();
      expect(source.copyEngine.pendingCutRoots).toEqual([reference]);

      activate(target);
      await target.copyEngine.paste("smart", new Vector(60, 60));

      if (available) {
        const [pasted] = target.stage as ReferenceBlockNode[];
        expect(pasted).toBeInstanceOf(ReferenceBlockNode);
        expect(pasted.attachmentId).not.toBe(attachmentId);
        expect(target.attachments.get(pasted.attachmentId)).toBe(preview);
        expect(pasted.state).toBe("success");
        expect(source.stage).toEqual([]);
      } else {
        expect(target.stage).toEqual([]);
        expect(source.stage).toEqual([reference]);
      }
    },
  );

  it("cancels a pending cut without moving or duplicating the original", async () => {
    const project = clipboardProject();
    const node = new TextNode(project, { text: "Keep" });
    project.stageManager.add(node);
    project.historyManager.recordStep();
    node.isSelected = true;
    await project.copyEngine.cut();
    expect(project.copyEngine.pendingCutRoots).toEqual([node]);
    project.copyEngine.cancelCut();

    activate(project);
    await project.copyEngine.paste("smart", new Vector(100, 100));
    expect(project.stage).toEqual([node]);
    expect(project.copyEngine.pendingCutRoots).toEqual([]);
    expect(project.historyManager.commitRevision).toBe(1);
  });

  it("does not replace an edited source node with its old cut snapshot", async () => {
    const project = clipboardProject();
    const target = clipboardProject();
    const node = new TextNode(project, { text: "Original" });
    project.stageManager.add(node);
    node.isSelected = true;
    await project.copyEngine.cut();
    node.text = "Edited";
    project.historyManager.recordStep();

    activate(target);
    await target.copyEngine.paste("smart", new Vector(100, 100));
    expect(project.stage).toEqual([node]);
    expect(node.text).toBe("Edited");
    expect(project.copyEngine.pendingCutRoots).toEqual([]);
    expect(target.stage).toEqual([]);
  });

  it("keeps the source nodes when the clipboard write fails", async () => {
    const project = clipboardProject();
    const node = new TextNode(project, { text: "Keep" });
    project.stageManager.add(node);
    project.historyManager.recordStep();
    node.isSelected = true;
    vi.mocked(writeStageClipboard).mockRejectedValueOnce(new Error("Clipboard unavailable"));
    await project.copyEngine.cut();
    expect(project.stage).toEqual([node]);
    expect(project.copyEngine.pendingCutRoots).toEqual([]);
    expect(project.historyManager.commitRevision).toBe(1);
    project.copyEngine.dispose();
  });

  it("leaves the edited source in place if the canvas changes while the clipboard is being written", async () => {
    const project = clipboardProject();
    const node = new TextNode(project, { text: "Original" });
    project.stageManager.add(node);
    project.historyManager.recordStep();
    node.isSelected = true;
    const write = Promise.withResolvers<void>();
    vi.mocked(writeStageClipboard).mockImplementationOnce(async (copy) => {
      await write.promise;
      VirtualClipboard.replace(copy);
    });

    const cut = project.copyEngine.cut();
    await vi.waitFor(() => expect(writeStageClipboard).toHaveBeenCalledOnce());
    node.text = "Edited";
    project.historyManager.recordStep();
    write.resolve();
    await cut;
    expect(project.stage).toEqual([node]);
    expect(project.copyEngine.pendingCutRoots).toEqual([]);
    expect(node.text).toBe("Edited");
    expect(project.historyManager.commitRevision).toBe(2);
    project.copyEngine.dispose();
  });

  it("keeps a group containing locked nodes and cuts only editable selected nodes", async () => {
    const project = clipboardProject();
    const locked = new Section(project, { text: "Locked", locked: true });
    const group = new Section(project, { text: "Group", children: [locked] });
    const other = new TextNode(project, { text: "Cut" });
    project.stage.push(group, locked, other);
    project.stageManager.updateReferences();
    project.historyManager.recordStep();
    group.isSelected = true;
    expect(project.copyEngine.canCut).toBe(false);
    other.isSelected = true;
    await project.copyEngine.cut();
    expect(project.copyEngine.pendingCutRoots).toEqual([other]);
    const target = clipboardProject();
    activate(target);
    await target.copyEngine.paste("smart", new Vector(100, 100));
    expect(project.stage).toEqual([group, locked]);
    expect(group.children).toEqual([locked]);
    project.copyEngine.dispose();
  });

  it("pastes a fresh graph with restored attachments and references into another project repeatedly", async () => {
    const source = clipboardProject();
    const target = clipboardProject();
    const attachmentId = source.addAttachment(new Blob(["image"], { type: "image/png" }));
    const image = new ImageNode(source, {
      attachmentId,
      scale: 0.5,
      collisionBox: new CollisionBox([new Rectangle(Vector.getZero(), new Vector(50, 40))]),
    });
    const label = new TextNode(source, { text: "Example", color: Color.Blue });
    label.moveTo(new Vector(200, 0));
    const group = new Section(source, { children: [image, label] });
    const edge = lineEdge([image, label]);
    source.stage.push(group, image, label, edge);
    source.stageManager.updateReferences();
    group.isSelected = true;
    await source.copyEngine.copy();
    const copy = vi.mocked(writeStageClipboard).mock.calls[0][0];
    vi.mocked(readStageClipboard).mockResolvedValue(copy);
    activate(target);

    const anchor = new Vector(800, 600);
    await target.copyEngine.paste("smart", anchor);
    const [firstGroup] = target.stageManager.getSections();
    const [firstImage] = target.stageManager.getImageNodes();
    const [firstLabel] = target.stageManager.getTextNodes();
    expect(firstGroup.children).toEqual([firstImage, firstLabel]);
    expect(firstGroup.uuid).not.toBe(group.uuid);
    expect(firstGroup.rectangle.leftTop).toEqual(anchor);
    expect(firstImage.attachmentId).not.toBe(attachmentId);
    expect(await target.attachments.get(firstImage.attachmentId)?.text()).toBe("image");
    expect(firstImage.scale).toBe(0.5);
    expect(firstLabel.color).toEqual(Color.Blue);
    expect(target.stageManager.getLineEdges()[0].associationList).toEqual([firstImage, firstLabel]);

    await target.copyEngine.paste("smart", anchor);
    const [, secondGroup] = target.stageManager.getSections();
    expect(secondGroup.uuid).not.toBe(firstGroup.uuid);
    expect(secondGroup.rectangle.leftTop).toEqual(anchor.add(Vector.same(24)));
    target.historyManager.undo();
    expect(target.stageManager.getSections()).toHaveLength(1);
    target.historyManager.redo();
    expect(target.stageManager.getSections()).toHaveLength(2);
    source.copyEngine.dispose();
    target.copyEngine.dispose();
  });

  it("replaces a structured paste with its exact original text as an undoable operation", async () => {
    const project = clipboardProject();
    activate(project);
    const text = "# Parent\n\n## Child\n\nNotes";
    vi.mocked(readStageClipboard).mockResolvedValue({ items: [{ text }], files: [] });
    let adjustment: PasteAdjustment | undefined;
    project.on("paste-adjustment", (next) => {
      adjustment = next;
    });
    await project.copyEngine.paste("smart", new Vector(100, 100));
    expect(project.stageManager.getTextNodes().map((node) => node.text)).toEqual(["Parent", "Child"]);
    expect(project.stageManager.getLineEdges()).toHaveLength(1);
    expect(adjustment?.choices).toContain("text");

    adjustment?.apply("text");
    expect(project.stageManager.getTextNodes().map((node) => node.text)).toEqual([text]);
    expect(project.stageManager.getLineEdges()).toHaveLength(0);
    project.historyManager.undo();
    expect(project.stageManager.getTextNodes()).toHaveLength(2);
    project.historyManager.undo();
    expect(project.stage).toHaveLength(0);
    project.copyEngine.dispose();
  });

  it("adds plain text to the editable group at the captured paste location", async () => {
    const project = clipboardProject();
    const background = new TextNode(project, { text: "existing" });
    background.moveTo(new Vector(200, 200));
    const group = new Section(project, { children: [background] });
    project.stage.push(group, background);
    project.stageManager.updateReferences();
    project.historyManager.recordStep();
    activate(project);
    const text = "https://example.com";
    vi.mocked(readStageClipboard).mockResolvedValue({ items: [{ text }], files: [] });
    await project.copyEngine.paste("text", background.rectangle.center);
    const pasted = project.stageManager.getTextNodes().find((node) => node.text === text);
    expect(pasted?.parentSection).toBe(group);
    expect(pasted?.isSelected).toBe(true);
    project.copyEngine.dispose();
  });

  it("pastes a titled jump link directly as a card and preserves it through history", async () => {
    const project = clipboardProject();
    activate(project);
    const adjustment = vi.fn();
    project.on("paste-adjustment", adjustment);
    const url = "prg://open?path=/tmp/Ideas.prg&target=details";
    vi.mocked(readStageClipboard).mockResolvedValue({ items: [{ text: `[Details](${url})` }], files: [] });
    const anchor = new Vector(100, 200);
    await project.copyEngine.paste("smart", anchor);

    const [node] = project.stageManager.getUrlNodes();
    expect(node.cardTitle).toBe("Details");
    expect(node.url).toBe(url);
    expect(node.rectangle).toEqual(new Rectangle(anchor, new Vector(108, 72)));
    expect(adjustment.mock.calls.every(([value]) => value === undefined)).toBe(true);
    project.historyManager.undo();
    expect(project.stage).toHaveLength(0);
    project.historyManager.redo();
    expect(project.stageManager.getUrlNodes()[0]).toMatchObject({ title: "Details", url });
    project.copyEngine.dispose();
  });

  it("inherits a selected text node's scale and keeps its pasted child connected through undo and redo", async () => {
    const project = clipboardProject();
    activate(project);
    project.camera.currentScale = 0.5;
    const source = new TextNode(project, { text: "Parent", fontScaleLevel: 4 });
    project.stageManager.add(source);
    project.historyManager.recordStep();
    source.isSelected = true;
    const link = "[Reference](https://example.com)";
    const adjustment = vi.fn();
    project.on("paste-adjustment", adjustment);
    vi.mocked(readStageClipboard).mockResolvedValue({ items: [{ text: link }], files: [] });

    await project.copyEngine.paste("smart", source.rectangle.center);

    const [node] = project.stageManager.getUrlNodes();
    expect(node.cardScale).toBe(4);
    expect(node.rectangle.height).toBe(4 * 72);
    expect(node.rectangle.left).toBeGreaterThan(source.rectangle.right);
    expect(project.stageManager.getLineEdges()[0]).toMatchObject({ source, target: node });
    expect(adjustment.mock.calls.every(([value]) => value === undefined)).toBe(true);
    project.historyManager.undo();
    expect(project.stageManager.getUrlNodes()).toHaveLength(0);
    expect(project.stageManager.getLineEdges()).toHaveLength(0);
    project.historyManager.redo();
    expect(project.stageManager.getUrlNodes()[0].cardScale).toBe(4);
    expect(project.stageManager.getLineEdges()).toHaveLength(1);
    project.copyEngine.dispose();
  });

  it("uses the current zoom for unanchored paste and keeps a connected image proportional", async () => {
    const project = clipboardProject();
    activate(project);
    project.camera.currentScale = 0.25;
    vi.mocked(readStageClipboard).mockResolvedValue({
      items: [{ text: "[Reference](https://example.com)" }],
      files: [],
    });
    await project.copyEngine.paste("smart", Vector.getZero());
    const [link] = project.stageManager.getUrlNodes();
    expect(link.rectangle.height * project.camera.currentScale).toBe(72);
    expect(project.stageManager.getLineEdges()).toHaveLength(0);

    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 128, height: 64, close: vi.fn() })),
    );
    vi.mocked(readStageClipboard).mockResolvedValue({
      items: [{ image: new Blob(["image"], { type: "image/png" }) }],
      files: [],
    });
    await project.copyEngine.paste("smart", new Vector(2000, 2000));
    const [image] = project.stageManager.getImageNodes();
    expect(image.rectangle.width).toBe(link.rectangle.width);
    expect(image.rectangle.height * 2).toBe(image.rectangle.width);
    expect(project.stageManager.getLineEdges()[0]).toMatchObject({ source: link, target: image });
    project.copyEngine.dispose();
  });

  it("keeps a pasted SVG proportional after its intrinsic size loads", async () => {
    const { JSDOM } = await import("jsdom");
    const { window } = new JSDOM();
    vi.stubGlobal("DOMParser", window.DOMParser);
    vi.stubGlobal("XMLSerializer", window.XMLSerializer);
    const images: { onload?: () => void }[] = [];
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 400;
        naturalHeight = 200;
        onload?: () => void;
        decode() {
          return Promise.resolve();
        }
        constructor() {
          images.push(this);
        }
      },
    );
    const project = clipboardProject();
    activate(project);
    const source = textNode("Parent", 0, 0);
    project.stageManager.add(source);
    source.isSelected = true;
    vi.mocked(readStageClipboard).mockResolvedValue({
      items: [
        {
          text: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200"/></svg>',
        },
      ],
      files: [],
    });

    await project.copyEngine.paste("smart", new Vector(500, 500));

    const [svg] = project.stageManager.getSvgNodes();
    const extent = Math.max(source.rectangle.width, source.rectangle.height);
    expect(svg.collisionBox.getRectangle().size).toEqual(new Vector(extent, extent / 2));
    images.at(-1)!.onload!();
    expect(svg.collisionBox.getRectangle().size).toEqual(new Vector(extent, extent / 2));
    expect(project.stageManager.getLineEdges()[0]).toMatchObject({ source, target: svg });
    project.copyEngine.dispose();
    window.close();
  });

  it("copies the selected group's name in a jump link and restores it as the card title", async () => {
    const project = clipboardProject();
    activate(project);
    Object.assign(project, { uri: { fsPath: "/tmp/Ideas.prg" } });
    const group = new Section(project, { text: "目标分组 & #1" });
    group.isSelected = true;
    project.stage.push(group);
    project.stageManager.updateReferences();
    const url = createSelectedEntityDeepLink(project)!;
    expect(new URL(url).searchParams.get("target")).toBe(group.uuid);
    vi.mocked(readStageClipboard).mockResolvedValue({ items: [{ text: url }], files: [] });

    await project.copyEngine.paste("smart", new Vector(2000, 2000));

    expect(project.stageManager.getUrlNodes()[0]).toMatchObject({ title: group.text, url });
    project.copyEngine.dispose();
  });

  it("uses the localized type for an unnamed node link", () => {
    const project = clipboardProject();
    Object.assign(project, { uri: { fsPath: "/tmp/Ideas.prg" } });
    const group = new Section(project, { text: "" });
    group.isSelected = true;
    project.stage.push(group);
    project.stageManager.updateReferences();
    const translate = vi.spyOn(i18next, "t").mockReturnValue("分组");
    try {
      const url = createSelectedEntityDeepLink(project)!;
      expect(translate).toHaveBeenCalledWith("clipboard:nodeLinkType.section");
      expect(new URL(url).searchParams.get("title")).toBe("分组");
    } finally {
      translate.mockRestore();
      project.copyEngine.dispose();
    }
  });

  it("pastes one image when the same item also includes a text representation", async () => {
    const project = clipboardProject();
    activate(project);
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: 64, height: 32, close: vi.fn() })),
    );
    vi.mocked(readStageClipboard).mockResolvedValue({
      items: [{ text: "https://example.org/screenshot.png", image: new Blob(["image"], { type: "image/png" }) }],
      files: [],
    });
    await project.copyEngine.paste("smart", Vector.getZero());
    expect(project.stageManager.getImageNodes()).toHaveLength(1);
    expect(project.stage).toHaveLength(1);
    project.historyManager.undo();
    expect(project.stage).toHaveLength(0);
    project.copyEngine.dispose();
  });
});

it("opens the menu on any right-clicked node, keeping a multi-selection only when clicked within it", () => {
  const project = createProjectWithHistory();
  const first = textNode("first", 10, 10);
  const second = textNode("second", 200, 10);
  const third = textNode("third", 400, 10);
  project.stage.push(first, second, third);
  project.stageManager.updateReferences();
  first.isSelected = true;
  second.isSelected = true;
  Object.assign(project, {
    renderer: { transformView2World: (point: Vector) => point },
    entityRenderer: { findSectionTitleAt: () => undefined },
    canvas: { viewToClient: (point: Vector) => point },
  });
  const controller = new ControllerContextMenuClass(project);
  const click = (x: number) => controller.openAt({ button: 2, clientX: x, clientY: 20 } as MouseEvent);
  click(20);
  expect(project.stageManager.getSelectedEntities()).toEqual([first, second]);
  expect(project.emit).toHaveBeenCalledWith("contextmenu", new Vector(20, 20), new Vector(20, 20));
  click(420);
  expect(project.stageManager.getSelectedEntities()).toEqual([third]);
  expect(project.emit).toHaveBeenLastCalledWith("contextmenu", new Vector(420, 20), new Vector(420, 20));
  expect(project.stageManager.getEdges()).toHaveLength(0);
  click(720);
  expect(project.stageManager.getSelectedStageObjects()).toEqual([]);
});

it("shows only actions appropriate to the menu's canvas target and editable selection", () => {
  const first = textNode("first");
  const second = textNode("second");
  const group = section("group", [first]);
  const edge = lineEdge([first, second]);
  const blank = { selected: [], editable: [], canPaste: true };
  const singleText = { ...blank, selected: [first], editable: [first] };
  const singleGroup = { ...blank, selected: [group], editable: [group] };
  const singleEdge = { ...blank, selected: [edge], editable: [edge] };
  const selection = { ...blank, selected: [first, second], editable: [first, second] };
  const locked = { ...singleText, editable: [] };

  expect(isContextActionVisible("paste", blank)).toBe(true);
  expect(isContextActionVisible("paste", singleText)).toBe(false);
  expect(isContextActionVisible("convertCanvasText", singleText)).toBe(true);
  expect(isContextActionVisible("openCanvasLink", singleText)).toBe(false);
  expect(isContextActionVisible("packEntityToSection", selection)).toBe(true);
  expect(isContextActionVisible("editCanvasText", selection)).toBe(false);
  expect(isContextActionVisible("copy", locked)).toBe(true);
  expect(isContextActionVisible("deleteSelectedStageObjects", locked)).toBe(false);
  expect(isContextActionVisible("changeColor", singleText)).toBe(true);
  expect(isContextActionVisible("changeColor", singleGroup)).toBe(true);
  expect(isContextActionVisible("changeColor", singleEdge)).toBe(true);
  expect(isContextActionVisible("changeColor", locked)).toBe(false);
  expect(isContextActionVisible("changeColor", blank)).toBe(false);
  expect(isContextActionVisible("packEntityToSection", singleGroup)).toBe(true);
});

it("previews and saves an explicit mind-map fill and a section color without changing the default topic style", () => {
  const project = createProjectWithHistory();
  const resetCountdownTimer = vi.fn();
  Object.assign(project, {
    controller: { resetCountdownTimer },
    loop: vi.fn(),
    syncAssociationManager: { syncFrom: vi.fn() },
  });
  const node = new TextNode(project, { text: "Topic", color: Color.Blue, diagramLayout: "bilateralMindMap" });
  const group = new Section(project, { text: "Group", children: [node] });
  project.stage.push(group, node);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const manager = new StageObjectColorManager(project);
  node.isSelected = group.isSelected = true;
  expect(node.fillColor).toEqual(Color.Transparent);

  const cancel = manager.previewSelectedStageObjectColor(Color.Red);
  manager.renderWithColorPreview(() => {
    expect(node.fillColor).toEqual(Color.Red);
    expect(group.color).toEqual(Color.Red);
  });
  expect(node.color).toEqual(Color.Blue);
  expect(node.fillColor).toEqual(Color.Transparent);
  expect(group.color).toEqual(Color.Transparent);
  expect(project.historyManager.commitRevision).toBe(0);
  cancel();
  manager.renderWithColorPreview(() => expect(node.fillColor).toEqual(Color.Transparent));

  manager.setSelectedStageObjectColor(Color.Green);
  expect(node.fillColor).toEqual(Color.Green);
  expect(group.color).toEqual(Color.Green);
  expect(project.historyManager.commitRevision).toBe(1);
  expect(resetCountdownTimer).toHaveBeenCalledTimes(3);

  manager.setSelectedStageObjectColor(Color.Transparent);
  expect(node.fillColor).toEqual(Color.Transparent);
  expect(group.color).toEqual(Color.Transparent);
  project.historyManager.undo();
  expect(project.stageManager.getTextNodes()[0].fillColor).toEqual(Color.Green);
  expect(project.stageManager.getSections()[0].color).toEqual(Color.Green);
  project.historyManager.undo();
  expect(project.stageManager.getTextNodes()[0].color).toEqual(Color.Blue);
  expect(project.stageManager.getTextNodes()[0].fillColor).toEqual(Color.Transparent);
});

it("reports real AI canvas commits and ignores stable objects whose serialized positions changed", () => {
  const project = createProjectWithHistory();
  const [removed, moved, peer] = ["Removed", "Moved", "Peer"].map((text) => new TextNode(project, { text }));
  const edge = lineEdge([moved, peer]);
  const group = new Section(project, { children: [moved, peer] });
  project.stage.push(removed, group, moved, peer, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const addEffects = vi.fn();
  const resetByRectangle = vi.fn();
  const resetCountdownTimer = vi.fn();
  Object.assign(project, {
    effects: { addEffect: vi.fn(), addEffects },
    camera: { resetByRectangle },
    controller: { resetCountdownTimer },
    stageStyleManager: { currentStyle: { CollideBoxSelected: Color.Blue, CollideBoxPreSelected: Color.Blue } },
  });
  const activity = new AICanvasActivity(project);
  const edit = activity.start();
  expect(activity.getSnapshot().pending).toBe(1);
  activity.observe(() => project.historyManager.recordStep());
  expect(activity.getSnapshot().changes).toEqual([]);
  activity.observe(() => {
    project.stageManager.delete(removed);
    project.historyManager.recordStep();
  });
  expect(activity.getSnapshot().changes[0]).toMatchObject({ added: 0, updated: 0, removed: 1 });

  activity.observe(() => {
    moved.moveTo(new Vector(400, 300));
    project.historyManager.recordStep();
  });
  expect(activity.getSnapshot().changes[1]).toMatchObject({ added: 0, updated: 2, removed: 0 });
  expect(activity.getSnapshot().changes[1].bounds).toEqual(group.rectangle);
  expect(addEffects).toHaveBeenCalledTimes(2);
  const movement = (addEffects.mock.calls[1][0] as RectangleTransformEffect[]).find(
    (effect) => effect instanceof RectangleTransformEffect && effect.endRectangle.center.equals(moved.rectangle.center),
  )!;
  const start = movement.getCurrentRectangle().left;
  movement.tick(project);
  expect(movement.getCurrentRectangle().left).toBeGreaterThan(start);
  expect(movement.getCurrentRectangle().left).toBeLessThan(moved.rectangle.left);
  expect(resetCountdownTimer).toHaveBeenCalledTimes(2);
  expect(resetByRectangle).not.toHaveBeenCalled();
  edit.finish();
  expect(activity.getSnapshot().pending).toBe(0);
  activity.reset();
  expect(activity.getSnapshot().changes).toEqual([]);
});

it("publishes canvas feedback through the chat tool path only for a committed edit", async () => {
  const project = createProjectWithHistory();
  const [source, target] = ["Source", "Target"].map((text) => new TextNode(project, { text }));
  target.moveTo(new Vector(200, 0));
  const edge = new LineEdge(project, { associationList: [source, target] });
  project.stage.push(source, target, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  Object.assign(project, {
    controller: { resetCountdownTimer: vi.fn() },
    stageStyleManager: { currentStyle: { CollideBoxSelected: Color.Blue } },
  });
  const activity = new AICanvasActivity(project);
  const references = new AIObjectReferenceRegistry(project);
  const tools = createBuiltInToolAgentTools(project, references, activity) as unknown as Record<
    string,
    { execute: (input: unknown, options?: { abortSignal: AbortSignal }) => Promise<string> }
  >;

  await tools.get_all_nodes.execute({});
  expect(activity.getSnapshot()).toEqual({ pending: 0, changes: [] });
  const edgeRef = references.getOrCreateRef(edge);
  await expect(tools.change_edge_text.execute({ edgeRef, text: "Depends on" })).resolves.toContain("success: true");
  expect(edge.text).toBe("Depends on");
  expect(activity.getSnapshot()).toMatchObject({ pending: 0, changes: [{ added: 0, updated: 1, removed: 0 }] });
  await expect(
    tools.change_edge_text.execute({ edgeRef, text: "Other" }, { abortSignal: AbortSignal.abort() }),
  ).rejects.toThrow();
  expect(edge.text).toBe("Depends on");
  expect(activity.getSnapshot().pending).toBe(0);
  expect(activity.getSnapshot().changes).toHaveLength(1);
});

it.each([
  ["fishbone", "fishbone"],
  ["bilateral_mind_map", "bilateralMindMap"],
  ["organization_chart", "organizationChart"],
  ["logic_chart_right", "logicChartRight"],
  ["logic_chart_left", "logicChartLeft"],
] as const)("runs AI %s layout from one referenced node without changing selection", async (mode, diagram) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  project.layoutManager = new LayoutManager(project);
  const root = new TextNode(project, { text: "Root" });
  const child = new TextNode(project, { text: "Child" });
  const unrelated = new TextNode(project, { text: "Unrelated" });
  child.moveTo(new Vector(280, 100));
  unrelated.moveTo(new Vector(800, 0));
  unrelated.isSelected = true;
  const edge = lineEdge([root, child]);
  project.stage.push(root, child, unrelated, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const references = new AIObjectReferenceRegistry(project);
  const tools = createBuiltInToolAgentTools(project, references);

  await expect(
    tools.layout_nodes.execute!({ mode, refs: [references.getOrCreateRef(child)] }, {} as never),
  ).resolves.toContain("success: true");
  expect(root.diagramLayout).toBe(diagram);
  expect(edge.graphLayout).toBe(diagram);
  expect(project.stageManager.getSelectedEntities()).toEqual([unrelated]);
  expect(project.historyManager.canUndo).toBe(true);
  await expect(
    tools.layout_nodes.execute!({ mode, refs: [references.getOrCreateRef(unrelated)] }, {} as never),
  ).resolves.toContain("layout_not_applicable");
});

it.each([
  ["weighted_tree", false],
  ["tidy_tree", true],
] as const)("runs AI %s without requiring a canvas selection", async (mode, useGroup) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  project.layoutManager = new LayoutManager(project);
  const root = new TextNode(project, { text: "Root" });
  const child = new TextNode(project, { text: "Child" });
  child.moveTo(new Vector(260, 130));
  const oldLocation = child.rectangle.location.clone();
  const group = new Section(project, { children: [root, child] });
  project.stage.push(root, child, lineEdge([root, child]));
  if (useGroup) project.stage.push(group);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const references = new AIObjectReferenceRegistry(project);
  const tools = createBuiltInToolAgentTools(project, references);

  const ref = references.getOrCreateRef(useGroup ? group : root);
  await expect(tools.layout_nodes.execute!({ mode, refs: [ref] }, {} as never)).resolves.toContain("success: true");
  expect(child.rectangle.location).not.toEqual(oldLocation);
  expect(project.stageManager.getSelectedEntities()).toEqual([]);
  expect(project.historyManager.canUndo).toBe(true);
});

it("reads, appends and replaces AI node details while preserving the canvas title and undo", async () => {
  const project = createProjectWithHistory();
  const node = new TextNode(project, {
    text: "Canvas title",
    details: [{ type: "p", children: [{ text: "Original", bold: true }] }],
  });
  project.stage.push(node);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const syncFrom = vi.fn();
  Object.assign(project.syncAssociationManager, { syncFrom });
  const references = new AIObjectReferenceRegistry(project);
  const ref = references.getOrCreateRef(node);
  const tools = createBuiltInToolAgentTools(project, references);
  const edit = (markdown: string, mode?: "append" | "replace") =>
    tools.edit_node_details.execute!({ ref, markdown, mode }, {} as never);

  await expect(edit("## Summary")).resolves.toContain("mode: append");
  expect(node.details[0].children).toEqual([{ text: "Original", bold: true }]);
  await expect(tools.get_object_details.execute!({ refs: [ref] }, {} as never)).resolves.toContain("## Summary");
  expect(syncFrom).toHaveBeenCalledExactlyOnceWith(node, "details");

  await expect(edit("", "replace")).resolves.toContain("changed: true");
  expect(node.details).toEqual([]);
  expect(node.text).toBe("Canvas title");
  project.historyManager.undo();
  await expect(tools.get_object_details.execute!({ refs: [ref] }, {} as never)).resolves.toContain("## Summary");
  const restored = project.stageManager.getTextNodes()[0];
  const locked = new Section(project, { children: [restored], locked: true });
  project.stage.push(locked);
  project.stageManager.updateReferences();
  await expect(edit("Should stay out")).resolves.toContain("unavailable_node");
  expect(syncFrom).toHaveBeenCalledTimes(2);
});

it.each([0.25, 1, 6])("keeps canvas interaction glyphs the same size at zoom %s", (scale) => {
  const project = createProjectWithHistory();
  const [source, target] = ["Source", "Target"].map((text) => new TextNode(project, { text }));
  target.moveTo(new Vector(200, 0));
  const edge = lineEdge([source, target]);
  project.stage.push(source, target, edge);
  project.stageManager.updateReferences();
  const renderCircle = vi.fn();
  const renderPolygonAndFill = vi.fn();
  Object.assign(project, {
    camera: { currentScale: scale },
    renderer: {
      isOverView: () => false,
      transformWorld2View: (item: Vector | Rectangle) =>
        item instanceof Vector
          ? item.multiply(scale)
          : new Rectangle(item.location.multiply(scale), item.size.multiply(scale)),
    },
    keyboardOnlyTreeEngine: { getNodePreDirection: () => "right" },
    shapeRenderer: { renderCircle, renderPolygonAndFill },
    stageStyleManager: { currentStyle: { CollideBoxSelected: Color.Blue } },
    textNodeRenderer: { renderTextNode: vi.fn() },
    entityDetailsButtonRenderer: { render: vi.fn() },
    tagManager: { hasTag: () => false },
  });
  new EdgeRenderer(project).renderLineEdgePorts(edge);
  expect(renderCircle.mock.calls.map(([, radius, , , stroke]) => [radius, stroke])).toEqual([
    [4, 1.5],
    [4, 1.5],
  ]);

  const renderer = new EntityRenderer(project);
  const viewport = new Rectangle(Vector.getZero(), Vector.same(1000));
  renderer.renderAllEntities(viewport);
  expect(renderPolygonAndFill).not.toHaveBeenCalled();
  renderer.renderAllEntities(viewport, source);
  expect(renderPolygonAndFill).toHaveBeenCalledOnce();
  const [a, b, tip] = renderPolygonAndFill.mock.calls[0][0] as Vector[];
  expect(a.distance(b)).toBeCloseTo(10);
  expect(tip.x - a.x).toBeCloseTo(6);
});

it("lists independent graph structures with full root titles and valid associations", () => {
  const [parent, leaf, isolated, cyclic, absent] = [
    "A long root title ".repeat(4),
    "Leaf",
    "Single",
    "Loop",
    "Absent",
  ].map((title) => textNode(title));
  const link = lineEdge([parent, leaf]);
  const loop = lineEdge([cyclic, cyclic]);
  const entries = analyzeGraphStructures(
    [parent, leaf, isolated, cyclic],
    [link, loop, lineEdge([leaf, absent])],
    (node) => node.uuid,
  );
  expect(entries[0]).toMatchObject({ title: parent.uuid.trim(), titleEntity: parent, associations: [link] });
  expect(entries.find((entry) => entry.titleEntity === isolated)?.type).toBe("isolated");
  expect(entries.find((entry) => entry.titleEntity === cyclic)?.type).toBe("cyclic");
});

it("lays out a two-sided mind map with shared elbows and keeps its sides after edits", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, right, left, first, second, last] = [
    "Root",
    "Right",
    "Left",
    "First\nSecond line",
    "Second",
    "Last",
  ].map((text) => new TextNode(project, { text }));
  const nodes = [root, right, left, first, second, last];
  const edges = [
    lineEdge([root, right]),
    lineEdge([root, left]),
    lineEdge([right, first]),
    lineEdge([right, second]),
    lineEdge([left, last]),
  ];
  root.color = Color.Green;
  right.color = Color.White;
  edges[0].color = Color.Red;
  project.stage.push(...nodes, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;

  const layout = new LayoutManager(project);
  const center = root.rectangle.center;
  expect(layout.layoutSelectedBilateralMindMap()).toBe(true);
  expect(layout.isSelectedBilateralMindMap()).toBe(true);
  expect(root.rectangle.center).toEqual(center);
  expect(root.color).toEqual(Color.Green);
  expect(root.fillColor).toEqual(Color.Transparent);
  expect(right.color).toEqual(Color.White);
  expect(right.fillColor).toEqual(Color.Transparent);
  expect(edges[0].color).toEqual(Color.Red);
  expect(right.rectangle.left).toBeGreaterThan(root.rectangle.right);
  expect(left.rectangle.right).toBeLessThan(root.rectangle.left);
  expect(last.rectangle.right).toBeLessThan(left.rectangle.left);
  expect(first.rectangle.left).toBe(second.rectangle.left);
  expect(first.rectangle.bottom).toBeLessThan(second.rectangle.top);
  expect(project.autoLayout.isUnderlinedMindMapTopic(root)).toBe(false);
  expect(project.autoLayout.isUnderlinedMindMapTopic(right)).toBe(true);

  const [firstPath, secondPath] = edges.slice(2, 4).map((edge) => edge.layoutLines!);
  expect(firstPath[0].start).toEqual(right.rectangle.rightBottom);
  expect(firstPath[0].end).toEqual(secondPath[0].end);
  expect(firstPath.at(-1)!.end).toEqual(first.rectangle.leftBottom);
  expect(edges[2].collisionBox.isContainsPoint(firstPath[1].midPoint())).toBe(true);
  expect(edges[1].layoutLines!.at(-1)!.end).toEqual(left.rectangle.rightBottom);

  root.isSelected = false;
  first.isSelected = true;
  layout.resizeSelectedNodes(true);
  expect(first.rectangle.bottom).toBeLessThan(second.rectangle.top);
  expect(edges[3].mindMapSide).toBe(Direction.Right);

  project.historyManager.undo();
  project.historyManager.undo();
  expect(project.stageManager.getLineEdges().every((edge) => edge.layoutLines === undefined)).toBe(true);
  expect(project.stageManager.getTextNodes().find((node) => node.uuid === root.uuid)?.fillColor).toEqual(Color.Green);
  expect(project.stageManager.getTextNodes().find((node) => node.uuid === right.uuid)?.fillColor).toEqual(Color.White);
  project.historyManager.redo();
  expect(project.stageManager.getLineEdges()[0].mindMapSide).toBe(Direction.Right);
  expect(project.stageManager.getLineEdges()[1].mindMapSide).toBe(Direction.Left);
});

it.each([
  ["organizationChart", Direction.Down],
  ["logicChartRight", Direction.Right],
  ["logicChartLeft", Direction.Left],
] as const)("preserves the %s layout when growing, changing layout, and undoing", (kind, direction) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, first, second, firstLeaf, secondLeaf] = ["Root", "First", "Second\nteam", "Leaf A", "Leaf B"].map(
    (text) => new TextNode(project, { text, color: Color.Green }),
  );
  root.moveTo(new Vector(240, 320));
  const edges = [
    lineEdge([root, first]),
    lineEdge([root, second]),
    lineEdge([first, firstLeaf]),
    lineEdge([second, secondLeaf]),
  ];
  project.stage.push(root, first, second, firstLeaf, secondLeaf, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  firstLeaf.isSelected = true;

  const layout = new LayoutManager(project);
  const rootCenter = root.rectangle.center;
  expect(layout.layoutSelectedDiagram(kind)).toBe(true);
  expect(layout.isSelectedDiagram(kind)).toBe(true);
  expect(root.rectangle.center).toEqual(rootCenter);
  expect(root.fillColor).toEqual(Color.Green);
  expect(edges.map((edge) => edge.mindMapSide)).toEqual(edges.map(() => direction));
  const [firstPath, secondPath] = edges.slice(0, 2).map((edge) => edge.layoutLines!);
  expect(firstPath[0].end).toEqual(secondPath[0].end);
  if (direction === Direction.Down) {
    expect(first.rectangle.top).toBeGreaterThan(root.rectangle.bottom);
    expect(first.rectangle.top).toBe(second.rectangle.top);
    expect(firstLeaf.rectangle.top).toBe(secondLeaf.rectangle.top);
    expect(firstLeaf.rectangle.top).toBeGreaterThan(second.rectangle.bottom);
    expect(first.rectangle.right).toBeLessThan(second.rectangle.left);
    expect(firstPath[0].start).toEqual(root.rectangle.bottomCenter);
    expect(firstPath.at(-1)!.end).toEqual(first.rectangle.topCenter);
    expect(first.hasMindMapUnderline).toBe(false);
  } else {
    const right = direction === Direction.Right;
    expect(first.rectangle.bottom).toBeLessThan(second.rectangle.top);
    expect(right ? first.rectangle.left : -first.rectangle.right).toBeGreaterThan(
      right ? root.rectangle.right : -root.rectangle.left,
    );
    expect(firstPath[0].start).toEqual(right ? root.rectangle.rightCenter : root.rectangle.leftCenter);
    expect(firstPath.at(-1)!.end).toEqual(right ? first.rectangle.leftBottom : first.rectangle.rightBottom);
    expect(first.hasMindMapUnderline).toBe(true);
    expect(first.fillColor).toEqual(Color.Transparent);
  }

  const newLeaf = new TextNode(project, { text: "New leaf" });
  const newEdge = lineEdge([first, newLeaf]);
  project.stage.push(newLeaf, newEdge);
  project.stageManager.updateReferences();
  project.historyManager.recordStep();
  expect(newEdge.graphLayout).toBe(kind);
  expect(newEdge.mindMapSide).toBe(direction);
  expect(newEdge.layoutLines?.length).toBeGreaterThan(0);
  expect(newLeaf.rectangle.isCollideWith(firstLeaf.rectangle)).toBe(false);
  const growth = direction === Direction.Down ? "down" : direction === Direction.Left ? "left" : "right";
  expect(new KeyboardOnlyTreeEngine(project).getNodePreDirection(newLeaf)).toBe(growth);

  if (direction === Direction.Down) {
    first.moveTo(new Vector(second.rectangle.right + 20, first.rectangle.top));
  } else {
    const oppositeX = root.rectangle.center.x + (direction === Direction.Left ? 200 : -200);
    first.moveTo(new Vector(oppositeX, second.rectangle.bottom + 20));
  }
  expect(project.autoLayout.reorderDiagramOnDrop(first)).toBe(true);
  expect(edges[0].mindMapSide).toBe(direction);
  if (direction === Direction.Down) expect(first.rectangle.left).toBeGreaterThan(second.rectangle.right);
  else expect(first.rectangle.top).toBeGreaterThan(second.rectangle.bottom);

  expect(layout.layoutSelectedDiagram("bilateralMindMap")).toBe(true);
  expect(edges.every((edge) => edge.graphLayout === "bilateralMindMap" && edge.mindMapSide !== Direction.Down)).toBe(
    true,
  );
  project.historyManager.undo();
  const restoredEdge = project.stageManager.getLineEdges().find((edge) => edge.uuid === newEdge.uuid)!;
  expect(restoredEdge.graphLayout).toBe(kind);
  expect(restoredEdge.mindMapSide).toBe(direction);
  expect(restoredEdge.layoutLines?.length).toBeGreaterThan(0);
  expect(project.autoLayout.cancelManagedDiagrams([restoredEdge.target], kind)).toBe(true);
  expect(restoredEdge.layoutLines).toBeUndefined();
});

it("routes fixed mind map branches along their underlines and preserves saved endpoints", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, right, branch, leaf] = ["Root", "Right", "插件机制", "store 生命周期钩子"].map(
    (text) => new TextNode(project, { text }),
  );
  branch.color = leaf.color = Color.White;
  const rightEdge = lineEdge([root, right]);
  const branchEdge = lineEdge([root, branch]);
  const fixed = lineEdge([branch, leaf]);
  const reference = lineEdge([right, leaf]);
  reference.lineType = "dashed";
  for (const edge of [rightEdge, fixed, reference]) {
    edge.sourceRectangleRate = new Vector(0.99, 0.5);
    edge.targetRectangleRate = new Vector(0.01, 0.5);
    edge.fixedEndpoints = true;
  }
  project.stage.push(root, right, branch, leaf, rightEdge, branchEdge, fixed, reference);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  expect(project.autoLayout.applyManagedDiagram([root, right, branch, leaf], "bilateralMindMap", root)).toBe(true);
  expect(leaf.rectangle.right).toBeLessThan(branch.rectangle.left);
  expect(leaf.hasMindMapUnderline).toBe(true);
  expect(leaf.fillColor).toEqual(Color.Transparent);
  expect(leaf.color).toEqual(Color.White);
  expect(rightEdge.layoutLines?.[0].start).toEqual(root.rectangle.rightCenter);
  expect(rightEdge.layoutLines?.at(-1)?.end).toEqual(right.rectangle.leftBottom);
  expect(fixed.layoutLines?.[0].start).toEqual(branch.rectangle.leftBottom);
  expect(fixed.layoutLines?.at(-1)?.end).toEqual(leaf.rectangle.rightBottom);
  expect(fixed.collisionBox.shapes).toEqual(fixed.layoutLines);

  for (const edge of [fixed, reference]) {
    expect(edge.sourceRectangleRate).toEqual(new Vector(0.99, 0.5));
    expect(edge.targetRectangleRate).toEqual(new Vector(0.01, 0.5));
    expect(edge.fixedEndpoints).toBe(true);
  }
  expect(reference.layoutLines).toBeUndefined();
  expect(reference.getNormalCurve().start).toEqual(right.rectangle.leftCenter);
  expect(reference.getNormalCurve().end).toEqual(leaf.rectangle.rightCenter);

  expect(project.autoLayout.cancelManagedDiagrams([leaf], "bilateralMindMap")).toBe(true);
  expect(leaf.fillColor).toEqual(Color.White);
  expect(leaf.hasMindMapUnderline).toBe(false);
  expect(fixed.layoutLines).toBeUndefined();
  expect(fixed.bodyLine.start).toEqual(branch.rectangle.rightCenter);

  project.historyManager.undo();
  const restored = project.stageManager.getLineEdges().find((edge) => edge.uuid === fixed.uuid);
  expect(restored?.layoutLines?.at(-1)?.end).toEqual(leaf.rectangle.rightBottom);
});

it("reorders mind map siblings and moves an entire branch across the root", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, right, left, first, second] = ["Root", "Right", "Left", "First", "Second"].map(
    (text) => new TextNode(project, { text }),
  );
  const nodes = [root, right, left, first, second];
  const edges = [lineEdge([root, right]), lineEdge([root, left]), lineEdge([right, first]), lineEdge([right, second])];
  project.stage.push(...nodes, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyManagedDiagram(nodes, "bilateralMindMap", root)).toBe(true);
  const mover = new EntityMoveManager(project);
  const dragTo = (node: TextNode, center: Vector) => {
    for (const item of nodes) item.isSelected = item === node;
    mover.dragSelectedEntities(center.subtract(node.rectangle.center), false);
    mover.finishDragging(() => {});
    project.historyManager.recordStep();
  };
  dragTo(second, first.rectangle.center);
  expect(second.rectangle.bottom).toBeLessThan(first.rectangle.top);

  dragTo(right, left.rectangle.center.add(new Vector(0, -100)));
  expect(right.rectangle.right).toBeLessThan(root.rectangle.left);
  expect(right.rectangle.bottom).toBeLessThan(left.rectangle.top);
  expect(first.rectangle.right).toBeLessThan(right.rectangle.left);
  expect(second.rectangle.bottom).toBeLessThan(first.rectangle.top);
  expect(edges[0].mindMapSide).toBe(Direction.Left);
  expect(edges[0].target).toBe(right);
  project.historyManager.undo();
  expect(project.stageManager.getLineEdges()[0].mindMapSide).toBe(Direction.Right);
  project.historyManager.redo();
  expect(project.stageManager.getLineEdges()[0].mindMapSide).toBe(Direction.Left);
});

it.each([false, true])("finds and switches the whole tree from a leaf (starts with fishbone: %s)", (fishboneFirst) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, branch, leaf, sibling, unrelated] = ["Root", "Branch", "Leaf", "Sibling", "Unrelated"].map(
    (text) => new TextNode(project, { text }),
  );
  unrelated.moveTo(new Vector(2000, 2000));
  const unrelatedLocation = unrelated.rectangle.location;
  const edges = [lineEdge([root, branch]), lineEdge([branch, leaf]), lineEdge([root, sibling])];
  const dashed = lineEdge([unrelated, leaf]);
  dashed.lineType = "dashed";
  project.stage.push(root, branch, leaf, sibling, unrelated, ...edges, dashed);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  leaf.isSelected = true;

  const layout = new LayoutManager(project);
  for (const fishbone of [fishboneFirst, !fishboneFirst]) {
    const kind = fishbone ? "fishbone" : "bilateralMindMap";
    expect(fishbone ? layout.layoutSelectedFishbone() : layout.layoutSelectedBilateralMindMap()).toBe(true);
    expect(fishbone ? layout.isSelectedFishbone() : layout.isSelectedBilateralMindMap()).toBe(true);
    expect(root.diagramLayout).toBe(kind);
    expect(leaf.diagramLayout).toBeUndefined();
    expect(edges.map((edge) => edge.graphLayout)).toEqual([kind, kind, kind]);
    expect(dashed.graphLayout).toBeUndefined();
    expect(unrelated.rectangle.location).toEqual(unrelatedLocation);
    expect(project.stageManager.getSelectedEntities()).toEqual([leaf]);
  }
});

it.each(["fishbone", "bilateralMindMap"] as const)("switches %s to free layout from a child selection", (kind) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const child = new TextNode(project, { text: "Child" });
  const edge = lineEdge([root, child]);
  project.stage.push(root, child, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyManagedDiagram([root, child], kind, root)).toBe(true);
  const location = child.rectangle.location;
  child.isSelected = true;
  expect(new LayoutManager(project).cancelSelectedDiagram(kind)).toBe(true);
  expect(root.diagramLayout).toBeUndefined();
  expect(edge.graphLayout).toBeUndefined();
  expect(edge.layoutLines).toBeUndefined();
  expect(edge.target).toBe(child);
  expect(child.rectangle.location).toEqual(location);
  const newLocation = new Vector(2100, 1600);
  child.moveTo(newLocation);
  project.historyManager.recordStep();
  expect(child.rectangle.location).toEqual(newLocation);
  project.historyManager.undo();
  project.historyManager.undo();
  expect(project.stageManager.getLineEdges()[0].graphLayout).toBe(kind);
});

it.each(["fishbone", "bilateralMindMap"] as const)("keeps nested %s layouts independent across group links", (kind) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, topic, leaf, tail] = ["Router", "Nested routes", "Children", "Guards"].map(
    (text) => new TextNode(project, { text }),
  );
  topic.moveTo(new Vector(300, 0));
  leaf.moveTo(new Vector(450, 100));
  tail.moveTo(new Vector(800, 0));
  const group = new Section(project, { children: [topic, leaf] });
  const outer = new Section(project, { children: [root, group, tail] });
  const incoming = lineEdge([root, topic]);
  incoming.mindMapSide = Direction.Left;
  const internal = lineEdge([topic, leaf]);
  const outgoing = lineEdge([leaf, tail]);
  project.stage.push(outer, group, root, topic, leaf, tail, incoming, internal, outgoing);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  const layout = new LayoutManager(project);
  const apply = () => (kind === "fishbone" ? layout.layoutSelectedFishbone() : layout.layoutSelectedBilateralMindMap());
  const isActive = () => (kind === "fishbone" ? layout.isSelectedFishbone() : layout.isSelectedBilateralMindMap());
  root.isSelected = true;
  expect(apply()).toBe(true);
  expect(incoming.layoutEndpoints).toEqual([root, group]);
  expect(outgoing.layoutEndpoints).toEqual([group, tail]);
  expect(project.autoLayout.getPreservedLayout(group)).toBe(kind);

  root.isSelected = false;
  topic.isSelected = true;
  expect(isActive()).toBe(false);
  expect(project.autoLayout.getPreservedLayout(topic)).toBeUndefined();
  expect(project.autoLayout.getPreservedLayout(leaf)).toBeUndefined();
  expect(layout.cancelSelectedDiagram(kind)).toBe(false);
  expect(internal.graphLayout).toBeUndefined();

  expect(apply()).toBe(true);
  expect(isActive()).toBe(true);
  expect(topic.diagramLayout).toBe(kind);
  expect(internal.graphLayout).toBe(kind);
  expect(root.diagramLayout).toBe(kind);
  if (kind === "bilateralMindMap") {
    expect(incoming.mindMapSide).toBe(Direction.Left);
    expect(new KeyboardOnlyTreeEngine(project).getNodePreDirection(topic)).toBe("right");
  }

  expect(layout.cancelSelectedDiagram(kind)).toBe(true);
  expect(isActive()).toBe(false);
  expect(internal.graphLayout).toBeUndefined();
  expect(incoming.graphLayout).toBe(kind);
  expect(outgoing.graphLayout).toBe(kind);
  expect(incoming.target).toBe(topic);
  expect(outgoing.source).toBe(leaf);
  expect(root.diagramLayout).toBe(kind);
});

it.each(["root", "leaf", "group"] as const)("reflows the outer fishbone for an inner %s", (selection) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, neighbor, opposite, topic, first, second, other, trailing] = [
    "Routing",
    "Core API",
    "Modes",
    "Nested routes",
    "Children",
    "Lazy loading",
    "Route parameters",
    "Guards",
  ].map((text) => new TextNode(project, { text }));
  const group = new Section(project, { text: "Nested routes", children: [topic, first, second] });
  const outerEdges = [neighbor, opposite, topic, other, trailing].map((node) => lineEdge([root, node]));
  const innerEdges = [lineEdge([topic, first]), lineEdge([topic, second])];
  project.stage.push(
    root,
    neighbor,
    opposite,
    topic,
    first,
    second,
    other,
    trailing,
    group,
    ...outerEdges,
    ...innerEdges,
  );
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  root.isSelected = true;
  const layout = new LayoutManager(project);
  expect(layout.layoutSelectedFishbone()).toBe(true);
  const originalRoot = root.rectangle.location;
  const originalGroup = group.rectangle.clone();
  const originalTrailing = trailing.rectangle.left;
  root.isSelected = false;
  ({ root: topic, leaf: first, group })[selection].isSelected = true;

  expect(layout.layoutSelectedBilateralMindMap()).toBe(true);
  expect(root.diagramLayout).toBe("fishbone");
  expect(topic.diagramLayout).toBe("bilateralMindMap");
  expect(project.autoLayout.isInFishboneDiagram(group)).toBe(true);
  expect(innerEdges.every((edge) => edge.graphLayout === "bilateralMindMap")).toBe(true);
  expect(outerEdges[2].layoutEndpoints).toEqual([root, group]);
  expect(outerEdges[2].target).toBe(topic);
  expect(group.rectangle.width).toBeGreaterThan(originalGroup.width);
  expect(group.rectangle.left).toBeGreaterThan(neighbor.rectangle.right);
  expect(trailing.rectangle.left).toBeGreaterThan(group.rectangle.right);
  expect(trailing.rectangle.left).toBeGreaterThan(originalTrailing);
  expect(root.rectangle.location).toEqual(originalRoot);

  const after = trailing.rectangle.left;
  first.setFontScaleLevel(6);
  project.historyManager.recordStep();
  expect(trailing.rectangle.left).toBeGreaterThan(after);
  expect(trailing.rectangle.left).toBeGreaterThan(group.rectangle.right);

  project.historyManager.undo();
  project.historyManager.undo();
  expect(project.stageManager.get(trailing.uuid)?.collisionBox.getRectangle().left).toBeCloseTo(originalTrailing);
  expect(
    project.stageManager.getLineEdges().find((edge) => edge.uuid === innerEdges[0].uuid)?.graphLayout,
  ).toBeUndefined();
  project.historyManager.redo();
  const restoredGroup = project.stageManager.get(group.uuid) as Section;
  const unrelated = new TextNode(project, { text: "Unconnected" });
  unrelated.moveTo(restoredGroup.rectangle.center);
  project.stage.push(unrelated);
  restoredGroup.children.push(unrelated);
  project.stageManager.updateReferences();
  restoredGroup.isSelected = true;
  expect(layout.isSelectedBilateralMindMap()).toBe(true);
  expect(layout.cancelSelectedDiagram("bilateralMindMap")).toBe(true);
  const restoredEdges = project.stageManager.getLineEdges();
  expect(restoredEdges.find((edge) => edge.uuid === outerEdges[2].uuid)?.graphLayout).toBe("fishbone");
  expect(restoredEdges.find((edge) => edge.uuid === innerEdges[0].uuid)?.graphLayout).toBeUndefined();
});

it("reflows fishbone edits in one undo step and frees a disconnected subtree", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  Object.assign(project, { camera: { location: new Vector(120, 80) } });
  Object.assign(project.syncAssociationManager, { syncFrom: vi.fn() });
  const root = new TextNode(project, { text: "Root" });
  const branch = new TextNode(project, { text: "Branch" });
  const child = new TextNode(project, { text: "Child" });
  const cut = lineEdge([root, branch]);
  project.stage.push(root, branch, child, cut, lineEdge([branch, child]));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;
  expect(new LayoutManager(project).layoutSelectedFishbone()).toBe(true);
  expect(root.diagramLayout).toBe("fishbone");
  expect(branch.diagramLayout).toBeUndefined();

  root.isSelected = false;
  branch.isSelected = true;
  const before = branch.rectangle.clone();
  branch.rename("A wider branch title for the fishbone diagram");
  const editCenter = branch.rectangle.center;
  project.historyManager.recordStep();
  expect(branch.rectangle.center).toEqual(editCenter);
  expect(child.rectangle.left).toBeGreaterThan(branch.rectangle.right);
  expect(project.camera.location).toEqual(new Vector(120, 80));

  project.historyManager.undo();
  const find = (uuid: string) => project.stageManager.getTextNodes().find((node) => node.uuid === uuid)!;
  expect(find(root.uuid).diagramLayout).toBe("fishbone");
  expect(find(branch.uuid).rectangle).toEqual(before);
  project.historyManager.redo();
  expect(find(branch.uuid).rectangle.center).toEqual(editCenter);

  const newLeaf = new TextNode(project, { text: "New child" });
  project.stageManager.add(newLeaf, true);
  expect(project.stageManager.connectEntity(find(branch.uuid), newLeaf)).toBe(true);
  expect(project.autoLayout.isInFishboneDiagram(newLeaf)).toBe(true);
  expect(newLeaf.rectangle.left).toBeGreaterThan(find(branch.uuid).rectangle.right);

  expect(
    project.stageManager.deleteEdge(project.stageManager.getLineEdges().find((edge) => edge.uuid === cut.uuid)!),
  ).toBe(true);
  expect(project.autoLayout.isInFishboneDiagram(find(branch.uuid))).toBe(false);
  expect(project.stageManager.getLineEdges().every((edge) => edge.graphLayout === undefined)).toBe(true);
  const childBefore = find(child.uuid).rectangle.location;
  find(branch.uuid).moveTo(new Vector(2000, 1500));
  project.historyManager.recordStep();
  expect(find(child.uuid).rectangle.location).toEqual(childBefore);
});

it.each([Direction.Right, Direction.Down])("preserves alternating sides while reordering the %s fishbone", (axis) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const first = new TextNode(project, { text: "First" });
  const accessory = new TextNode(project, { text: "Accessory" });
  const second = new TextNode(project, { text: "Second" });
  const third = new TextNode(project, { text: "Third" });
  const fourth = new TextNode(project, { text: "Fourth" });
  const group = new Section(project, { children: [first, accessory] });
  const port = axis === Direction.Right ? new Vector(0.99, 0.5) : new Vector(0.5, 0.99);
  const edges = [first, second, third, fourth].map(
    (target) => new LineEdge(project, { associationList: [root, target], sourceRectangleRate: port }),
  );
  project.stage.push(root, group, first, accessory, second, third, fourth, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyFishbone([root, first, second, third, fourth], root)).toBe(true);
  const rootLocation = root.rectangle.location;
  const relativeLocation = first.rectangle.location.subtract(group.rectangle.location);
  const mover = new EntityMoveManager(project);
  group.isSelected = true;
  mover.dragSelectedEntities(third.rectangle.center.subtract(group.rectangle.center), false);
  mover.finishDragging(() => {});
  project.historyManager.recordStep();

  const side = axis === Direction.Right ? "y" : "x";
  const spine = root.rectangle.center[side];
  expect(group.rectangle.center[side]).toBeLessThan(spine);
  expect(third.rectangle.center[side]).toBeLessThan(spine);
  expect(second.rectangle.center[side]).toBeGreaterThan(spine);
  expect(fourth.rectangle.center[side]).toBeGreaterThan(spine);
  expect(edges.map((edge) => edge.fishboneOrder)).toEqual([2, 1, 0, 3]);

  mover.dragSelectedEntities(fourth.rectangle.center.subtract(group.rectangle.center), false);
  mover.finishDragging(() => {});
  project.historyManager.recordStep();
  expect(group.rectangle.center[side]).toBeGreaterThan(spine);
  expect(fourth.rectangle.center[side]).toBeLessThan(spine);
  expect(second.rectangle.center[side]).toBeGreaterThan(spine);
  expect(third.rectangle.center[side]).toBeLessThan(spine);
  expect(edges.map((edge) => edge.fishboneOrder)).toEqual([3, 1, 0, 2]);
  expect(first.rectangle.location.subtract(group.rectangle.location)).toEqual(relativeLocation);
  expect(root.rectangle.location).toEqual(rootLocation);

  project.historyManager.undo();
  expect(project.stageManager.getLineEdges().map((edge) => edge.fishboneOrder)).toEqual([2, 1, 0, 3]);
  project.historyManager.undo();
  expect(project.stageManager.getLineEdges().every((edge) => edge.fishboneOrder === undefined)).toBe(true);
  project.historyManager.redo();
  project.historyManager.redo();
  expect(project.stageManager.getLineEdges().map((edge) => edge.fishboneOrder)).toEqual([3, 1, 0, 2]);
});

it("routes an outer fishbone to the visible group while keeping its nested target", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const member = new TextNode(project, { text: "Member" });
  const accessory = new TextNode(project, { text: "Accessory" });
  accessory.moveTo(new Vector(250, 120));
  const inner = new Section(project, { children: [member] });
  const group = new Section(project, { children: [inner, accessory] });
  const edge = new LineEdge(project, {
    associationList: [root, member],
    sourceRectangleRate: new Vector(0.5, 0.99),
  });
  project.stage.push(root, group, inner, member, accessory, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyFishbone([root, member], root)).toBe(true);

  const renderNormalState = vi.fn();
  const getNormalStageSvg = vi.fn();
  const getCuttingEffects = vi.fn();
  Object.assign(project, {
    renderer: { frameIndex: 0 },
    straightEdgeRenderer: { renderNormalState, getNormalStageSvg, getCuttingEffects },
  });
  const renderer = new EdgeRenderer(project);
  const lines = edge.fishboneLines!;
  expect(edge.target).toBe(member);
  expect(edge.layoutEndpoints).toEqual([root, group]);
  expect(lines[0].start).toEqual(root.rectangle.bottomCenter);
  expect(lines[0].end.x).toBe(root.rectangle.center.x);
  expect(lines.at(-1)!.end).toEqual(group.rectangle.rightCenter);
  const tap = lines[0].end;
  const cut = new Line(tap.add(new Vector(-10, -10)), tap.add(new Vector(10, -10)));
  expect(edge.collisionBox.isContainsPoint(lines.at(-1)!.midPoint())).toBe(true);
  expect(edge.collisionBox.isIntersectsWithLine(cut)).toBe(true);

  vi.spyOn(project.sectionMethods, "isSectionBigTitleActive").mockImplementation((section) => section === group);
  expect(project.sectionMethods.isAssociationCoveredByBigTitleSection(edge)).toBe(false);
  expect(project.stageManager.isAssociationOnLocation(lines.at(-1)!.midPoint())).toBe(true);
  renderer.renderLineEdge(edge);
  renderer.getEdgeSvg(edge);
  renderer.getCuttingEffects(edge);
  for (const method of [renderNormalState, getNormalStageSvg, getCuttingEffects]) {
    expect(method).toHaveBeenCalledExactlyOnceWith(edge, lines);
  }

  const previousBox = edge.collisionBox;
  const previousBodyLine = edge.bodyLine;
  accessory.moveTo(accessory.rectangle.location.add(new Vector(0, 120)));
  expect(edge.bodyLine).toBe(previousBodyLine);
  expect(edge.collisionBox).not.toBe(previousBox);
  expect(edge.fishboneLines!.at(-1)!.end).toEqual(group.rectangle.rightCenter);

  group.isCollapsed = true;
  project.stageManager.updateReferences();
  expect(member.isHiddenBySectionCollapse).toBe(true);
  expect(renderer.getEdgeView(edge)).toBe(edge);
  const endpoint = edge.fishboneLines!.at(-1)!.end;
  expect(endpoint).toEqual(group.collisionBox.getRectangle().rightCenter);
});

it.each(["left", "right", "group", "hollow triangle"])("renders a complete fishbone arrow at %s", (targetType) => {
  const project = createProjectWithHistory();
  const source = new TextNode(project, { text: "Root" });
  source.setFontScaleLevel(2);
  const target = new TextNode(project, { text: "Topic" });
  target.moveTo(new Vector(targetType === "left" ? -500 : 500, 100));
  const group = targetType === "group" ? new Section(project, { children: [target] }) : undefined;
  const hollow = targetType === "hollow triangle";
  const edge = new LineEdge(project, {
    associationList: [source, target],
    graphLayout: "fishbone",
    fishboneRoute: "twig",
    fishboneDirection: targetType === "left" ? Direction.Left : Direction.Right,
    arrowType: hollow ? "hollow-triangle" : "default",
  });
  project.stage.push(source, target, edge);
  if (group) project.stage.push(group);
  project.stageManager.updateReferences();

  const drawArrow = vi.fn();
  const drawLine = vi.fn();
  Object.assign(project, {
    renderer: { transformWorld2View: (point: Vector) => point },
    camera: { currentScale: 1 },
    controller: { cutting: { warningAssociations: [] } },
    controllerUtils: { positionEdgeEditor: () => false },
    mouseInteraction: { hoverEdges: [] },
    stageStyleManager: { currentStyle: { StageObjectBorder: Color.Black, Background: Color.White } },
    shapeRenderer: { renderPolygonAndFill: drawArrow },
    curveRenderer: { renderSolidLine: drawLine },
  });
  project.straightEdgeRenderer = new StraightEdgeRenderer(project);
  project.edgeRenderer = new EdgeRenderer(project);
  project.edgeRenderer.renderLineEdge(edge);

  const last = edge.layoutLines!.at(-1)!;
  const direction = last.direction().normalize();
  const tip = group ? last.end : last.end.subtract(direction.multiply(edge.edgeWidth / 2));
  expect(drawArrow).toHaveBeenCalledOnce();
  expect(drawArrow.mock.calls[0][0][0]).toEqual(tip);
  expect(drawArrow.mock.calls[0][3]).toEqual(edge.edgeWidth);
  const shaftEnd = hollow ? tip.subtract(direction.multiply(1.8 * (8 * edge.edgeWidth))) : tip;
  expect(drawLine.mock.calls.at(-1)?.[1]).toEqual(shaftEnd);
});

it("reorders siblings within a fishbone branch toward or away from the spine", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, branch, first, second] = ["Root", "Branch", "First", "Second"].map(
    (text) => new TextNode(project, { text }),
  );
  const edges = [lineEdge([root, branch]), lineEdge([branch, first]), lineEdge([branch, second])];
  project.stage.push(root, branch, first, second, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyFishbone([root, branch, first, second], root)).toBe(true);
  const mover = new EntityMoveManager(project);
  second.isSelected = true;
  mover.dragSelectedEntities(first.rectangle.center.subtract(second.rectangle.center), false);
  mover.finishDragging(() => {});
  project.historyManager.recordStep();
  expect(first.rectangle.center.y).toBeLessThan(second.rectangle.center.y);
  expect(edges.map((edge) => edge.fishboneOrder)).toEqual([undefined, 1, 0]);
  expect(edges[2].source).toBe(branch);

  const location = second.rectangle.location;
  mover.dragSelectedEntities(new Vector(200, 0), false);
  mover.finishDragging(() => {});
  expect(second.rectangle.location).toEqual(location);
  expect(edges[2].fishboneOrder).toBe(0);

  root.increaseFontSize();
  project.historyManager.recordStep();
  expect(first.rectangle.center.y).toBeLessThan(second.rectangle.center.y);
});

it("moves the whole fishbone when an external node hits one of its branches", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const branch = new TextNode(project, { text: "Branch" });
  const child = new TextNode(project, { text: "Child" });
  const other = new TextNode(project, { text: "Other" });
  other.moveTo(new Vector(-500, -500));
  project.stage.push(root, branch, child, other, lineEdge([root, branch]), lineEdge([branch, child]));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  expect(project.autoLayout.applyFishbone([root, branch, child], root)).toBe(true);
  const members = [root, branch, child];
  const before = members.map((node) => node.rectangle.location.clone());

  const previous = Settings.isEnableEntityCollision;
  Settings.isEnableEntityCollision = true;
  try {
    other.move(child.rectangle.location.subtract(other.rectangle.location));
    project.historyManager.recordStep();
  } finally {
    Settings.isEnableEntityCollision = previous;
  }
  const shift = root.rectangle.location.subtract(before[0]);
  expect(shift.isZero()).toBe(false);
  for (const [index, node] of members.entries()) {
    expect(node.rectangle.location.subtract(before[index])).toEqual(shift);
    expect(node.rectangle.isCollideWith(other.rectangle)).toBe(false);
  }
});

it("alternates a vertical spine and fits parallel horizontal fishbones beside it", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const [root, left, right, last, leftA, leftB, rightA, rightB] = [
    "Root",
    "Left",
    "Right",
    "Last",
    "Left A",
    "Left B",
    "Right A",
    "Right B",
  ].map((text) => new TextNode(project, { text }));
  const connect = (source: TextNode, target: TextNode, sourceRectangleRate: Vector) =>
    new LineEdge(project, { associationList: [source, target], sourceRectangleRate });
  const down = new Vector(0.5, 0.99);
  const horizontal = new Vector(0.99, 0.5);
  const spine = [connect(root, left, down), connect(root, right, down), connect(root, last, down)];
  const horizontalSpines = [
    connect(left, leftA, horizontal),
    connect(left, leftB, horizontal),
    connect(right, rightA, horizontal),
    connect(right, rightB, horizontal),
  ];
  const nodes = [root, left, right, last, leftA, leftB, rightA, rightB];
  project.stage.push(...nodes, ...spine, ...horizontalSpines);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  expect(project.autoLayout.applyFishbone(nodes, root)).toBe(true);
  expect(left.rectangle.right).toBeLessThan(root.rectangle.center.x);
  expect(right.rectangle.left).toBeGreaterThan(root.rectangle.center.x);
  expect(last.rectangle.right).toBeLessThan(root.rectangle.center.x);
  expect(leftA.rectangle.right).toBeLessThan(left.rectangle.left);
  expect(rightA.rectangle.left).toBeGreaterThan(right.rectangle.right);
  for (const edge of spine) {
    const [trunk] = edge.fishboneLines!;
    expect(trunk.start).toEqual(root.rectangle.bottomCenter);
    expect(trunk.end.x).toBe(trunk.start.x);
  }
  for (const edge of horizontalSpines) {
    const [trunk] = edge.fishboneLines!;
    expect(trunk.end.y).toBe(trunk.start.y);
  }
  for (const [index, node] of nodes.entries()) {
    expect(nodes.slice(index + 1).some((other) => node.rectangle.isCollideWith(other.rectangle))).toBe(false);
  }

  const next = new TextNode(project, { text: "Next" });
  next.moveTo(new Vector(root.rectangle.left, last.rectangle.bottom + 150));
  const nextEdge = connect(root, next, down);
  project.stage.push(next, nextEdge);
  project.stageManager.updateReferences();
  project.historyManager.recordStep();
  expect(next.diagramLayout).toBeUndefined();
  expect(next.rectangle.left).toBeGreaterThan(root.rectangle.center.x);
  expect(nextEdge.fishboneDirection).toBe(Direction.Down);
  expect(horizontalSpines[0].fishboneDirection).toBe(Direction.Left);
});

it.each(["fishbone", "bilateralMindMap"] as const)("tightens %s spacing when the node fonts shrink", (kind) => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const nodes = ["Root", "Branch", "First", "Second"].map((text) => new TextNode(project, { text }));
  const [root, branch, first, second] = nodes;
  const edges = [
    [root, branch],
    [branch, first],
    [branch, second],
  ].map((associationList) => new LineEdge(project, { associationList, arrowType: "hollow-triangle" }));
  project.stage.push(...nodes, ...edges);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;
  const layout = new LayoutManager(project);
  expect(kind === "fishbone" ? layout.layoutSelectedFishbone() : layout.layoutSelectedBilateralMindMap()).toBe(true);

  const gaps = () => [
    kind === "fishbone"
      ? root.rectangle.center.y - branch.rectangle.bottom
      : branch.rectangle.left - root.rectangle.right,
    first.rectangle.left - branch.rectangle.right,
    Math.max(first.rectangle.top, second.rectangle.top) - Math.min(first.rectangle.bottom, second.rectangle.bottom),
  ];
  const before = gaps();
  root.isSelected = false;
  branch.isSelected = first.isSelected = second.isSelected = true;
  layout.resizeSelectedNodes(false);
  layout.resizeSelectedNodes(false);

  expect(gaps()[1]).toBeLessThan(before[1]);
  expect(gaps()[2]).toBeLessThan(before[2]);
  root.isSelected = true;
  branch.isSelected = first.isSelected = second.isSelected = false;
  layout.resizeSelectedNodes(false);
  layout.resizeSelectedNodes(false);

  gaps().forEach((gap, index) => {
    if (kind === "fishbone") expect(gap).toBeLessThan(before[index] / 2);
    else expect(gap).toBeCloseTo(before[index] / 2);
  });
  for (const edge of edges) {
    const end = edge.layoutLines!.at(-1)!;
    expect(end.length()).toBeGreaterThan(8 * 1.8 * edge.edgeWidth);
    if (edge.fishboneRoute !== "spine") expect(end.end.x).toBeGreaterThan(end.start.x);
  }
});

it("compacts small fishbone branches around a larger head", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "导航守卫" });
  const branches = ["全局守卫", "路由独享守卫", "组件内守卫", "返回值语义", "典型场景"].map(
    (text) => new TextNode(project, { text }),
  );
  const [branch] = branches;
  const leaves = ["beforeEach", "beforeResolve", "afterEach"].map((text) => new TextNode(project, { text }));
  const spines = branches.map((target) => LineEdge.fromTwoEntity(project, root, target));
  const ribs = leaves.map((target) => LineEdge.fromTwoEntity(project, branch, target));
  const nodes = [root, ...branches, ...leaves];
  project.stage.push(...nodes, ...spines, ...ribs);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;
  expect(new LayoutManager(project).layoutSelectedFishbone()).toBe(true);

  const branchGap = () => spines[0].fishboneLines!.at(-1)!.length();
  const columnGap = () => leaves[0].rectangle.left - branch.rectangle.right;
  const rowGap = () => leaves[0].rectangle.top - leaves[1].rectangle.bottom;
  const [initialBranch, initialColumn, initialRow] = [branchGap(), columnGap(), rowGap()];
  for (const node of [...branches, ...leaves]) node.setFontScaleLevel(-6);
  project.historyManager.recordStep();

  expect(branchGap()).toBeLessThan(initialBranch * 0.6);
  expect(branchGap()).toBeGreaterThan(8.5 * spines[0].edgeWidth);
  expect(columnGap()).toBeLessThan(initialColumn / 4);
  expect(rowGap()).toBeLessThan(initialRow / 4);
  for (const rib of ribs) {
    const [, bend, end] = rib.fishboneLines!;
    expect(bend.end.x - bend.start.x).toBeLessThan(6);
    expect(end.end.x - end.start.x).toBeGreaterThan(8.5 * rib.edgeWidth);
  }
  for (const [index, node] of nodes.entries()) {
    expect(nodes.slice(index + 1).some((other) => node.rectangle.isCollideWith(other.rectangle))).toBe(false);
  }
});

it.each([new Vector(0.99, 0.5), new Vector(0.5, 0.99)])(
  "keeps room for fishbone arrow shafts when the root font grows (port %s)",
  (sourceRectangleRate) => {
    const project = createProjectWithHistory();
    project.autoLayout = new AutoLayout(project);
    const root = new TextNode(project, { text: "应用规模化" });
    const branches = [new TextNode(project, { text: "测试" }), new TextNode(project, { text: "性能优化" })];
    const edges = branches.map(
      (target) =>
        new LineEdge(project, { associationList: [root, target], sourceRectangleRate, arrowType: "hollow-triangle" }),
    );
    project.stage.push(root, ...branches, ...edges);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    root.isSelected = true;
    const layout = new LayoutManager(project);
    expect(layout.layoutSelectedFishbone()).toBe(true);

    const shaftLength = (edge: LineEdge) => edge.fishboneLines!.at(-1)!.length() - 1.8 * 8 * edge.edgeWidth;
    const before = edges.map(shaftLength);
    const rootCenter = root.rectangle.center;
    for (let i = 0; i < 4; i++) layout.resizeSelectedNodes(true);

    expect(root.rectangle.center).toEqual(rootCenter);
    expect(edges[0].edgeWidth).toBeGreaterThan(2);
    for (const [index, edge] of edges.entries()) {
      expect(shaftLength(edge)).toBeGreaterThanOrEqual(before[index]);
    }
  },
);

it.each([false, true])("adjusts selected fonts with spacing=%s and undoes the change in one step", (withSpacing) => {
  const project = createProjectWithHistory();
  const left = new TextNode(project, { text: "Left" });
  const right = new TextNode(project, { text: "Right" });
  const untouched = new TextNode(project, { text: "Untouched" });
  right.moveTo(new Vector(240, 0));
  untouched.moveTo(new Vector(480, 0));
  left.isSelected = right.isSelected = true;
  project.stage.push(left, right, untouched);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const layout = new LayoutManager(project);
  const baseline = project.stageManager.getTextNodes().map((node) => node.rectangle.clone());
  const font = left.getFontSize();
  const spacing = () => right.rectangle.center.x - left.rectangle.center.x;
  const originalSpacing = spacing();
  const originalGap = right.rectangle.left - left.rectangle.right;

  layout.resizeSelectedNodes(true, withSpacing);
  expect(left.getFontSize()).toBeGreaterThan(font);
  expect(right.getFontSize()).toBe(left.getFontSize());
  expect(untouched.getFontSize()).toBe(font);
  expect(untouched.rectangle).toEqual(baseline[2]);
  expect(spacing()).toBeCloseTo(originalSpacing * (withSpacing ? Math.SQRT2 : 1));
  if (withSpacing) expect(right.rectangle.left - left.rectangle.right).toBeGreaterThan(originalGap);

  project.historyManager.undo();
  expect(project.stageManager.getTextNodes().map((node) => node.rectangle)).toEqual(baseline);
  expect(project.stageManager.getTextNodes().map((node) => node.getFontSize())).toEqual([font, font, font]);
  expect(project.historyManager.canUndo).toBe(false);
});

it.each([
  { increase: true, withSpacing: false },
  { increase: false, withSpacing: false },
  { increase: true, withSpacing: true },
  { increase: false, withSpacing: true },
])("resizes links and images (increase=$increase, spacing=$withSpacing)", async ({ increase, withSpacing }) => {
  const project = createProjectWithHistory();
  project.attachments = new Map([["image", new Blob(["image"])]]);
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(async () => ({ width: 160, height: 80, close: vi.fn() })),
  );
  try {
    const link = new UrlNode(project, { title: "Reference", url: "https://example.com" });
    const image = await new Promise<ImageNode>((ready) => {
      const node = new ImageNode(project, { attachmentId: "image" }, false, () => ready(node));
    });
    image.moveTo(new Vector(400, 0));
    link.isSelected = image.isSelected = true;
    project.stage.push(link, image);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    const layout = new LayoutManager(project);
    const before = [link.rectangle.clone(), image.rectangle.clone()];
    const spacing = () => image.rectangle.center.x - link.rectangle.center.x;
    const originalSpacing = spacing();
    const factor = increase ? Math.SQRT2 : 1 / Math.SQRT2;

    expect(layout.hasSelectedResizableNodes()).toBe(true);
    layout.resizeSelectedNodes(increase, withSpacing);

    expect(link.titleSize).toBeCloseTo(UrlNode.titleSize * factor);
    expect(link.rectangle.height).toBeCloseTo(before[0].height * factor);
    expect(image.rectangle.width).toBeCloseTo(before[1].width * factor);
    expect(image.rectangle.height).toBeCloseTo(before[1].height * factor);
    expect(spacing()).toBeCloseTo(originalSpacing * (withSpacing ? factor : 1));

    project.historyManager.undo();
    expect(project.stageManager.getUrlNodes()[0].fontScaleLevel).toBe(0);
    const restoredImage = project.stageManager.getEntities().find((node) => node instanceof ImageNode)!;
    expect(restoredImage.scale).toBe(1);
    expect(restoredImage.rectangle).toEqual(before[1]);
    expect(project.historyManager.canUndo).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("decreases font and spacing together", () => {
  const project = createProjectWithHistory();
  const left = new TextNode(project, { text: "Left" });
  const right = new TextNode(project, { text: "Right" });
  right.moveTo(new Vector(240, 0));
  left.isSelected = right.isSelected = true;
  project.stage.push(left, right);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const originalGap = right.rectangle.left - left.rectangle.right;
  const font = left.getFontSize();

  new LayoutManager(project).resizeSelectedNodes(false, true);

  expect(left.getFontSize()).toBeLessThan(font);
  expect(right.getFontSize()).toBe(left.getFontSize());
  expect(right.rectangle.left - left.rectangle.right).toBeLessThan(originalGap);
  expect(right.rectangle.left - left.rectangle.right).toBeGreaterThanOrEqual(12);
});

it.each([false, true])("scales distances inside and across nested groups (increase=%s)", (increase) => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  const branch = new TextNode(project, { text: "Branch" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const untouched = new TextNode(project, { text: "Unselected" });
  for (const [node, x, y] of [
    [root, 0, 0],
    [branch, 240, -100],
    [leaf, 520, 60],
    [untouched, 720, 320],
  ] as const) {
    node.setFontScaleLevel(0);
    node.moveTo(new Vector(x, y));
  }
  const inner = new Section(project, { text: "Inner", children: [leaf, untouched] });
  const outer = new Section(project, { text: "Outer", children: [branch, inner] });
  const nodes = [root, branch, leaf];
  for (const node of [...nodes, inner, outer]) node.isSelected = true;
  project.stage.push(...nodes, untouched, inner, outer, lineEdge([root, branch]), lineEdge([branch, leaf]));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const centers = nodes.map((node) => node.rectangle.center);
  const untouchedBefore = untouched.rectangle.clone();
  const originalGaps = [branch.rectangle.left - root.rectangle.right, leaf.rectangle.left - branch.rectangle.right];

  new LayoutManager(project).resizeSelectedNodes(increase, true);

  const factor = increase ? Math.SQRT2 : 1 / Math.SQRT2;
  for (let index = 1; index < nodes.length; index++) {
    const expected = centers[index].subtract(centers[index - 1]).multiply(factor);
    const actual = nodes[index].rectangle.center.subtract(nodes[index - 1].rectangle.center);
    expect(actual.x).toBeCloseTo(expected.x);
    expect(actual.y).toBeCloseTo(expected.y);
  }
  if (!increase) {
    expect(branch.rectangle.left - root.rectangle.right).toBeLessThan(originalGaps[0]);
    expect(leaf.rectangle.left - branch.rectangle.right).toBeLessThan(originalGaps[1]);
  }
  expect(nodes.map((node) => node.fontScaleLevel)).toEqual(nodes.map(() => (increase ? 1 : -1)));
  expect(untouched.rectangle).toEqual(untouchedBefore);
  expect(leaf.rectangle.isAbsoluteIn(inner.rectangle)).toBe(true);
  expect(inner.rectangle.isAbsoluteIn(outer.rectangle)).toBe(true);

  project.historyManager.undo();
  expect(nodes.map(({ uuid }) => project.stageManager.getTextNodeByUUID(uuid)?.fontScaleLevel)).toEqual([0, 0, 0]);
  expect(project.historyManager.canUndo).toBe(false);
});

it.each([
  { fontLevel: -3, multiple: false },
  { fontLevel: 0, multiple: true },
])("uses the right-drag source font level $fontLevel (multiple=$multiple)", async ({ fontLevel, multiple }) => {
  const project = createProjectWithHistory();
  Object.assign(project, {
    nodeAdder: new NodeAdder(project),
    camera: { currentScale: 0.25 },
    controller: { setCursorName: vi.fn() },
    controllerUtils: { textNodeInEditModeByUUID: vi.fn() },
    renderer: { transformView2World: (location: Vector) => location },
    edgeRenderer: { getConnectedEffects: () => [] },
    stageStyleManager: { currentStyle: { effects: { successShadow: Color.White } } },
  });
  const source = new TextNode(project, { text: "New group", fontScaleLevel: fontLevel });
  const other = new TextNode(project, { text: "Other", fontScaleLevel: 2 });
  other.moveTo(new Vector(0, 150));
  source.isSelected = true;
  other.isSelected = multiple;
  project.stage.push(other, source);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  const previousScaling = Settings.newNodeScaleByCamera;
  const previousOffset = Settings.newNodeScaleByCameraOffset;
  Settings.newNodeScaleByCamera = true;
  Settings.newNodeScaleByCameraOffset = 0;
  vi.stubGlobal("window", new EventTarget());
  const connection = new ControllerNodeConnectionClass(project);
  try {
    const mouse = ({ x, y }: Vector) => ({ button: 2, clientX: x, clientY: y }) as MouseEvent;
    const release = new Vector(400, 200);
    connection.mousedown(mouse(source.rectangle.center));
    connection.mouseup(mouse(release));

    await vi.waitFor(() => expect(project.controllerUtils.textNodeInEditModeByUUID).toHaveBeenCalledOnce());
    const created = project.stageManager.getTextNodes().at(-1)!;
    expect(created.getFontSize()).toBe(source.getFontSize());
    expect(created.rectangle.size).toEqual(source.rectangle.size);
    expect(created.rectangle.center).toEqual(release);
    expect(project.graphMethods.getEdgesBetween(source, created)).toHaveLength(1);
    expect(project.graphMethods.getEdgesBetween(other, created)).toHaveLength(multiple ? 1 : 0);
  } finally {
    connection.dispose();
    vi.unstubAllGlobals();
    Settings.newNodeScaleByCamera = previousScaling;
    Settings.newNodeScaleByCameraOffset = previousOffset;
  }
});

it.each([
  { button: 2, gesture: "right drag" },
  { button: 0, gesture: "left click in connection mode" },
])("connects the selected nodes to the release target on $gesture", ({ button }) => {
  const project = createProjectWithHistory();
  Object.assign(project, {
    controller: { setCursorName: vi.fn(), pressingKeySet: new Set<string>() },
    renderer: { transformView2World: (location: Vector) => location },
    edgeRenderer: { getConnectedEffects: () => [] },
    stageStyleManager: { currentStyle: { effects: { successShadow: Color.White } } },
  });
  const [source, peer, target] = ["Source", "Peer", "Target"].map((text) => new TextNode(project, { text }));
  peer.moveTo(new Vector(0, 150));
  target.moveTo(new Vector(200, 0));
  source.isSelected = peer.isSelected = true;
  project.stage.push(source, peer, target);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  vi.stubGlobal("window", new EventTarget());
  const connection = new ControllerNodeConnectionClass(project);
  const mouse = ({ x, y }: Vector) => ({ button, clientX: x, clientY: y }) as MouseEvent;
  const previousMode = Settings.mouseLeftMode;
  const previousClickConnect = Settings.enableRightClickConnect;
  const previousEdgeType = Settings.rightClickConnectEdgeType;
  try {
    Settings.mouseLeftMode = "connectAndCut";
    Settings.enableRightClickConnect = true;
    Settings.rightClickConnectEdgeType = "normal";
    connection.mousedown(mouse(button === 2 ? source.rectangle.center : target.rectangle.center));
    expect(connection.isUsing).toBe(true);
    connection.mouseup(mouse(target.rectangle.center));
    expect(project.graphMethods.getEdgesBetween(source, target)).toHaveLength(1);
    expect(project.graphMethods.getEdgesBetween(peer, target)).toHaveLength(1);
    expect(connection.isUsing).toBe(false);
  } finally {
    Settings.mouseLeftMode = previousMode;
    Settings.enableRightClickConnect = previousClickConnect;
    Settings.rightClickConnectEdgeType = previousEdgeType;
    connection.dispose();
    vi.unstubAllGlobals();
  }
});

it("leaves existing nodes and groups intact during expansion, and groups branches on explicit formatting", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  project.stageManager.add(root);
  project.historyManager = new HistoryManager(project);

  const descendants = project.autoLayout.growMindMap(
    root,
    Array.from({ length: 5 }, (_, index) => ({
      text: `Node ${index}`,
      parentIndex: index > 0 ? index - 1 : undefined,
    })),
  );
  expect(project.stageManager.getSections()).toHaveLength(0);
  project.historyManager.recordStep();

  descendants[2].setFontScaleLevel(3);
  root.isSelected = true;
  const originalBounds = [root, ...descendants].map((node) => node.rectangle.clone());
  const originalFontLevels = [root, ...descendants].map((node) => node.fontScaleLevel);
  project.camera = { currentScale: 0.28, targetScale: 0.32, location: new Vector(120, 75) } as Project["camera"];
  const originalView = { ...project.camera };
  const importer = new TreeImporter(project);
  expect(importer.importFromNode(descendants.at(-1)!.uuid, "Next\n  Last", 2)).toEqual({ success: true, nodeCount: 2 });
  const nodes = project.stageManager.getTextNodes();
  expect(nodes.slice(0, 6).map((node) => node.rectangle)).toEqual(originalBounds);
  expect(nodes.slice(0, 6).map((node) => node.fontScaleLevel)).toEqual(originalFontLevels);
  expect(project.camera).toEqual(originalView);
  expect(project.stageManager.getSelectedEntities()).toEqual([root]);
  expect(project.stageManager.getSections()).toHaveLength(0);
  expect(nodes.slice(-2).map((node) => node.fontScaleLevel)).toEqual([-2, -2]);
  project.historyManager.recordStep();

  project.autoLayout.formatMindMap(nodes);
  const [outer] = project.stageManager.getRootSections();
  const inner = descendants[0].parentSection!;
  expect(outer.children[0]).toBe(root);
  expect(inner.parentSection).toBe(outer);
  expect(outer.mindMapBranch).toBe(true);
  expect(inner.mindMapBranch).toBe(true);
  expect(root.rectangle.isCollideWith(inner.rectangle)).toBe(false);
  expect(project.stageManager.getSections()).toHaveLength(2);
  expect(descendants[1].getFontSize()).toBeLessThan(descendants[0].getFontSize());
  expect(descendants[0].getFontSize()).toBeLessThan(root.getFontSize());
  project.historyManager.undo();
  expect(project.stageManager.getSections()).toHaveLength(0);
  project.historyManager.redo();
  expect(project.stageManager.getRootSections()[0].mindMapBranch).toBe(true);
});

it.each([
  { groupedNode: "root", withNote: false },
  { groupedNode: "branch", withNote: false },
  { groupedNode: "root", withNote: true },
  { groupedNode: "branch", withNote: true },
])("reuses a manual group for the $groupedNode with note=$withNote", ({ groupedNode, withNote }) => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const branch = new TextNode(project, { text: "Branch" });
  branch.moveTo(new Vector(500, 0));
  const leaves = Array.from({ length: 6 }, (_, index) => {
    const leaf = new TextNode(project, { text: `Leaf ${index}` });
    leaf.moveTo(new Vector(1000, index * 100));
    return leaf;
  });
  const nodes = [root, branch, ...leaves];
  const members = groupedNode === "root" ? [...leaves, branch, root] : [...leaves, branch];
  const note = new TextNode(project, { text: "注释" });
  if (withNote) {
    note.moveTo(new Vector(800, 800));
    members.push(note);
  }
  const manual = new Section(project, { text: "手动命名的分组", children: members });
  const links = [
    new LineEdge(project, { associationList: [root, branch] }),
    ...leaves.map((leaf) => new LineEdge(project, { associationList: [branch, leaf] })),
  ];
  project.stage.push(...nodes, ...(withNote ? [note] : []), manual, ...links);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  for (let attempt = 0; attempt < 2; attempt++) {
    expect(layout.formatMindMap(nodes)).toBe(true);
    const sections = project.stageManager.getSections();
    expect(sections).toHaveLength(2);
    const automatic = sections.find((section) => section.mindMapBranch)!;
    const outer = groupedNode === "root" ? manual : automatic;
    const inner = groupedNode === "branch" ? manual : automatic;
    expect(root.parentSection?.uuid).toBe(outer.uuid);
    expect(inner.parentSection?.uuid).toBe(outer.uuid);
    expect(branch.parentSection?.uuid).toBe(inner.uuid);
    expect(leaves.map((leaf) => leaf.parentSection?.uuid)).toEqual(leaves.map(() => inner.uuid));
    if (withNote) expect(note.parentSection).toBe(manual);
    expect(manual.text).toBe("手动命名的分组");
    expect(manual.mindMapBranch).toBeUndefined();
  }
});

it("fits deep automatic groups from the inside out and avoids an untouched sibling group", () => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const obstacle = new TextNode(project, { text: "A nearby group that extends across the new branch" });
  const outside = new TextNode(project, { text: "Outside" });
  leaf.moveTo(new Vector(85, 0));
  obstacle.moveTo(new Vector(260, 0));
  outside.moveTo(new Vector(3000, 0));
  const inner = new Section(project, { children: [root, leaf], mindMapBranch: true });
  const sibling = new Section(project, { children: [obstacle] });
  const middle = new Section(project, { children: [inner, sibling], mindMapBranch: true });
  const outer = new Section(project, { children: [middle], mindMapBranch: true });
  project.stage.push(root, leaf, obstacle, outside, inner, sibling, middle, outer, lineEdge([root, leaf]));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const siblingLocation = sibling.rectangle.location;
  expect(inner.rectangle.isCollideWith(sibling.rectangle)).toBe(false);

  expect(layout.formatMindMap([inner, outside])).toBe(true);

  expect(leaf.rectangle.left - root.rectangle.right).toBeCloseTo(315);
  expect(inner.rectangle.right - leaf.rectangle.right).toBeCloseTo(18);
  expect(middle.rectangle.right - Math.max(inner.rectangle.right, sibling.rectangle.right)).toBeCloseTo(26);
  expect(outer.rectangle.right - middle.rectangle.right).toBeCloseTo(36);
  expect(sibling.rectangle.right - obstacle.rectangle.right).toBeCloseTo(36);
  expect(sibling.rectangle.location).toEqual(siblingLocation);
  expect(inner.rectangle.expandFromCenter(Section.outerMargin).isCollideWith(sibling.rectangle)).toBe(false);
  for (const group of [inner, middle, outer]) {
    expect(group.children.every((child) => child.collisionBox.getRectangle().isAbsoluteIn(group.rectangle))).toBe(true);
  }
});

it.each([
  [false, 1],
  [false, -1],
  [true, 1],
  [true, -1],
] as const)("grows larger groups farther out (vertical=%s, sign=%s)", (vertical, sign) => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const at = (depth: number, across: number) =>
    vertical ? new Vector(across, sign * depth) : new Vector(sign * depth, across);
  const groups = [
    [85, 25],
    [100, 20],
    [90, 35],
    [290, 105],
    [680, 520],
  ].map(([depth, across], index) => {
    const branch = new TextNode(project, { text: "Branch" });
    const leaf = new TextNode(project, { text: "Leaf" });
    const start = (index - 2) * 230;
    branch.moveTo(at(1200, start));
    leaf.moveTo(at(1200 + depth, start + across));
    const group = new Section(project, { children: [branch, leaf] });
    project.stage.push(branch, leaf, group, lineEdge([root, branch]), lineEdge([branch, leaf]));
    return { group, branch, leaf, offset: leaf.rectangle.location.subtract(branch.rectangle.location) };
  });
  project.stage.push(root);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  const selected = [root, ...groups.map(({ group }) => group)];
  expect(layout.formatMindMap(selected)).toBe(true);

  const bounds = groups.map(({ group }) => group.rectangle);
  const nearEdge = (r: Rectangle) => (vertical ? (sign > 0 ? r.top : -r.bottom) : sign > 0 ? r.left : -r.right);
  const farEdge = (r: Rectangle) => (vertical ? (sign > 0 ? r.bottom : -r.top) : sign > 0 ? r.right : -r.left);
  const crossSize = (r: Rectangle) => (vertical ? r.width : r.height);
  const small = bounds.slice(0, 3);
  for (const rect of small) expect(nearEdge(rect) - farEdge(root.rectangle)).toBeCloseTo(vertical ? 255 : 315);
  expect(nearEdge(bounds[3])).toBeGreaterThan(Math.max(...small.map(farEdge)));
  expect(nearEdge(bounds[4])).toBeGreaterThan(farEdge(bounds[3]));
  expect(crossSize(Rectangle.getBoundingRectangle(bounds))).toBeLessThan(
    bounds.reduce((sum, rect) => sum + crossSize(rect), 0),
  );
  bounds.forEach((rect, index) => {
    expect(bounds.slice(index + 1).some((other) => rect.isCollideWith(other))).toBe(false);
    const { branch, leaf, offset } = groups[index];
    expect(leaf.rectangle.location.subtract(branch.rectangle.location)).toEqual(offset);
  });
  expect(root.rectangle.location).toEqual(Vector.getZero());

  expect(layout.formatMindMap(selected)).toBe(true);
  expect(groups.map(({ group }) => group.rectangle.location)).toEqual(bounds.map((rect) => rect.location));
});

it("compacts a focused tree with nested automatic groups of different sizes", () => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  project.stage.push(root);
  const branches = [6, 6, 18, 6].map((leafCount, index) => {
    const branch = new TextNode(project, { text: `Branch ${index}` });
    const y = (index - 2) * 360;
    branch.moveTo(new Vector(1800, y));
    project.stage.push(branch, lineEdge([root, branch]));
    for (let index = 0; index < leafCount; index++) {
      const leaf = new TextNode(project, { text: "Leaf" });
      leaf.moveTo(new Vector(2400, y + (index - leafCount / 2) * 60));
      project.stage.push(leaf, lineEdge([branch, leaf]));
    }
    return branch;
  });
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  expect(layout.formatMindMap([root])).toBe(true);

  const [outer] = project.stageManager.getRootSections();
  const bounds = branches.map((node) => node.parentSection!.rectangle);
  expect(outer.children).toHaveLength(5);
  expect(bounds[2].left).toBeGreaterThan(Math.max(bounds[0].right, bounds[1].right, bounds[3].right));
  expect(bounds.every((rectangle) => rectangle.isAbsoluteIn(outer.rectangle))).toBe(true);
  expect(Rectangle.getBoundingRectangle(bounds).height).toBeLessThan(
    bounds.reduce((sum, rect) => sum + rect.height, 0),
  );

  expect(layout.formatMindMap([root])).toBe(true);
  expect(project.stageManager.getSections()).toHaveLength(5);
  branches.forEach((node, index) => {
    expect(node.parentSection!.rectangle.location.distance(bounds[index].location)).toBeCloseTo(0);
  });
});

it.each([undefined, true] as const)("reflows fully selected manual groups (auto child=%s)", (mindMapBranch) => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const makeNode = (text: string, x: number, y: number, fontScaleLevel: number) => {
    const node = new TextNode(project, { text, fontScaleLevel });
    node.moveTo(new Vector(x, y));
    project.stage.push(node);
    return node;
  };
  const root = makeNode("Root", 0, 0, 0);
  const branch = makeNode("Application", 750, 0, -1);
  const top = makeNode("Routing", 1250, -1800, -2);
  const bottom = makeNode("Testing", 1250, 1800, -2);
  const large = makeNode("Performance", 2400, 0, -2);
  const leaves = Array.from({ length: 6 }, (_, index) => makeNode("Leaf", 3000, (index - 3) * 110, -2));
  const largeGroup = new Section(project, { text: "Performance", children: [large, ...leaves], mindMapBranch });
  const manual = new Section(project, { text: "Application", children: [branch, top, bottom, largeGroup] });
  const outer = new Section(project, { text: "Root", children: [root, manual] });
  project.stage.push(
    largeGroup,
    manual,
    outer,
    lineEdge([root, branch]),
    lineEdge([branch, top]),
    lineEdge([branch, bottom]),
    lineEdge([branch, large]),
    ...leaves.map((leaf) => lineEdge([large, leaf])),
  );
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const originalGap = bottom.rectangle.top - top.rectangle.bottom;

  expect(layout.formatMindMap([root, branch, top])).toBe(true);
  expect(bottom.rectangle.top - top.rectangle.bottom).toBeCloseTo(originalGap);

  expect(layout.formatMindMap(project.graphMethods.getSuccessorSet(root, true, true))).toBe(true);
  expect(bottom.rectangle.top - top.rectangle.bottom).toBeLessThan(100);
  expect(largeGroup.rectangle.left).toBeGreaterThan(Math.max(top.rectangle.right, bottom.rectangle.right));
  expect(manual.parentSection).toBe(outer);
  expect(largeGroup.rectangle.isAbsoluteIn(manual.rectangle)).toBe(true);
  expect(project.stageManager.getSections()).toHaveLength(3);
});

it("formats an existing tree by shrinking text and sibling gaps with depth while keeping the layer gap fixed", () => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const [root, upper, lower, upperFirst, upperSecond, lowerFirst, lowerSecond] = [
    [0, 0],
    [400, -200],
    [400, 200],
    [800, -300],
    [800, -100],
    [800, 100],
    [800, 300],
  ].map(([x, y], index) => {
    const text = index === 2 ? "A branch with a much wider label" : "Branch";
    const node = new TextNode(project, { text, fontScaleLevel: 1 });
    node.moveTo(new Vector(x, y));
    return node;
  });
  const nodes = [root, upper, lower, upperFirst, upperSecond, lowerFirst, lowerSecond];
  const links = [
    [root, upper],
    [root, lower],
    [upper, upperFirst],
    [upper, upperSecond],
    [lower, lowerFirst],
    [lower, lowerSecond],
  ];
  project.stage.push(...nodes, ...links.map((associationList) => new LineEdge(project, { associationList })));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const rootFont = root.getFontSize();

  expect(layout.formatMindMap(nodes)).toBe(true);

  const [group] = project.stageManager.getRootSections();
  expect(group.mindMapBranch).toBe(true);
  expect(root.getFontSize()).toBe(rootFont);
  expect(upper.getFontSize()).toBeLessThan(rootFont);
  expect(upperFirst.getFontSize()).toBeLessThan(upper.getFontSize());
  for (const [parent, child] of links) {
    expect(child.rectangle.left - parent.rectangle.right).toBeCloseTo(315);
  }
  const upperBounds = Rectangle.getBoundingRectangle([upper, upperFirst, upperSecond].map((node) => node.rectangle));
  const lowerBounds = Rectangle.getBoundingRectangle([lower, lowerFirst, lowerSecond].map((node) => node.rectangle));
  expect(lowerBounds.top - upperBounds.bottom).toBeCloseTo(62);
  expect(upperSecond.rectangle.top - upperFirst.rectangle.bottom).toBeCloseTo(62 * 0.88);

  upperFirst.setFontScaleLevel(1);
  expect(layout.formatMindMap([group])).toBe(true);
  expect(upperFirst.getFontSize()).toBeLessThan(upper.getFontSize());
  expect(project.stageManager.getRootSections()).toEqual([group]);
});

it("uses a single selected node as the center for spacing and font sizes on both sides of the links", () => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const center = new TextNode(project, { text: "中心" });
  center.setFontScaleLevel(1);
  const [left, right, top, bottom, leaf, unrelated] = [
    [-500, 0],
    [500, 0],
    [0, -500],
    [0, 500],
    [950, 0],
    [950, 950],
  ].map(([x, y]) => {
    const node = new TextNode(project, { text: "节点" });
    node.moveTo(new Vector(x, y));
    return node;
  });
  const links = [
    [left, center],
    [center, right],
    [center, top],
    [center, bottom],
    [right, leaf],
  ].map((associationList) => new LineEdge(project, { associationList }));
  project.stage.push(center, left, right, top, bottom, leaf, unrelated, ...links);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const centerPosition = center.rectangle.location;
  const unrelatedPosition = unrelated.rectangle.location;
  const unrelatedSize = unrelated.getFontSize();

  expect(layout.formatMindMap([center])).toBe(true);

  expect(center.rectangle.location).toEqual(centerPosition);
  expect(center.fontScaleLevel).toBe(1);
  for (const neighbor of [left, right, top, bottom]) {
    expect(neighbor.fontScaleLevel).toBe(0);
    expect(neighbor.getFontSize()).toBeLessThan(center.getFontSize());
  }
  expect(leaf.fontScaleLevel).toBe(-1);
  expect(leaf.getFontSize()).toBeLessThan(right.getFontSize());
  expect(leaf.rectangle.left - right.rectangle.right).toBeCloseTo(315);
  expect(right.rectangle.left - center.rectangle.right).toBeCloseTo(315);
  expect(center.rectangle.left - left.rectangle.right).toBeCloseTo(315);
  expect(center.rectangle.top - top.rectangle.bottom).toBeCloseTo(255);
  expect(bottom.rectangle.top - center.rectangle.bottom).toBeCloseTo(255);
  expect(links[0]).toMatchObject({ source: left, target: center });
  expect(unrelated.rectangle.location).toEqual(unrelatedPosition);
  expect(unrelated.getFontSize()).toBe(unrelatedSize);
});

it("updates every enclosing group when a formatted inner tree shifts to avoid a sibling", () => {
  const project = createProjectWithHistory();
  const layout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const sibling = new TextNode(project, { text: "X" });
  leaf.moveTo(new Vector(90, 0));
  sibling.moveTo(new Vector(leaf.rectangle.right + Section.contentPadding + 5, 0));
  const inner = new Section(project, { children: [root, leaf] });
  const parent = new Section(project, { children: [inner, sibling] });
  const outer = new Section(project, { children: [parent] });
  const edge = new LineEdge(project, { associationList: [root, leaf] });
  project.stage.push(root, leaf, sibling, inner, parent, outer, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const before = root.rectangle.location;
  expect(inner.rectangle.isCollideWith(sibling.rectangle)).toBe(false);

  expect(layout.formatMindMap([root, leaf])).toBe(true);

  expect(root.rectangle.left).toBeGreaterThan(before.x);
  expect(inner.rectangle.isCollideWith(sibling.rectangle)).toBe(false);
  expect(inner.rectangle.isAbsoluteIn(parent.rectangle)).toBe(true);
  expect(parent.rectangle.isAbsoluteIn(outer.rectangle)).toBe(true);
  expect(leaf.rectangle.isAbsoluteIn(outer.rectangle)).toBe(true);
  const groups = [inner, parent, outer];
  const bounds = groups.map((group) => group.rectangle);
  project.stageManager.refreshAllStageObjects();
  for (const [index, { rectangle }] of groups.entries()) {
    expect(rectangle.location.distance(bounds[index].location)).toBeCloseTo(0, 8);
    expect(rectangle.size.distance(bounds[index].size)).toBeCloseTo(0, 8);
  }
});

it("keeps an expanded branch inside its existing group and clears a locked neighboring group", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const manual = new Section(project, { children: [root] });
  const neighbor = new TextNode(project, { text: "Neighbor" });
  neighbor.moveTo(new Vector(230, 0));
  const locked = new Section(project, { children: [neighbor], locked: true });
  project.stage.push(root, manual, neighbor, locked);
  project.stageManager.updateReferences();
  const before = locked.rectangle.clone();
  const rootBefore = root.rectangle.clone();
  const neighborBefore = neighbor.rectangle.clone();

  const nodes = project.autoLayout.growMindMap(root, [{ text: "Child" }, { text: "Leaf", parentIndex: 0 }]);

  expect(nodes.every((node) => node.parentSection === manual)).toBe(true);
  expect(root.rectangle).toEqual(rootBefore);
  expect(nodes.every((node) => node.rectangle.isAbsoluteIn(manual.rectangle))).toBe(true);
  expect(manual.rectangle.isCollideWith(locked.rectangle)).toBe(false);
  expect(locked.rectangle).toEqual(before);
  expect(neighbor.rectangle).toEqual(neighborBefore);
  expect(nodes[1].rectangle.isCollideWith(nodes[0].rectangle)).toBe(false);
});

it("uses the actual AI-generated theme as the root and starts clear of existing groups", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const existing = new TextNode(project, { text: "Existing diagram" });
  const group = new Section(project, { children: [existing], locked: true });
  project.stage.push(existing, group);
  project.stageManager.updateReferences();

  new TreeImporter(project).import("Theme\n  Child\n    Detail", 2, Vector.getZero(), true);

  const [, root, child, detail] = project.stageManager.getTextNodes();
  expect([root.text, child.text, detail.text]).toEqual(["Theme", "Child", "Detail"]);
  expect(project.graphMethods.getEdgesBetween(root, child)[0].graphLayout).toBe("mindMap");
  expect(project.graphMethods.getEdgesBetween(child, detail)[0].graphLayout).toBe("mindMap");
  expect([root, child, detail].every((node) => !group.rectangle.isCollideWith(node.rectangle))).toBe(true);
});

it("checks the expanded group after an automatic-width text node is edited", () => {
  const previous = Settings.isEnableEntityCollision;
  Settings.isEnableEntityCollision = true;
  try {
    const project = createProjectWithHistory();
    Object.assign(project.syncAssociationManager, { syncFrom: vi.fn() });
    const member = new TextNode(project, { text: "Short" });
    const group = new Section(project, { children: [member] });
    const neighbor = new TextNode(project, { text: "Nearby" });
    neighbor.moveTo(new Vector(180, 0));
    project.stage.push(group, member, neighbor);
    project.stageManager.updateReferences();
    const originalWidth = group.rectangle.width;
    const originalNeighborLocation = neighbor.rectangle.location;

    member.rename("A much wider member label that expands its group");

    expect(group.rectangle.width).toBeGreaterThan(originalWidth);
    expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(false);
    expect(neighbor.rectangle.location).not.toEqual(originalNeighborLocation);
  } finally {
    Settings.isEnableEntityCollision = previous;
  }
});

it("moves a selected group as one tree item even when its members are also selected", () => {
  const project = createProjectWithHistory();
  project.autoLayout = new AutoLayout(project);
  const root = new TextNode(project, { text: "Root" });
  const first = new TextNode(project, { text: "First" });
  const second = new TextNode(project, { text: "Second" });
  first.moveTo(new Vector(600, 0));
  second.moveTo(new Vector(680, 100));
  const group = new Section(project, { children: [first, second] });
  const edge = new LineEdge(project, { associationList: [root, first] });
  const offset = second.rectangle.location.subtract(first.rectangle.location);
  const position = group.rectangle.location;
  project.stage.push(root, first, second, group, edge);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  first.isSelected = second.isSelected = group.isSelected = true;

  expect(project.autoLayout.formatMindMap([root, group, first, second])).toBe(true);

  expect(group.rectangle.location).not.toEqual(position);
  expect(second.rectangle.location.subtract(first.rectangle.location)).toEqual(offset);
  expect(group.rectangle.isCollideWith(root.rectangle)).toBe(false);
});

it.each([1, 0.1])("picks a group border within the same screen distance at zoom %s", (currentScale) => {
  const project = createProjectWithHistory();
  project.camera = { currentScale } as Project["camera"];
  project.renderer = { frameIndex: 0, w: 800, h: 600 } as Project["renderer"];
  vi.spyOn(project.sectionMethods, "isSectionBigTitleActive").mockReturnValue(false);
  const member = new TextNode(project, { text: "Member" });
  const group = new Section(project, { children: [member] });
  project.stage.push(member, group);
  project.stageManager.updateReferences();
  const { right, center } = group.rectangle;

  expect(project.stageManager.findEntityByLocation(new Vector(right + 5 / currentScale, center.y))?.uuid).toBe(
    group.uuid,
  );
  const outside = right + Math.max(13, 7 / currentScale);
  expect(project.stageManager.findEntityByLocation(new Vector(outside, center.y))?.uuid).toBeUndefined();
  expect(project.stageManager.findEntityByLocation(member.rectangle.rightCenter)?.uuid).toBe(member.uuid);
});

it("lays out a group without pushing unrelated nodes when entity collision is enabled", () => {
  const previous = Settings.isEnableEntityCollision;
  Settings.isEnableEntityCollision = true;
  try {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    member.isSelected = true;
    const group = new Section(project, { text: "group", children: [member] });
    const peer = new TextNode(project, { text: "peer" });
    peer.moveTo(new Vector(180, 0));
    const neighbor = new TextNode(project, { text: "neighbor" });
    const center = Rectangle.getBoundingRectangle([group.rectangle, peer.rectangle]).center;
    const cellSize = Math.max(group.rectangle.width, group.rectangle.height) + 50;
    const neighborLocation = center.subtract(new Vector(cellSize / 2, 0));
    neighbor.moveTo(neighborLocation);
    project.stage.push(member, group, peer, neighbor);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    const memberOffset = member.rectangle.location.subtract(group.rectangle.location);
    const layout = new LayoutManager(project);

    layout.layoutToSquare([group, peer]);

    expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(true);
    expect(neighbor.rectangle.location).toEqual(neighborLocation);
    expect(member.rectangle.location.distance(group.rectangle.location.add(memberOffset))).toBeCloseTo(0);
    expect(member.isSelected).toBe(true);
    project.historyManager.undo();
    expect(project.historyManager.canUndo).toBe(false);
  } finally {
    Settings.isEnableEntityCollision = previous;
  }
});

it.each([false, true])("applies tidy tree spacing in one undo step (selected section=%s)", async (inSection) => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  root.setFontScaleLevel(2);
  const first = new TextNode(project, { text: "First" });
  const second = new TextNode(project, { text: "Second" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const outside = new TextNode(project, { text: "Outside" });
  outside.moveTo(new Vector(-500, 0));
  const nodes = [root, first, second, leaf];
  if (inSection) {
    const group = new Section(project, { text: "Tree", children: nodes });
    project.stage.push(group);
    group.isSelected = true;
  } else {
    for (const node of nodes) node.isSelected = true;
  }
  const reference = lineEdge([first, second]);
  reference.lineType = "dashed";
  const upper = lineEdge([root, first]);
  upper.sourceRectangleRate = new Vector(0.5, 0.01);
  upper.targetRectangleRate = new Vector(0.5, 0.99);
  const lower = lineEdge([root, second]);
  const fixed = lineEdge([first, leaf]);
  fixed.sourceRectangleRate = new Vector(0.5, 0.99);
  fixed.fixedEndpoints = true;
  const external = lineEdge([outside, root]);
  project.stage.push(...nodes, outside, upper, lower, fixed, reference, external);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const layout = new LayoutManager(project);

  expect(layout.canLayoutSelectedTidyTree()).toBe(true);
  await expect(layout.layoutSelectedTidyTree()).resolves.toBeUndefined();
  expect(root.rectangle.location).toEqual(new Vector(0, 0));
  expect(first.rectangle.left - root.rectangle.right).toBe(300);
  expect(second.rectangle.left - root.rectangle.right).toBe(300);
  expect(leaf.rectangle.left - first.rectangle.right).toBe(150);
  expect(second.rectangle.top).toBeGreaterThan(first.rectangle.bottom);
  expect(outside.rectangle.location).toEqual(new Vector(-500, 0));
  expect(upper.bodyLine.start).toEqual(root.rectangle.rightCenter);
  expect(upper.bodyLine.end).toEqual(first.rectangle.leftCenter);
  expect(lower.bodyLine.start).toEqual(root.rectangle.rightCenter);
  expect(lower.bodyLine.end).toEqual(second.rectangle.leftCenter);
  expect(fixed.sourceRectangleRate).toEqual(new Vector(0.5, 0.99));
  expect(reference.sourceRectangleRate).toEqual(Vector.same(0.5));
  expect(external.targetRectangleRate).toEqual(Vector.same(0.5));
  project.historyManager.undo();
  expect(project.stageManager.getLineEdges()[0].sourceRectangleRate).toEqual(new Vector(0.5, 0.01));
  expect(project.historyManager.canUndo).toBe(false);
  project.historyManager.redo();
  expect(project.stageManager.getLineEdges()[0].sourceRectangleRate).toEqual(new Vector(0.99, 0.5));
});

it.each(["root", "selection", "group"])("runs radial layout inside nested groups when selecting the %s", (mode) => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  const hub = new TextNode(project, { text: "Hub" });
  const first = new TextNode(project, { text: "First" });
  const second = new TextNode(project, { text: "Other" });
  first.moveTo(new Vector(640, 0));
  second.moveTo(new Vector(1280, 0));
  const inner = new Section(project, { children: [hub, first, second] });
  const outer = new Section(project, { children: [inner] });
  project.stage.push(
    root,
    outer,
    inner,
    hub,
    first,
    second,
    lineEdge([root, hub]),
    lineEdge([hub, first]),
    lineEdge([hub, second]),
  );
  project.stageManager.updateReferences();
  root.isSelected = mode !== "group";
  outer.isSelected = mode !== "root";
  project.historyManager = new HistoryManager(project);

  expect(new LayoutManager(project).layoutSelectedWeightedTree()).toBe(true);
  const firstSpoke = first.rectangle.center.subtract(hub.rectangle.center);
  const secondSpoke = second.rectangle.center.subtract(hub.rectangle.center);
  if (mode === "group") {
    expect(firstSpoke.angle(secondSpoke)).toBeCloseTo(Math.PI);
  } else {
    const incoming = hub.rectangle.center.subtract(root.rectangle.center);
    expect(incoming.magnitude()).toBeLessThan(420);
    expect(firstSpoke.dot(incoming)).toBeGreaterThan(0);
    expect(secondSpoke.dot(incoming)).toBeGreaterThan(0);
    expect(firstSpoke.angle(secondSpoke)).toBeCloseTo(Math.PI / 2);
  }
  expect(firstSpoke.magnitude()).toBeLessThan(400);
  expect(secondSpoke.magnitude()).toBeLessThan(400);
  expect(first.rectangle.isAbsoluteIn(inner.rectangle)).toBe(true);
  expect(second.rectangle.isAbsoluteIn(inner.rectangle)).toBe(true);
  expect(inner.rectangle.isAbsoluteIn(outer.rectangle)).toBe(true);
  if (mode !== "group") expect(root.rectangle.isCollideWith(outer.rectangle)).toBe(false);
  project.historyManager.undo();
  expect(project.stageManager.getTextNodes().find((node) => node.uuid === first.uuid)!.rectangle.location).toEqual(
    new Vector(640, 0),
  );
  expect(project.historyManager.canUndo).toBe(false);
});

it.each([false, true])("keeps short branches inside populated groups' radial layer (collapsed=%s)", (isCollapsed) => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Application" });
  const shortBranches = ["Tests", "Server"].map((text) => {
    const hub = new TextNode(project, { text });
    const leaves = ["First", "Second"].map((text) => new TextNode(project, { text }));
    project.stage.push(hub, ...leaves, lineEdge([root, hub]), ...leaves.map((leaf) => lineEdge([hub, leaf])));
    return { hub, leaves };
  });
  const groups = ["Performance", "Router"].map((text) => {
    const members = Array.from({ length: 16 }, (_, index) => {
      const node = new TextNode(project, { text: `Member ${index}` });
      node.moveTo(new Vector((index % 4) * 140, Math.floor(index / 4) * 110));
      return node;
    });
    const nested = new Section(project, { children: members.slice(1) });
    const group = new Section(project, { text, children: [members[0], nested], isCollapsed });
    project.stage.push(group, nested, ...members, lineEdge([root, members[0]]));
    return { group, entry: members[0] };
  });
  project.stage.push(root);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;

  expect(new LayoutManager(project).layoutSelectedWeightedTree()).toBe(true);
  const distance = (item: Section | TextNode) => item.rectangle.center.distance(root.rectangle.center);
  const farthestShort = Math.max(...shortBranches.map(({ hub }) => distance(hub)));
  expect(farthestShort).toBeLessThan(270);
  expect(farthestShort).toBeLessThan(Math.min(...groups.map(({ group }) => distance(group))));
  const directions = [
    ...shortBranches.map(({ hub }) => hub),
    ...groups.map(({ group, entry }) => (isCollapsed ? group : entry)),
  ].map((node) => node.rectangle.center.subtract(root.rectangle.center).normalize());
  for (const [index, direction] of directions.entries()) {
    for (const other of directions.slice(index + 1)) {
      expect(direction.dot(other)).toBeLessThan(Math.cos((85 * Math.PI) / 180));
    }
  }
  const inner = [root, ...shortBranches.flatMap(({ hub, leaves }) => [hub, ...leaves])];
  for (const { group } of groups) {
    const bounds = group.rectangle;
    expect(inner.some((node) => bounds.isCollideWithRectangle(node.rectangle.expandFromCenter(43)))).toBe(false);
  }
  expect(groups[0].group.rectangle.isCollideWithRectangle(groups[1].group.rectangle)).toBe(false);
});

it("keeps the same radial layout across repeated clicks with a connection between grouped members", () => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  const hub = new TextNode(project, { text: "Hub" });
  const exit = new TextNode(project, { text: "Exit" });
  const firstSpoke = new TextNode(project, { text: "First local branch" });
  const secondSpoke = new TextNode(project, { text: "Second local branch" });
  const entry = new TextNode(project, { text: "Entry" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const other = new TextNode(project, { text: "Other" });
  exit.moveTo(new Vector(-850, 80));
  leaf.moveTo(new Vector(-30, 1100));
  const source = new Section(project, { text: "Source", children: [hub, exit, firstSpoke, secondSpoke] });
  const target = new Section(project, { text: "Target", children: [entry, leaf] });
  project.stage.push(
    root,
    source,
    target,
    hub,
    exit,
    firstSpoke,
    secondSpoke,
    entry,
    leaf,
    other,
    lineEdge([root, hub]),
    lineEdge([root, other]),
    lineEdge([hub, exit]),
    lineEdge([hub, firstSpoke]),
    lineEdge([hub, secondSpoke]),
    lineEdge([exit, entry]),
    lineEdge([entry, leaf]),
  );
  project.stageManager.updateReferences();
  root.isSelected = source.isSelected = target.isSelected = other.isSelected = true;
  project.historyManager = new HistoryManager(project);
  const recordStep = vi.spyOn(project.historyManager, "recordStep");
  const layout = new LayoutManager(project);

  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  const incoming = hub.rectangle.center.subtract(root.rectangle.center);
  const localOffsets = [exit, firstSpoke, secondSpoke].map((node) =>
    node.rectangle.center.subtract(hub.rectangle.center),
  );
  const sideSpokes = localOffsets.filter((offset) => incoming.dot(offset) < 0);
  expect(sideSpokes).toHaveLength(2);
  expect(incoming.cross(sideSpokes[0]) * incoming.cross(sideSpokes[1])).toBeLessThan(0);
  const nodes = [root, hub, exit, firstSpoke, secondSpoke, entry, leaf, other];
  const before = nodes.map((item) => item.rectangle.location.clone());
  recordStep.mockClear();

  for (let index = 0; index < 2; index++) {
    expect(layout.layoutSelectedWeightedTree()).toBe(true);
    for (const [nodeIndex, item] of nodes.entries()) {
      expect(item.rectangle.location.distance(before[nodeIndex])).toBeLessThan(1e-6);
    }
  }
  expect(recordStep).not.toHaveBeenCalled();
  leaf.moveTo(leaf.rectangle.location.add(new Vector(540, -400)));
  expect(layout.layoutSelectedWeightedTree()).toBe(true);
  expect(leaf.rectangle.location.distance(before[nodes.indexOf(leaf)])).toBeLessThan(1e-6);
});

it("reconnects automatic side ports in a radial layout and undoes them with the node positions", () => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  const child = new TextNode(project, { text: "Child" });
  const leaf = new TextNode(project, { text: "Leaf" });
  const automatic = lineEdge([root, child]);
  automatic.sourceRectangleRate = new Vector(0.99, 0.5);
  automatic.targetRectangleRate = new Vector(0.01, 0.5);
  const fixed = lineEdge([child, leaf]);
  fixed.sourceRectangleRate = new Vector(0.5, 0.01);
  fixed.fixedEndpoints = true;
  project.stage.push(root, child, leaf, automatic, fixed);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const before = child.rectangle.location.clone();
  root.isSelected = true;

  expect(new LayoutManager(project).layoutSelectedWeightedTree()).toBe(true);
  expect(child.rectangle.location).not.toEqual(before);
  expect(automatic.sourceRectangleRate).toEqual(Vector.same(0.5));
  expect(automatic.targetRectangleRate).toEqual(Vector.same(0.5));
  expect(fixed.sourceRectangleRate).toEqual(new Vector(0.5, 0.01));
  project.historyManager.undo();
  expect(project.stageManager.getTextNodes()[1].rectangle.location).toEqual(before);
  expect(project.stageManager.getLineEdges()[0].sourceRectangleRate).toEqual(new Vector(0.99, 0.5));
  expect(project.historyManager.canUndo).toBe(false);
});

it("reroutes backward fixed ports when applying a radial layout", () => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Transition" });
  const branch = new TextNode(project, { text: "JavaScript 钩子" });
  const leaf = new TextNode(project, { text: "beforeEnter / enter / afterEnter" });
  const wrongBoth = lineEdge([root, branch]);
  wrongBoth.sourceRectangleRate = new Vector(0.01, 0.5);
  wrongBoth.targetRectangleRate = new Vector(0.99, 0.5);
  wrongBoth.fixedEndpoints = true;
  const mixed = lineEdge([branch, leaf]);
  mixed.sourceRectangleRate = new Vector(0.99, 0.5);
  mixed.targetRectangleRate = new Vector(0.5, 0.01);
  mixed.fixedEndpoints = true;
  project.stage.push(root, branch, leaf, wrongBoth, mixed);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;

  expect(new LayoutManager(project).layoutSelectedWeightedTree()).toBe(true);
  expect(wrongBoth.sourceRectangleRate).toEqual(Vector.same(0.5));
  expect(wrongBoth.targetRectangleRate).toEqual(Vector.same(0.5));
  expect(wrongBoth.fixedEndpoints).toBeUndefined();
  expect(mixed.sourceRectangleRate).toEqual(new Vector(0.99, 0.5));
  expect(mixed.targetRectangleRate).toEqual(Vector.same(0.5));
  expect(mixed.fixedEndpoints).toBe(true);
  for (const edge of [wrongBoth, mixed]) {
    const forward = edge.bodyLine.direction();
    const curve = edge.getNormalCurve();
    expect(curve.startDirection.dot(forward)).toBeGreaterThan(0);
    expect(curve.endDirection.dot(forward)).toBeLessThan(0);
  }

  project.historyManager.undo();
  const [restored] = project.stageManager.getLineEdges();
  expect(restored.sourceRectangleRate).toEqual(new Vector(0.01, 0.5));
  expect(restored.targetRectangleRate).toEqual(new Vector(0.99, 0.5));
  expect(restored.fixedEndpoints).toBe(true);
});

it.each([false, true])("reroutes backward group ports in a radial layout (collapsed=%s)", (isCollapsed) => {
  const project = createProjectWithHistory();
  const root = new TextNode(project, { text: "Root" });
  const member = new TextNode(project, { text: "Member" });
  const group = new Section(project, { text: "Group", children: [member], isCollapsed });
  const leaf = new TextNode(project, { text: "Leaf" });
  const incoming = lineEdge([root, group]);
  incoming.targetRectangleRate = new Vector(0.99, 0.5);
  incoming.fixedEndpoints = true;
  const outgoing = lineEdge([group, leaf]);
  outgoing.sourceRectangleRate = new Vector(0.01, 0.5);
  outgoing.fixedEndpoints = true;
  project.stage.push(root, group, member, leaf, incoming, outgoing);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  root.isSelected = true;

  expect(new LayoutManager(project).layoutSelectedWeightedTree()).toBe(true);
  expect(incoming.targetRectangleRate).toEqual(Vector.same(0.5));
  expect(outgoing.sourceRectangleRate).toEqual(Vector.same(0.5));
  const incomingCurve = incoming.getNormalCurve();
  const outgoingCurve = outgoing.getNormalCurve();
  expect(incomingCurve.endDirection.dot(incoming.bodyLine.direction().normalize())).toBeLessThan(-0.95);
  expect(outgoingCurve.startDirection.dot(outgoing.bodyLine.direction().normalize())).toBeGreaterThan(0.95);
});

it("routes a hidden member's connection to the collapsed group in canvas geometry and SVG", () => {
  const project = createProjectWithHistory();
  const outside = new TextNode(project, { text: "Outside" });
  outside.moveTo(new Vector(360, 220));
  const member = new TextNode(project, { text: "Member" });
  const group = new Section(project, { text: "Group", children: [member], isCollapsed: true });
  const edge = lineEdge([outside, member]);
  edge.color = Color.Red;
  edge.lineType = "dashed";
  edge.arrowType = "filled-triangle";
  project.stage.push(outside, group, member, edge);
  project.stageManager.updateReferences();
  const getNormalStageSvg = vi.fn();
  Object.assign(project, { symmetryCurveEdgeRenderer: { getNormalStageSvg } });
  const renderer = new EdgeRenderer(project);

  const view = renderer.getEdgeView(edge);
  expect(view.target).toBe(group);
  const curve = view.getNormalCurve();
  expect(group.distanceToBorder(curve.end)).toBeCloseTo(0);
  expect(curve.endDirection.dot(view.bodyLine.direction().normalize())).toBeLessThan(-0.95);
  renderer.getEdgeSvg(edge);
  expect(getNormalStageSvg).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ target: group, color: Color.Red, lineType: "dashed", arrowType: "filled-triangle" }),
  );
});

it("leaves the selection in place when it contains disconnected trees or no edges", async () => {
  const project = createProjectWithHistory();
  const nodes = ["Root", "Child", "Other root", "Other child"].map((text, index) => {
    const item = new TextNode(project, { text });
    item.moveTo(new Vector(0, index * 150));
    item.isSelected = true;
    return item;
  });
  const [root, child, otherRoot, otherChild] = nodes;
  project.stage.push(...nodes, lineEdge([root, child]), lineEdge([otherRoot, otherChild]));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);
  const before = nodes.map((item) => item.rectangle.location.clone());
  const layout = new LayoutManager(project);

  await expect(layout.layoutSelectedTidyTree()).resolves.toBe("notTree");
  child.isSelected = otherChild.isSelected = false;
  await expect(layout.layoutSelectedTidyTree()).resolves.toBeUndefined();

  expect(nodes.map((item) => item.rectangle.location)).toEqual(before);
  expect(project.historyManager.canUndo).toBe(false);
});

it.each([
  { location: "inside", mindMap: false, directional: false },
  { location: "outside", mindMap: false, directional: false },
  { location: "outside", mindMap: true, directional: false },
  { location: "outside", mindMap: true, directional: true },
])("$location group, mindMap=$mindMap, directional=$directional", async ({ location, mindMap, directional }) => {
  vi.useFakeTimers();
  const autoLayout = Settings.autoLayoutWhenTreeGenerate;
  const probe = Settings.enableTreeGenerateConnectByProbe;
  Settings.autoLayoutWhenTreeGenerate = true;
  Settings.enableTreeGenerateConnectByProbe = true;
  try {
    const project = createDirectionalGrowthProject();
    project.controllerUtils = { editTextNode: vi.fn() } as unknown as Project["controllerUtils"];
    vi.spyOn(project.stageUtils, "replaceAutoNameTemplate").mockReturnValue("New child");
    const node = (text: string, x: number, y: number) => {
      const entity = new TextNode(project, { text });
      entity.moveTo(new Vector(x, y));
      return entity;
    };
    const root = node("Root", 0, 0);
    const inside = node("Grouped branch", 300, 900);
    const outside = node("Free branch", 300, 0);
    const leaves = Array.from({ length: location === "inside" ? 6 : 5 }, (_, i) => node(`Leaf ${i}`, 650, i * 90));
    const group = new Section(project, { text: "Manual group", children: [inside] });
    const nodes = [root, inside, outside, ...leaves];
    const edges = [
      lineEdge([root, inside]),
      lineEdge([root, outside]),
      ...leaves.map((leaf) => lineEdge([outside, leaf])),
    ];
    project.stage.push(...nodes, group, ...edges);
    project.stageManager.updateReferences();
    for (const edge of edges) {
      if (mindMap) edge.graphLayout = "mindMap";
      project.stageManager.changeEdgesConnectLocation([edge], Direction.Right, true, false);
      project.stageManager.changeEdgesConnectLocation([edge], Direction.Left, false, false);
    }
    project.historyManager = new HistoryManager(project);
    const positions = nodes.map((entity) => entity.rectangle.location.clone());
    const fontLevels = nodes.map((entity) => entity.fontScaleLevel);
    const selected = location === "inside" ? inside : outside;
    selected.isSelected = true;

    if (directional) await project.nodeAdder.addTextNodeFromCurrentSelectedNode(Direction.Right, true);
    else project.keyboardOnlyTreeEngine.generateChildNode("New child");

    const child = project.stageManager.getTextNodes().at(-1)!;
    expect(child.text).toBe("New child");
    expect(child.isSelected).toBe(true);
    expect(child.parentSection?.uuid).toBe(location === "inside" ? group.uuid : undefined);
    expect(child.rectangle.left).toBeGreaterThan(selected.rectangle.right);
    expect(nodes.some((entity) => entity.rectangle.isCollideWith(child.rectangle))).toBe(false);
    expect(project.graphMethods.getEdgesBetween(selected, child)[0].graphLayout).toBe(mindMap ? "mindMap" : undefined);
    expect(project.stageManager.getSections()).toEqual([group]);
    expect(nodes.map((entity) => entity.rectangle.location)).toEqual(positions);
    expect(nodes.map((entity) => entity.fontScaleLevel)).toEqual(fontLevels);

    project.historyManager.undo();
    expect(project.stageManager.getTextNodes()).toHaveLength(nodes.length);
    expect(project.historyManager.canUndo).toBe(false);
  } finally {
    Settings.autoLayoutWhenTreeGenerate = autoLayout;
    Settings.enableTreeGenerateConnectByProbe = probe;
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});

describe("moving connected nodes", () => {
  function chain() {
    const project = createProjectWithHistory();
    const [a, b, c] = ["a", "b", "c"].map((text, index) => {
      const node = new TextNode(project, { text });
      node.moveTo(new Vector(300 * index, 0));
      return node;
    });
    const ab = lineEdge([a, b]);
    const bc = lineEdge([b, c]);
    project.stage.push(a, b, c, ab, bc);
    project.stageManager.updateReferences();
    for (const edge of [ab, bc]) {
      project.stageManager.changeEdgesConnectLocation([edge], Direction.Right, true, false);
      project.stageManager.changeEdgesConnectLocation([edge], Direction.Left, false, false);
      edge.graphLayout = "mindMap";
    }
    return { project, a, b, c, ab, bc, mover: new EntityMoveManager(project) };
  }

  it("flips the last edge of a chain when only its target moves across its source", () => {
    const { b, c, ab, bc, mover } = chain();
    bc.targetRectangleRate = new Vector(0.5, 0.01);
    const untouched = ab.bodyLine;
    c.isSelected = true;
    mover.moveSelectedEntities(new Vector(-450, 0));

    expect(ab.bodyLine).toBe(untouched);
    expect(bc.bodyLine.start).toEqual(b.rectangle.leftCenter);
    expect(bc.bodyLine.end).toEqual(c.rectangle.rightCenter);
    expect(bc.target).toBe(c);
    expect(bc.targetRectangleRate).toEqual(new Vector(0.5, 0.01));
  });

  it.each(["regular", "tree"] as const)(
    "moves selected nodes together in %s mode and flips only the edge crossing the selection",
    (mode) => {
      const { a, b, c, ab, bc, mover } = chain();
      const delta = new Vector(-500, 0);
      const previous = bc.bodyLine;
      b.isSelected = c.isSelected = true;
      if (mode === "tree") mover.moveEntitiesWithChildren(delta);
      else mover.moveSelectedEntities(delta);

      expect(ab.bodyLine.start).toEqual(a.rectangle.leftCenter);
      expect(ab.bodyLine.end).toEqual(b.rectangle.rightCenter);
      expect(bc.bodyLine.start).toEqual(previous.start.add(delta));
      expect(bc.bodyLine.end).toEqual(previous.end.add(delta));
    },
  );

  it("keeps a branch below its parent when growing another child after dragging it down", () => {
    vi.useFakeTimers();
    const autoLayout = Settings.autoLayoutWhenTreeGenerate;
    Settings.autoLayoutWhenTreeGenerate = true;
    try {
      const { project, b, c, ab, bc, mover } = chain();
      ab.graphLayout = bc.graphLayout = undefined;
      Object.assign(project, {
        entityMoveManager: mover,
        autoLayout: new AutoLayout(project),
        autoLayoutFastTree: new AutoLayoutFastTree(project),
        autoAlign: new AutoAlign(project),
        camera: { clearMoveCommander: vi.fn() },
        historyManager: { recordStep: vi.fn() },
        edgeRenderer: { getConnectedEffects: () => [] },
        controllerUtils: { editTextNode: vi.fn() },
      });
      c.isSelected = true;
      mover.moveSelectedEntities(new Vector(b.rectangle.center.x - c.rectangle.center.x, 280));
      expect(bc.bodyLine.start).toEqual(b.rectangle.bottomCenter);

      const engine = new KeyboardOnlyTreeEngine(project);
      engine.generateChildNode("child");

      const grown = project.stageManager.getTextNodes().at(-1)!;
      expect(grown).not.toBe(c);
      expect(c.rectangle.top).toBeGreaterThan(b.rectangle.bottom);
      expect(c.rectangle.center.x).toBeCloseTo(b.rectangle.center.x);
      expect(grown.rectangle.top).toBeGreaterThan(c.rectangle.bottom);
      expect(grown.rectangle.center.x).toBeCloseTo(c.rectangle.center.x);
      expect(bc.sourceRectangleRate).toEqual(new Vector(0.99, 0.5));
      expect(project.graphMethods.getEdgesBetween(c, grown)[0].isTopToBottom()).toBe(true);
    } finally {
      Settings.autoLayoutWhenTreeGenerate = autoLayout;
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

describe("drag collision timing", () => {
  const initialEntityCollision = Settings.isEnableEntityCollision;
  const initialSectionCollision = Settings.isEnableSectionCollision;
  beforeEach(() => {
    Settings.isEnableEntityCollision = true;
    Settings.isEnableSectionCollision = false;
  });
  afterEach(() => {
    Settings.isEnableEntityCollision = initialEntityCollision;
    Settings.isEnableSectionCollision = initialSectionCollision;
  });

  function setupNodes(...locations: [number, number][]) {
    const project = createProjectWithHistory();
    const nodes = locations.map(([x, y]) => {
      const node = new TextNode(project, { text: "node" });
      node.moveTo(new Vector(x, y));
      return node;
    });
    project.stage.push(...nodes);
    return { project, nodes, mover: new EntityMoveManager(project) };
  }

  it.each(["single", "multi", "tree"] as const)(
    "leaves nodes along the drag path in place and resolves the drop in %s mode",
    (mode) => {
      const { project, nodes, mover } = setupNodes([0, 0], [0, 160], [120, 0], [260, mode === "single" ? 0 : 160]);
      const [first, second, alongPath, atDrop] = nodes;
      first.isSelected = true;
      if (mode === "multi") second.isSelected = true;
      if (mode === "tree") project.stage.push(lineEdge([first, second]));
      const draggedAtDrop = mode === "single" ? first : second;
      const originalPathLocation = alongPath.rectangle.location;
      const originalDropLocation = atDrop.rectangle.location;

      mover.dragSelectedEntities(new Vector(120, 0), mode === "tree");
      expect(first.rectangle.isCollideWith(alongPath.rectangle)).toBe(true);
      expect(alongPath.rectangle.location).toEqual(originalPathLocation);
      mover.dragSelectedEntities(new Vector(120, 0), mode === "tree");
      expect(draggedAtDrop.rectangle.isCollideWith(atDrop.rectangle)).toBe(true);
      expect(atDrop.rectangle.location).toEqual(originalDropLocation);
      mover.finishDragging(() => {});

      expect(first.rectangle.location).toEqual(new Vector(240, 0));
      expect(draggedAtDrop.rectangle.left).toBe(240);
      expect(alongPath.rectangle.location).toEqual(originalPathLocation);
      expect(atDrop.rectangle.location).not.toEqual(originalDropLocation);
      expect(draggedAtDrop.rectangle.isCollideWith(atDrop.rectangle)).toBe(false);
      expect(project.deferredMoveCollisions).toBeUndefined();
    },
  );

  it("checks for collisions after snapping and respects the collision setting", () => {
    const { nodes, mover } = setupNodes([0, 0], [260, 0], [520, 0]);
    const [dragged, first, second] = nodes;
    dragged.isSelected = true;
    mover.dragSelectedEntities(new Vector(190, 0), false);
    expect(dragged.rectangle.isCollideWith(first.rectangle)).toBe(false);
    mover.finishDragging(() => {
      dragged.move(new Vector(50, 0));
      expect(dragged.rectangle.isCollideWith(first.rectangle)).toBe(true);
      expect(first.rectangle.location).toEqual(new Vector(260, 0));
    });
    expect(dragged.rectangle.isCollideWith(first.rectangle)).toBe(false);
    expect(first.rectangle.location).not.toEqual(new Vector(260, 0));

    Settings.isEnableEntityCollision = false;
    mover.dragSelectedEntities(new Vector(260, 0), false);
    mover.finishDragging(() => {});
    expect(dragged.rectangle.isCollideWith(second.rectangle)).toBe(true);
    expect(second.rectangle.left).toBe(520);
  });

  it.each(["node", "section"] as const)("pushes a neighboring %s when the dragged child expands its group", (kind) => {
    const { project, nodes, mover } = setupNodes([0, 0], [100, 0], [0, 0]);
    const [anchor, dragged, neighbor] = nodes;
    const parent = new Section(project, { children: [anchor, dragged] });
    const gap = kind === "section" ? 40 : 10;
    const before = new Vector(dragged.rectangle.right + 200 + gap, 0);
    neighbor.moveTo(before);
    const obstacle = kind === "section" ? new Section(project, { children: [neighbor] }) : neighbor;
    project.stage.push(parent);
    if (obstacle !== neighbor) project.stage.push(obstacle);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    dragged.isSelected = true;

    mover.dragSelectedEntities(new Vector(200, 0), false);
    expect(dragged.rectangle.isCollideWith(obstacle.rectangle)).toBe(false);
    expect(parent.rectangle.isCollideWith(obstacle.rectangle)).toBe(true);
    expect(neighbor.rectangle.location).toEqual(before);
    mover.finishDragging(() => {});
    project.historyManager.recordStep();

    expect(dragged.rectangle.left).toBe(300);
    expect(neighbor.rectangle.left).toBeGreaterThan(before.x);
    expect(parent.rectangle.isCollideWith(obstacle.rectangle)).toBe(false);
    project.historyManager.undo();
    expect(project.stageManager.get(dragged.uuid)?.collisionBox.getRectangle().left).toBe(100);
    expect(project.stageManager.get(neighbor.uuid)?.collisionBox.getRectangle().location).toEqual(before);
  });

  it.each(["section", "child"] as const)("defers sibling section collisions when dragging a %s", (target) => {
    Settings.isEnableEntityCollision = false;
    Settings.isEnableSectionCollision = true;
    const { project, nodes, mover } = setupNodes([0, 0], [140, 0], [350, 0]);
    const [dragged, alongPath, atDrop] = nodes;
    const [parent, pathSection, dropSection] = nodes.map((node) => new Section(project, { children: [node] }));
    project.stage.push(parent, pathSection, dropSection);
    project.stageManager.updateReferences();
    const selected = target === "section" ? parent : dragged;
    selected.isSelected = true;

    mover.dragSelectedEntities(new Vector(140, 0), false);
    expect(parent.rectangle.isCollideWith(pathSection.rectangle)).toBe(true);
    expect(alongPath.rectangle.left).toBe(140);
    mover.dragSelectedEntities(new Vector(180, 0), false);
    expect(parent.rectangle.isCollideWith(dropSection.rectangle)).toBe(true);
    expect(atDrop.rectangle.left).toBe(350);
    mover.finishDragging(() => {});

    expect(dragged.rectangle.left).toBe(320);
    expect(alongPath.rectangle.left).toBe(140);
    expect(atDrop.rectangle.left).toBeGreaterThan(350);
    expect(parent.rectangle.isCollideWith(dropSection.rectangle)).toBe(false);
  });
});

it("undoes and redoes a batch of new connections and a batch of edge conversions independently", () => {
  const project = createProjectWithHistory();
  const nodes = ["a", "b", "c"].map((text, index) => {
    const node = new TextNode(project, { text });
    node.moveTo(new Vector(index * 150, 0));
    node.isSelected = true;
    return node;
  });
  project.stage.push(...nodes);
  project.historyManager = new HistoryManager(project);

  ConnectNodeSmartTools.connectRight(project);
  const lines = project.stageManager.getLineEdges();
  expect(lines).toHaveLength(2);
  lines.forEach((line) => (line.isSelected = true));
  project.stageManager.switchEdgeToArcEdge();
  expect(project.stageManager.getAssociations().every((edge) => edge instanceof ArcEdge)).toBe(true);

  project.historyManager.undo();
  expect(project.stageManager.getLineEdges().map((edge) => [edge.source.uuid, edge.target.uuid])).toEqual([
    [nodes[0].uuid, nodes[1].uuid],
    [nodes[1].uuid, nodes[2].uuid],
  ]);
  project.historyManager.undo();
  expect(project.stageManager.getAssociations()).toHaveLength(0);
  expect(project.historyManager.canUndo).toBe(false);

  project.historyManager.redo();
  expect(project.stageManager.getLineEdges()).toHaveLength(2);
  project.historyManager.redo();
  expect(project.stageManager.getAssociations()).toHaveLength(2);
  expect(project.stageManager.getAssociations().every((edge) => edge instanceof ArcEdge)).toBe(true);
  expect(project.historyManager.canRedo).toBe(false);
});

it("groups all children of an existing group with one undo and preserves the outer group", () => {
  const project = createProjectWithHistory();
  const nodes = ["a", "b"].map((text) => new TextNode(project, { text }));
  const parent = new Section(project, { text: "Outer group", children: nodes });
  project.stage.push(parent, ...nodes);
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  const inner = project.sectionPackManager.packEntityToSection(nodes)!;
  expect(parent.children).toEqual([inner]);
  expect(inner.children).toEqual(nodes);
  expect(inner.parentSection).toBe(parent);

  project.historyManager.undo();
  const [restoredParent] = project.stageManager.getSections();
  expect(project.stageManager.getSections()).toHaveLength(1);
  expect(restoredParent.children.map((child) => child.uuid)).toEqual(nodes.map((node) => node.uuid));
  expect(project.historyManager.canUndo).toBe(false);

  project.historyManager.redo();
  const [outer, nested] = project.stageManager.getSections();
  expect(outer.children).toEqual([nested]);
  expect(nested.children.map((child) => child.uuid)).toEqual(nodes.map((node) => node.uuid));
  expect(project.historyManager.canRedo).toBe(false);
});

it("keeps a long root node's entire text as the new group title", () => {
  const project = createProjectWithHistory();
  const title = "项目分组需要完整保留根节点的标题\n第二行也需要保留";
  const root = new TextNode(project, { text: title });
  const child = new TextNode(project, { text: "子节点" });
  project.stage.push(root, child, LineEdge.fromTwoEntity(project, root, child));
  project.stageManager.updateReferences();
  project.historyManager = new HistoryManager(project);

  const group = project.sectionPackManager.packEntityToSection([root, child]);

  expect(group?.text).toBe(title);
  expect(group?.collisionBox.shapes.at(-1)?.getRectangle().height).toBeGreaterThan(
    Section.titleFontSize + 2 * Section.titlePadding.y,
  );
});

it.each(["cover", "top"] as const)("switches %s titles when they fit and redraws them after undo/redo", (mode) => {
  const previousMode = Settings.sectionBitTitleRenderType;
  const previousThreshold = Settings.sectionBigTitleCameraScaleThreshold;
  const previousRatio = Settings.sectionBigTitleThresholdRatio;
  Settings.sectionBitTitleRenderType = mode;
  Settings.sectionBigTitleCameraScaleThreshold = 0.45;
  Settings.sectionBigTitleThresholdRatio = 0.25;
  try {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "成员" });
    const group = new Section(project, { text: "基础", children: [member] });
    project.stage.push(group, member);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);
    project.camera = { currentScale: 0.1 } as Project["camera"];
    const viewOrigin = new Vector(600, 400);
    project.renderer = {
      frameIndex: 0,
      w: 1200,
      h: 800,
      isOverView: () => false,
      transformWorld2View: (rectangle: Rectangle) => {
        const { currentScale } = project.camera;
        return new Rectangle(
          rectangle.location.multiply(currentScale).add(viewOrigin),
          rectangle.size.multiply(currentScale),
        );
      },
    } as unknown as Project["renderer"];
    project.stageStyleManager = {
      currentStyle: { Background: Color.White, StageObjectBorder: Color.Black },
    } as unknown as Project["stageStyleManager"];
    project.canvas = {
      ctx: { save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn() },
    } as unknown as Project["canvas"];
    project.shapeRenderer = { renderRect: vi.fn() } as unknown as Project["shapeRenderer"];
    project.textRenderer = {
      measureMultiLineTextSize: () => new Vector(24, 16),
      renderText: vi.fn(),
      renderWrappedTextInRectangle: (_text: string, rectangle: Rectangle, _color: Color, minimum: number) =>
        rectangle.height * 0.9 >= minimum
          ? new Rectangle(rectangle.center.subtract(new Vector(16, 8)), new Vector(32, 16))
          : undefined,
    } as unknown as Project["textRenderer"];
    project.sectionRenderer = new SectionRenderer(project);
    const drawTitle = vi.spyOn(project.sectionRenderer, "renderTitle");
    const drawBackground = vi.spyOn(project.sectionRenderer, "renderBackgroundColor");
    const drawHighlight = vi.spyOn(project.sectionRenderer, "renderOverviewHighlight");
    const renderer = new EntityRenderer(project);
    const viewport = new Rectangle(Vector.getZero(), new Vector(1200, 800));

    function expectFrameAt(left: number, scale: number, showOverviewTitle: boolean) {
      const [currentGroup] = project.stageManager.getSections();
      expect(currentGroup.rectangle.left).toBe(left);
      project.camera.currentScale = scale;
      project.renderer.frameIndex++;
      drawBackground.mockClear();
      drawHighlight.mockClear();
      drawTitle.mockClear();
      renderer.renderAllSectionsBackground(viewport);
      renderer.renderAllSectionTitles(viewport);
      expect(drawBackground.mock.calls.map(([drawn]) => drawn.rectangle.left)).toEqual([left]);
      expect(drawTitle.mock.calls.map(([drawn]) => drawn.rectangle.left)).toEqual([left]);
      expect(drawHighlight).toHaveBeenCalledTimes(mode === "cover" && scale <= 0.45 ? 1 : 0);
      const title = drawTitle.mock.results[0].value;
      const groupView = project.renderer.transformWorld2View(currentGroup.rectangle);
      if (scale === 0.1) {
        expect(title).toBeUndefined();
        expect(renderer.getSectionTitleBounds(currentGroup)).toBeUndefined();
        return;
      }
      expect(title).toBeDefined();
      if (!title) return;
      if (!showOverviewTitle) {
        expect(title.left).toBeCloseTo(groupView.left + Math.min(4, groupView.width / 4));
        expect(title.top).toBeCloseTo(groupView.top + Math.min(4, groupView.height / 4));
        expect(title.isAbsoluteIn(groupView)).toBe(true);
      } else if (mode === "top") {
        expect(title.bottom).toBeLessThan(groupView.top);
        expect(title.left).toBeGreaterThanOrEqual(groupView.left);
        expect(title.right).toBeLessThanOrEqual(groupView.right);
      } else {
        expect(title.center.x).toBeCloseTo(groupView.center.x);
        expect(title.center.y).toBeCloseTo(groupView.center.y);
      }
      expect(renderer.findSectionTitleAt(title.center)).toBe(currentGroup);
    }

    const originalLeft = group.rectangle.left;
    expectFrameAt(originalLeft, 0.46, false);
    expectFrameAt(originalLeft, 0.45, true);
    expectFrameAt(originalLeft, 0.1, false);
    expectFrameAt(originalLeft, 0.45, true);
    group.move(new Vector(240, 0));
    project.historyManager.recordStep();
    expectFrameAt(originalLeft + 240, 0.45, true);
    project.historyManager.undo();
    expectFrameAt(originalLeft, 0.45, true);
    project.historyManager.redo();
    expectFrameAt(originalLeft + 240, 0.45, true);
  } finally {
    Settings.sectionBitTitleRenderType = previousMode;
    Settings.sectionBigTitleCameraScaleThreshold = previousThreshold;
    Settings.sectionBigTitleThresholdRatio = previousRatio;
  }
});

it("draws each nested overview title before the enclosing group's translucent highlight", () => {
  const previousMode = Settings.sectionBitTitleRenderType;
  const previousThreshold = Settings.sectionBigTitleCameraScaleThreshold;
  const previousHide = Settings.hideSectionContentsWhenBigTitleActive;
  Settings.sectionBitTitleRenderType = "cover";
  Settings.sectionBigTitleCameraScaleThreshold = 0.45;
  Settings.hideSectionContentsWhenBigTitleActive = false;
  try {
    const project = createProjectWithHistory();
    const leaf = new TextNode(project, { text: "节点" });
    const inner = new Section(project, { text: "内层", children: [leaf] });
    const middle = new Section(project, { text: "中层", children: [inner] });
    const outer = new Section(project, { text: "外层", children: [middle] });
    project.stage.push(outer, middle, inner, leaf);
    project.stageManager.updateReferences();
    project.camera = { currentScale: 0.1 } as Project["camera"];
    project.renderer = { w: 1200, h: 800, isOverView: () => false } as unknown as Project["renderer"];
    const draw = vi.fn();
    project.sectionRenderer = {
      renderBackgroundColor: vi.fn(),
      renderOverviewHighlight: (section: Section) => draw("highlight", section.text),
      renderTitle: (section: Section) => draw("title", section.text),
    } as unknown as Project["sectionRenderer"];

    const renderer = new EntityRenderer(project);
    const viewport = new Rectangle(Vector.getZero(), new Vector(1200, 800));
    renderer.renderAllSectionsBackground(viewport);
    renderer.renderAllSectionTitles(viewport);

    expect(draw.mock.calls).toEqual([
      ["highlight", "内层"],
      ["title", "内层"],
      ["highlight", "中层"],
      ["title", "中层"],
      ["highlight", "外层"],
      ["title", "外层"],
    ]);
  } finally {
    Settings.sectionBitTitleRenderType = previousMode;
    Settings.sectionBigTitleCameraScaleThreshold = previousThreshold;
    Settings.hideSectionContentsWhenBigTitleActive = previousHide;
  }
});

describe("new group collisions", () => {
  const initialEntityCollision = Settings.isEnableEntityCollision;
  const initialSectionCollision = Settings.isEnableSectionCollision;
  beforeEach(() => {
    Settings.isEnableEntityCollision = true;
    Settings.isEnableSectionCollision = false;
  });
  afterEach(() => {
    Settings.isEnableEntityCollision = initialEntityCollision;
    Settings.isEnableSectionCollision = initialSectionCollision;
  });

  it.each([true, false])(
    "uses the entity collision setting (%s) and records the result in the group step",
    (enabled) => {
      Settings.isEnableEntityCollision = enabled;
      const project = createProjectWithHistory();
      const member = new TextNode(project, { text: "member" });
      const neighbor = new TextNode(project, { text: "neighbor" });
      const before = new Vector(member.rectangle.right + 10, 0);
      neighbor.moveTo(before);
      project.stage.push(member, neighbor);
      project.stageManager.updateReferences();
      project.historyManager = new HistoryManager(project);

      const group = project.sectionPackManager.packEntityToSection([member])!;

      expect(member.rectangle.location).toEqual(Vector.getZero());
      expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(!enabled);
      const after = neighbor.rectangle.location.clone();
      if (enabled) expect(after.x).toBeGreaterThan(before.x);
      else expect(after).toEqual(before);

      project.historyManager.undo();
      expect(project.stageManager.getSections()).toHaveLength(0);
      expect(project.stageManager.get(neighbor.uuid)?.collisionBox.getRectangle().location).toEqual(before);
      expect(project.historyManager.canUndo).toBe(false);
      project.historyManager.redo();
      expect(project.stageManager.get(neighbor.uuid)?.collisionBox.getRectangle().location).toEqual(after);
    },
  );

  it("runs group collision independently of entity collision", () => {
    Settings.isEnableEntityCollision = false;
    Settings.isEnableSectionCollision = true;
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    const neighbor = new TextNode(project, { text: "neighbor" });
    const before = member.rectangle.right + 2 * Section.contentPadding + 5;
    neighbor.moveTo(new Vector(before, 0));
    const sibling = new Section(project, { text: "sibling", children: [neighbor] });
    project.stage.push(member, neighbor, sibling);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);

    const group = project.sectionPackManager.packEntityToSection([member])!;

    expect(neighbor.rectangle.left).toBeGreaterThan(before);
    expect(sibling.rectangle.left - group.rectangle.right).toBeCloseTo(Section.outerMargin);
  });

  it("keeps a gap between a new group and a nearby sibling node", () => {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "Member" });
    const neighbor = new TextNode(project, { text: "Neighbor" });
    neighbor.moveTo(new Vector(member.rectangle.right + Section.contentPadding + 5, 0));
    project.stage.push(member, neighbor);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);

    const group = project.sectionPackManager.packEntityToSection([member])!;

    expect(group.rectangle.right - member.rectangle.right).toBeCloseTo(Section.contentPadding);
    expect(neighbor.rectangle.left - group.rectangle.right).toBeCloseTo(Section.outerMargin);
  });

  it("checks the resized parent group when creating a nested group", () => {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    const parent = new Section(project, { text: "parent", children: [member] });
    const neighbor = new TextNode(project, { text: "neighbor" });
    const before = new Vector(0, parent.rectangle.top - neighbor.rectangle.height - 10);
    neighbor.moveTo(before);
    project.stage.push(parent, member, neighbor);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);

    const group = project.sectionPackManager.packEntityToSection([member])!;

    expect(group.parentSection).toBe(parent);
    expect(member.rectangle.location).toEqual(Vector.getZero());
    expect(neighbor.rectangle.top).toBeLessThan(before.y);
    expect(parent.rectangle.isCollideWith(neighbor.rectangle)).toBe(false);
  });

  it.each([true, false])("checks the expanded ancestor after adding a node to a nested group (%s)", (enabled) => {
    Settings.isEnableEntityCollision = enabled;
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    const inner = new Section(project, { children: [member] });
    const outer = new Section(project, { children: [inner] });
    const neighbor = new TextNode(project, { text: "neighbor" });
    const before = new Vector(outer.rectangle.right + 10, 0);
    neighbor.moveTo(before);
    project.stage.push(member, inner, outer, neighbor);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);

    const uuid = new NodeAdder(project).addConnectPoint(new Vector(inner.rectangle.right - 1, 10), [outer, inner]);

    expect(project.stageManager.get(uuid)).toBe(inner.children[1]);
    expect(outer.rectangle.isCollideWith(neighbor.rectangle)).toBe(!enabled);
    if (enabled) expect(neighbor.rectangle.left).toBeGreaterThan(before.x);
    else expect(neighbor.rectangle.location).toEqual(before);
    project.historyManager.undo();
    expect(project.stageManager.get(uuid)).toBeUndefined();
    expect(project.stageManager.get(neighbor.uuid)?.collisionBox.getRectangle().location).toEqual(before);
  });

  it("separates a sibling group fully covered by an expanded group with group-only collision", () => {
    Settings.isEnableEntityCollision = false;
    Settings.isEnableSectionCollision = true;
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    const added = new TextNode(project, { text: "added" });
    const neighbor = new TextNode(project, { text: "neighbor" });
    added.moveTo(new Vector(600, 300));
    const before = new Vector(300, 120);
    neighbor.moveTo(before);
    const group = new Section(project, { children: [member] });
    const sibling = new Section(project, { children: [neighbor] });
    project.stage.push(group, member, sibling, neighbor, added);
    project.stageManager.updateReferences();
    const expandedBounds = Rectangle.getBoundingRectangle([member.rectangle, added.rectangle], 30);
    expect(sibling.rectangle.isAbsoluteIn(expandedBounds)).toBe(true);

    project.sectionInOutManager.goInSection([added], group);

    expect(added.parentSection).toBe(group);
    expect(group.rectangle.isCollideWith(sibling.rectangle)).toBe(false);
    expect(neighbor.rectangle.location).not.toEqual(before);
  });

  it("checks the final bounds when a node changes groups and moves into place", () => {
    const project = createProjectWithHistory();
    const member = new TextNode(project, { text: "member" });
    const arriving = new TextNode(project, { text: "member" });
    const neighbor = new TextNode(project, { text: "neighbor" });
    const before = new Vector(250, 0);
    neighbor.moveTo(before);
    arriving.moveTo(new Vector(500, 0));
    const group = new Section(project, { children: [member] });
    project.stage.push(group, member, arriving, neighbor);
    project.stageManager.updateReferences();

    project.sectionInOutManager.goInSection([arriving], group, () => {
      expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(true);
      arriving.moveTo(member.rectangle.location);
    });

    expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(false);
    expect(neighbor.rectangle.location).toEqual(before);
  });

  it("checks the final bounds of a group created from a selection rectangle", () => {
    const project = createProjectWithHistory();
    const rectangle = new Rectangle(new Vector(100, 100), new Vector(100, 100));
    const shutDown = vi.fn();
    project.rectangleSelect = { getRectangle: () => rectangle, shutDown } as unknown as Project["rectangleSelect"];
    const neighbor = new TextNode(project, { text: "neighbor" });
    neighbor.moveTo(new Vector(215, 130));
    project.stage.push(neighbor);
    project.stageManager.updateReferences();
    project.historyManager = new HistoryManager(project);

    const group = project.sectionPackManager.createSectionFromSelectionRectangle()!;

    expect(group.children).toHaveLength(2);
    expect(neighbor.rectangle.left).toBeGreaterThan(215);
    expect(group.rectangle.isCollideWith(neighbor.rectangle)).toBe(false);
    expect(shutDown).toHaveBeenCalledOnce();
  });
});

it("deletes a selected node and a separately selected edge in one step", () => {
  const project = createProjectWithHistory();
  const [first, second, third] = ["a", "b", "c"].map((text) => new TextNode(project, { text }));
  const attached = LineEdge.fromTwoEntity(project, first, second);
  const separate = LineEdge.fromTwoEntity(project, second, third);
  first.isSelected = true;
  separate.isSelected = true;
  project.stage.push(first, second, third, attached, separate);
  project.historyManager = new HistoryManager(project);

  project.stageManager.deleteSelectedStageObjects();
  expect(project.stage).toEqual([second, third]);
  project.historyManager.undo();
  expect(project.stage.map((object) => object.uuid)).toEqual([
    first.uuid,
    second.uuid,
    third.uuid,
    attached.uuid,
    separate.uuid,
  ]);
  expect(project.historyManager.canUndo).toBe(false);
  project.historyManager.redo();
  expect(project.stage.map((object) => object.uuid)).toEqual([second.uuid, third.uuid]);
});

describe("StageManager.updateReferences", () => {
  it("replaces unknown edge endpoints with the real entities on stage", () => {
    const source = textNode("source-uuid", 0, 0);
    const target = textNode("target-uuid", 300, 0);
    const edge = lineEdge([unknownEntity("source-uuid"), unknownEntity("target-uuid")]);
    const manager = createStageManager([source, target, edge]);

    manager.updateReferences();

    expect(edge.source).toBe(source);
    expect(edge.target).toBe(target);
    expect(edge.source.unknown).toBe(false);
  });

  it("only replaces the endpoint that is still unknown", () => {
    const source = textNode("source-uuid");
    const edge = lineEdge([source, unknownEntity("target-uuid")]);
    const target = textNode("target-uuid");
    const manager = createStageManager([source, target, edge]);

    manager.updateReferences();

    expect(edge.source).toBe(source);
    expect(edge.target).toBe(target);
  });

  it("keeps unknown endpoints whose uuid is not on stage", () => {
    const edge = lineEdge([unknownEntity("source-uuid"), unknownEntity("missing-uuid")]);
    const manager = createStageManager([textNode("source-uuid"), edge]);

    manager.updateReferences();

    expect(edge.source.unknown).toBe(false);
    expect(edge.target.unknown).toBe(true);
  });

  it("does not resolve endpoints against entities that cannot be connected", () => {
    // PenStroke 是 Entity 但不是 ConnectableEntity，不能作为 Edge 端点
    const penStroke = Object.assign(Object.create(PenStroke.prototype), {
      uuid: "pen-uuid",
      collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(100, 80))]),
    }) as PenStroke;
    const edge = lineEdge([unknownEntity("pen-uuid"), unknownEntity("other-uuid")]);
    const manager = createStageManager([penStroke, edge]);

    manager.updateReferences();

    expect(edge.source.unknown).toBe(true);
  });

  it("rebuilds the section runtime tree", () => {
    const node = textNode("node-uuid", 10, 10);
    const sectionObject = section("section-uuid", [node]);
    const manager = createStageManager([sectionObject, node]);

    manager.updateReferences();

    expect(sectionObject.children).toEqual([node]);
    expect(node.parentSection).toBe(sectionObject);
    expect(manager.getRootSections()).toEqual([sectionObject]);
    expect(manager.getTopLevelEntities()).toEqual([sectionObject]);
    expect(node.sectionDepth).toBe(1);
  });

  it("assigns symmetric shifting indexes to multi-edges of the same geometry group", () => {
    const source = textNode("a", 0, 0);
    const target = textNode("b", 300, 0);
    const first = lineEdge([source, target], "11111111-1111-1111-1111-111111111111");
    const second = lineEdge([target, source], "22222222-2222-2222-2222-222222222222");
    const selfLoop = lineEdge([source, source], "33333333-3333-3333-3333-333333333333");
    const manager = createStageManager([source, target, first, second, selfLoop]);

    manager.updateReferences();

    expect([first.shiftingIndex, second.shiftingIndex].sort()).toEqual([-1, 1]);
    expect(selfLoop.shiftingIndex).toBe(0);
  });

  it("preserves distinct ports for parallel edges and resumes automatic sides when only one remains", () => {
    const source = textNode("a");
    const target = textNode("b", -300);
    const first = lineEdge([source, target]);
    first.sourceRectangleRate = new Vector(0.99, 0.5);
    first.targetRectangleRate = new Vector(0.01, 0.5);
    const second = lineEdge([target, source]);
    const stage = [source, target, first, second];
    const manager = createStageManager(stage);

    manager.updateReferences();
    expect(first.shiftingIndex).toBe(0);
    expect(first.bodyLine.start).toEqual(new Vector(100, 40));
    expect(second.bodyLine.end).toEqual(new Vector(0, 40));

    stage.pop();
    manager.updateReferences();
    expect(first.bodyLine.start).toEqual(new Vector(0, 40));
  });

  it("pins manually chosen sides and restores automatic anchoring when both are reset", () => {
    const source = textNode("a");
    const target = textNode("b", -300);
    const edge = lineEdge([source, target]);
    const manager = createStageManager([source, target, edge]);

    manager.changeEdgesConnectLocation([edge], Direction.Right, true);
    manager.changeEdgesConnectLocation([edge], Direction.Left);
    expect(edge.bodyLine.start).toEqual(new Vector(100, 40));
    expect(edge.bodyLine.end).toEqual(new Vector(-300, 40));

    manager.changeEdgesConnectLocation([edge], null, true);
    manager.changeEdgesConnectLocation([edge], null);
    expect(edge.fixedEndpoints).toBeUndefined();
    expect(edge.bodyLine.start).toEqual(new Vector(0, 40));
    expect(edge.bodyLine.end).toEqual(new Vector(-200, 40));
  });

  it("scans the association list once regardless of entity count", () => {
    // 回归护栏：修复前每个实体都会触发一次全量关系扫描，调用次数随实体数线性增长（O(N*E)）
    const stage: object[] = [];
    for (let i = 0; i < 200; i++) {
      const node = textNode(`node-${i}`, i, 0);
      stage.push(node, lineEdge([node, node]));
    }
    const manager = createStageManager(stage);
    const associationsSpy = vi.spyOn(StageManager.prototype, "getAssociations");

    manager.updateReferences();

    expect(associationsSpy).toHaveBeenCalledOnce();
    associationsSpy.mockRestore();
  });
});
