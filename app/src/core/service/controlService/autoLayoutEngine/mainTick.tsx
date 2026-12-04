import { Project, service } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { getLayoutItem, getLayoutScope } from "@/core/stage/stageManager/basicMethods/sectionLayout";
import { ConnectableEntity, type DiagramLayout } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { Edge, type PreservedGraphLayout } from "@/core/stage/stageObject/association/Edge";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Direction } from "@/types/directions";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { toast } from "sonner";
import {
  approachesMindMapLeafVertically,
  fishboneAxisPoint,
  getMindMapSiblingRows,
  getTreeDiagramDirection,
  isOrthogonalDiagram,
  layoutManagedDiagram,
  layoutVerticalMindMap,
  mindMapDepthScale,
  mindMapSpacing,
  packMindMapSiblingRows,
  type DiagramPlan,
  type FishboneRoute,
  type MindMapBranch,
  type TreeDiagramDirection,
  usesDiagramUnderlines,
} from "./directedLayouts";

export type DAGLayoutResult = {
  movedCount: number;
  internalEdgeCount: number;
};

type MindMapNode = { id: string; rectangle: Rectangle };
type MindMapNeighbors = Map<string, Map<string, Direction | undefined>>;
export type GraphLayout = Exclude<PreservedGraphLayout, "dag">;
export type MindMapGrowthNode = { text: string; parentIndex?: number };
type DiagramOptions = { register?: boolean; root?: ConnectableEntity; anchor?: ConnectableEntity };
type DiagramSnapshot = {
  bounds: Map<ConnectableEntity, Rectangle>;
  edges: Map<
    Edge,
    {
      source: ConnectableEntity;
      target: ConnectableEntity;
      port: Vector;
      fixed: boolean;
      text: string;
      arrowType?: string;
    }
  >;
};

const mindMapFontStep = 1;
const mindMapMaxFontReduction = 2;

export function mindMapChildFontLevel(parent: ConnectableEntity) {
  const level = parent instanceof TextNode ? parent.fontScaleLevel : 0;
  const minimum = -mindMapMaxFontReduction;
  return level <= minimum ? level : Math.max(minimum, level - mindMapFontStep);
}

function getMindMapTreeLinks(edges: readonly Edge[]) {
  const children = new Map<ConnectableEntity, Set<ConnectableEntity>>();
  const parents = new Map<ConnectableEntity, Set<ConnectableEntity>>();
  for (const edge of edges) {
    if (edge instanceof LineEdge && edge.lineType === "dashed") continue;
    const { source, target } = edge;
    if (!children.has(source)) children.set(source, new Set());
    if (!parents.has(target)) parents.set(target, new Set());
    children.get(source)!.add(target);
    parents.get(target)!.add(source);
  }
  return { children, parents };
}

function getLayoutDirection(x: number, y: number): Direction | undefined {
  if (!x && !y) return;
  if (Math.abs(x) >= Math.abs(y)) return x > 0 ? Direction.Right : Direction.Left;
  return y > 0 ? Direction.Down : Direction.Up;
}

function offsetOutside(value: number, min: number, max: number): number {
  return value - Math.max(min, Math.min(value, max));
}

@service("autoLayout")
export class AutoLayout {
  constructor(private readonly project: Project) {}

  private diagramSnapshots = new Map<ConnectableEntity, DiagramSnapshot>();
  private mindMapTopics = new Map<TextNode, boolean>();

  public applyFishbone(entities: ConnectableEntity[], root?: ConnectableEntity): boolean {
    return this.applyManagedDiagram(entities, "fishbone", root);
  }

  public applyManagedDiagram(entities: ConnectableEntity[], layout: DiagramLayout, root?: ConnectableEntity): boolean {
    const focus = root;
    const scope = getLayoutScope(entities);
    const existing =
      focus &&
      [...this.getManagedDiagrams()].find(
        ([diagramRoot, { bounds }]) => bounds.has(focus) && (diagramRoot.parentSection ?? null) === scope,
      );
    if (existing) {
      root = existing[0];
      entities = [...existing[1].bounds.keys()];
    }
    const applied = this.applyGraphLayout(entities, layout, this.project.stageManager.getEdges(), false, 0, undefined, {
      register: true,
      root,
    });
    if (applied) {
      this.project.historyManager.recordStep();
    }
    return applied;
  }

  private getManagedDiagrams() {
    const nodes = this.project.stageManager?.getConnectableEntity?.() ?? [];
    const roots = nodes.filter((node) => node.diagramLayout);
    const diagrams = new Map<ConnectableEntity, DiagramSnapshot>();
    if (!roots.length) return diagrams;

    const nodeSet = new Set(nodes);
    const outgoing = new Map<ConnectableEntity, { edge: Edge; target: ConnectableEntity }[]>();
    for (const edge of this.project.stageManager?.getEdges?.() ?? []) {
      if (edge.source === edge.target || ("lineType" in edge && edge.lineType === "dashed")) continue;
      if (!nodeSet.has(edge.source) || !nodeSet.has(edge.target)) continue;
      // 跨组连线在共同分组范围内以分组为端点，组内遍历只沿本层连线继续。
      const scope = getLayoutScope([edge.source, edge.target]);
      const source = getLayoutItem(edge.source, scope);
      const target = getLayoutItem(edge.target, scope);
      if (!source || !target || source === target) continue;
      const edges = outgoing.get(source);
      const link = { edge, target };
      if (edges) edges.push(link);
      else outgoing.set(source, [link]);
    }
    const owners = new Map(roots.map((root) => [root, root]));
    for (const root of roots) {
      const bounds = new Map<ConnectableEntity, Rectangle>();
      const edges: DiagramSnapshot["edges"] = new Map();
      const pending = new Set([root]);
      for (const node of pending) {
        bounds.set(node, node.collisionBox.getRectangle());
        for (const { edge, target } of outgoing.get(node) ?? []) {
          const owner = owners.get(target);
          if (owner && owner !== root) continue;
          owners.set(target, root);
          pending.add(target);
          edges.set(edge, {
            source: node,
            target,
            port: edge.sourceRectangleRate.clone(),
            fixed: edge instanceof LineEdge && edge.fixedEndpoints === true,
            text: edge.text,
            arrowType: edge instanceof LineEdge ? edge.arrowType : undefined,
          });
        }
      }
      diagrams.set(root, { bounds, edges });
    }
    return diagrams;
  }

  public resetDiagramTracking(migrate = false) {
    this.diagramSnapshots = this.getManagedDiagrams();
    if (migrate) {
      const edges = (this.project.stageManager?.getLineEdges?.() ?? []).filter(
        (edge) => edge.graphLayout === "fishbone" && edge.fishboneRoute,
      );
      const children = new Set(edges.map((edge) => edge.target));
      const registeredMembers = new Set(
        [...this.diagramSnapshots.values()].flatMap(({ bounds }) => [...bounds.keys()]),
      );
      let migrated = false;
      for (const edge of edges) {
        if (edge.fishboneRoute !== "spine" || children.has(edge.source) || registeredMembers.has(edge.source)) continue;
        edge.source.diagramLayout ??= "fishbone";
        migrated = true;
      }
      if (migrated) this.diagramSnapshots = this.getManagedDiagrams();

      const ordered = [...this.diagramSnapshots].sort(([a], [b]) => b.sectionDepth - a.sectionDepth);
      let reflowed = false;
      for (const [root, { edges, bounds }] of ordered) {
        const layout = root.diagramLayout!;
        const links = [...edges.keys()];
        if (!links.some((edge) => edge instanceof LineEdge && edge.needsLayoutLabelSpace(layout))) continue;
        if (this.applyGraphLayout([...bounds.keys()], layout, links, false, 0, undefined, { root })) reflowed = true;
      }
      if (reflowed) this.diagramSnapshots = this.getManagedDiagrams();
    }
    this.mindMapTopics.clear();
    for (const [root, { edges, bounds }] of this.diagramSnapshots) {
      if (!usesDiagramUnderlines(root.diagramLayout)) continue;
      if (root.diagramLayout === "bilateralMindMap") {
        for (const item of bounds.keys()) {
          if (item instanceof TextNode) this.mindMapTopics.set(item, false);
        }
      }
      for (const edge of edges.keys()) {
        if (!(edge instanceof LineEdge) || edge.graphLayout !== root.diagramLayout) continue;
        const topic = edge.layoutEndpoints?.[1];
        if (topic instanceof TextNode) this.mindMapTopics.set(topic, true);
      }
    }
  }

  public isUnderlinedMindMapTopic(node: TextNode): boolean {
    return this.mindMapTopics.get(node) === true;
  }

  public isBilateralMindMapTopic(node: TextNode): boolean {
    return this.mindMapTopics.has(node);
  }

  public reflowDiagrams() {
    const diagrams = this.getManagedDiagrams();
    const routed = new Set<Edge>();
    const formerlyRouted = new Set([...this.diagramSnapshots.values()].flatMap(({ edges }) => [...edges.keys()]));
    let viewportAnchor: { node: ConnectableEntity; center: Vector } | undefined;
    let viewportPriority = -1;
    const ordered = [...diagrams].sort(([first], [second]) => second.sectionDepth - first.sectionDepth);
    for (const [root, diagram] of ordered) {
      for (const edge of diagram.edges.keys()) routed.add(edge);
      const previous =
        this.diagramSnapshots.get(root) ??
        [...this.diagramSnapshots].find(([oldRoot]) => oldRoot.uuid === root.uuid)?.[1];
      if (!previous) continue;
      const moved: ConnectableEntity[] = [];
      const resized: ConnectableEntity[] = [];
      const linked = new Set<ConnectableEntity>();
      for (const node of diagram.bounds.keys()) {
        const rect = node.collisionBox.getRectangle();
        const before = previous.bounds.get(node);
        if (!before || !rect.size.nearlyEqual(before.size, 1e-6)) resized.push(node);
        else if (!rect.location.nearlyEqual(before.location, 1e-6)) moved.push(node);
      }
      for (const [edge, after] of diagram.edges) {
        const before = previous.edges.get(edge);
        if (
          !before ||
          before.source !== after.source ||
          before.target !== after.target ||
          !before.port.equals(after.port) ||
          before.fixed !== after.fixed
        ) {
          linked.add(after.target);
          if (before && (!before.port.equals(after.port) || before.fixed !== after.fixed) && edge instanceof LineEdge) {
            edge.fishboneDirection = undefined;
          }
        } else if (edge instanceof LineEdge && (before.text !== after.text || before.arrowType !== after.arrowType)) {
          linked.add(after.source);
        }
      }
      for (const [edge, { source, target }] of previous.edges) {
        if (!diagram.edges.has(edge)) linked.add(diagram.bounds.has(target) ? target : source);
      }
      if (!resized.length && !linked.size && !moved.length) continue;
      const changed = [...new Set([...resized, ...linked, ...moved])].filter((node) => diagram.bounds.has(node));
      const anchor =
        changed.find((node) => node.isSelected && (!(node instanceof Section) || !resized.includes(node))) ??
        changed.find((node) => !(node instanceof Section)) ??
        root;
      const beforeLayout = anchor.collisionBox.getRectangle().center;
      this.applyGraphLayout(
        [...diagram.bounds.keys()],
        root.diagramLayout!,
        [...diagram.edges.keys()],
        false,
        0,
        undefined,
        { root, anchor },
      );
      const priority = Number(anchor.isSelected) + Number(resized.includes(anchor) || linked.has(anchor));
      if (priority > viewportPriority) {
        viewportPriority = priority;
        viewportAnchor = { node: anchor, center: beforeLayout };
      }
    }
    for (const edge of this.project.stageManager?.getEdges?.() ?? []) {
      if (routed.has(edge)) continue;
      let wasRouted = formerlyRouted.has(edge);
      if (edge instanceof LineEdge) {
        wasRouted ||= edge.fishboneRoute !== undefined || edge.fishboneDirection !== undefined;
        edge.fishboneOrder = undefined;
        edge.fishboneRoute = undefined;
        edge.fishboneDirection = undefined;
        edge.mindMapSide = undefined;
        edge.mindMapOrder = undefined;
      }
      if (wasRouted && edge.graphLayout === "fishbone") edge.graphLayout = undefined;
      if (isOrthogonalDiagram(edge.graphLayout)) edge.graphLayout = undefined;
    }
    const camera = this.project.camera;
    const viewportDelta = viewportAnchor?.node.collisionBox.getRectangle().center.subtract(viewportAnchor.center);
    if (camera && viewportDelta && !viewportDelta.isZero()) {
      camera.location = camera.location.add(viewportDelta);
      if (camera.targetLocationByScale) camera.targetLocationByScale = camera.targetLocationByScale.add(viewportDelta);
    }
    this.resetDiagramTracking();
  }

  public isInFishboneDiagram(node: ConnectableEntity): boolean {
    return this.isInManagedDiagram(node, "fishbone");
  }

  public isInManagedDiagram(node: ConnectableEntity, layout: DiagramLayout): boolean {
    return [...this.diagramSnapshots].some(([root, { bounds }]) => root.diagramLayout === layout && bounds.has(node));
  }

  public cancelManagedDiagrams(nodes: ConnectableEntity[], layout: DiagramLayout): boolean {
    const diagrams = [...this.getManagedDiagrams()];
    const selection = new Set<(typeof diagrams)[number]>();
    for (const node of nodes) {
      const diagram = diagrams.find(([root, { bounds }]) => root.diagramLayout === layout && bounds.has(node));
      if (!diagram) return false;
      selection.add(diagram);
    }
    if (!selection.size) return false;
    for (const [root, { edges }] of selection) {
      root.diagramLayout = undefined;
      for (const edge of edges.keys()) {
        if (edge.graphLayout !== layout) continue;
        edge.graphLayout = undefined;
        if (!(edge instanceof LineEdge)) continue;
        edge.fishboneRoute = undefined;
        edge.fishboneDirection = undefined;
        edge.fishboneOrder = undefined;
        edge.mindMapSide = undefined;
        edge.mindMapOrder = undefined;
      }
    }
    this.project.historyManager.recordStep();
    return true;
  }

  public reorderDiagramOnDrop(node: Entity): boolean {
    if (!(node instanceof ConnectableEntity) || !this.diagramSnapshots.size) return false;
    for (const [root, diagram] of this.getManagedDiagrams()) {
      const layout = root.diagramLayout!;
      const orthogonal = isOrthogonalDiagram(layout);
      const members = [...diagram.bounds.keys()];
      const scope = getLayoutScope(members);
      if (getLayoutItem(node, scope) !== node) continue;
      const edges = [...diagram.edges.keys()].filter((edge) => edge instanceof LineEdge);
      const layoutRoot = getLayoutItem(root, scope);
      const directionOf = (edge: LineEdge) => {
        if (orthogonal) return edge.graphLayout === layout ? edge.mindMapSide : undefined;
        if (edge.fishboneDirection !== undefined) return edge.fishboneDirection;
        if (edge.fishboneRoute) return Direction.Right;
        if (edge.graphLayout !== "fishbone" || getLayoutItem(edge.source, scope) !== layoutRoot) return;
        const port = Edge.getNormalVectorByRate(edge.sourceRectangleRate);
        return (port && getLayoutDirection(port.x, port.y)) ?? Direction.Right;
      };
      const parentEdge = edges.find((edge) => {
        const source = getLayoutItem(edge.source, scope);
        return (
          source && source !== node && directionOf(edge) !== undefined && getLayoutItem(edge.target, scope) === node
        );
      });
      if (!parentEdge) continue;
      const parent = getLayoutItem(parentEdge.source, scope)!;
      const direction = directionOf(parentEdge)!;
      const canChangeSide = layout === "bilateralMindMap" && parent === layoutRoot;
      const byTarget = new Map<ConnectableEntity, LineEdge>();
      for (const edge of edges) {
        const side = directionOf(edge);
        if (
          side === undefined ||
          (!canChangeSide && side !== direction) ||
          getLayoutItem(edge.source, scope) !== parent
        )
          continue;
        const target = getLayoutItem(edge.target, scope);
        if (
          target &&
          target !== parent &&
          !target.isHiddenBySectionCollapse &&
          !target.nearestLockedAncestorSection &&
          !(target instanceof Section && target.locked) &&
          !byTarget.has(target)
        ) {
          byTarget.set(target, edge);
        }
      }
      if (!byTarget.has(node) || (!orthogonal && byTarget.size < 2)) return false;

      const orderOf = (edge: LineEdge) => (orthogonal ? edge.mindMapOrder : edge.fishboneOrder) ?? Infinity;
      const siblings = [...byTarget].sort(([, a], [, b]) => orderOf(a) - orderOf(b)).map(([target]) => target);
      const previous = this.diagramSnapshots.get(root);
      if (orthogonal) {
        const before = (target: ConnectableEntity) => previous?.bounds.get(target) ?? diagram.bounds.get(target)!;
        const drop = diagram.bounds.get(node)!.center;
        const origin = before(node).center;
        const rootX = before(parent).center.x;
        let side = parentEdge.mindMapSide!;
        if (canChangeSide && drop.x !== rootX) side = drop.x < rootX ? Direction.Left : Direction.Right;
        const currentOrder = siblings.filter((target) => directionOf(byTarget.get(target)!) === side);
        const peers = currentOrder.filter((target) => target !== node);
        const crossAxis = direction === Direction.Down ? "x" : "y";
        const index = peers.findIndex((target) => {
          const coordinate = before(target).center[crossAxis];
          return (
            coordinate > drop[crossAxis] || (coordinate === drop[crossAxis] && drop[crossAxis] <= origin[crossAxis])
          );
        });
        peers.splice(index < 0 ? peers.length : index, 0, node);
        if (side !== direction || peers.some((target, i) => target !== currentOrder[i])) {
          for (const edge of edges) {
            if (
              getLayoutItem(edge.source, scope) === parent &&
              getLayoutItem(edge.target, scope) === node &&
              edge.mindMapSide !== undefined
            )
              edge.mindMapSide = side;
          }
          peers.forEach((target, i) => (byTarget.get(target)!.mindMapOrder = i));
        }
        this.applyGraphLayout(members, layout, [...diagram.edges.keys()], false, 0, undefined, { root });
        const updated = this.getManagedDiagrams().get(root);
        if (updated) this.diagramSnapshots.set(root, updated);
        return true;
      }
      const alongSpine = parent === layoutRoot || [...byTarget.values()].some((edge) => edge.fishboneRoute === "spine");
      const center = (rect: Rectangle) => fishboneAxisPoint(rect.center, direction);
      const position = (target: ConnectableEntity) =>
        center(previous?.bounds.get(target) ?? diagram.bounds.get(target)!);
      const drop = center(diagram.bounds.get(node)!);
      const oldIndex = siblings.indexOf(node);
      const spineY = position(parent).y;
      const oldSide = Math.sign(position(node).y - spineY);
      const dropSide = Math.sign(drop.y - spineY);
      const reordered = [...siblings];
      if (alongSpine && dropSide && dropSide !== oldSide) {
        // 跨主干时交换对侧最近的分支，避免两者之间的其他分支跟着翻边。
        let closest = Infinity;
        let swapIndex = oldIndex;
        for (const [index, target] of siblings.entries()) {
          const point = position(target);
          if (Math.sign(point.y - spineY) !== dropSide) continue;
          const distance = Math.abs(point.x - drop.x);
          if (distance < closest) {
            closest = distance;
            swapIndex = index;
          }
        }
        reordered[oldIndex] = siblings[swapIndex];
        reordered[swapIndex] = node;
      } else {
        const slots = siblings.flatMap((target, index) =>
          !alongSpine || Math.sign(position(target).y - spineY) === oldSide ? [index] : [],
        );
        const axis = alongSpine ? "x" : "y";
        // 次级分支从主干往外排列，另一侧的坐标顺序相反。
        const sign = alongSpine || position(siblings[0]).y <= position(siblings.at(-1)!).y ? 1 : -1;
        const origin = sign * position(node)[axis];
        const destination = sign * drop[axis];
        const peers = slots.map((index) => siblings[index]).filter((target) => target !== node);
        const index = peers.filter((target) => {
          const coordinate = sign * position(target)[axis];
          return coordinate < destination || (coordinate === destination && destination > origin);
        }).length;
        peers.splice(index, 0, node);
        slots.forEach((slot, index) => (reordered[slot] = peers[index]));
      }
      if (reordered.some((target, index) => target !== siblings[index])) {
        reordered.forEach((target, index) => {
          byTarget.get(target)!.fishboneOrder = index;
        });
      }
      this.applyGraphLayout(members, "fishbone", [...diagram.edges.keys()], false, 0, undefined, { root });
      this.resetDiagramTracking();
      return true;
    }
    return false;
  }

  public handleDiagramCollision(
    source: Entity,
    target: Entity,
    sourceBounds: Rectangle,
    protectedEntities?: Set<Entity>,
  ): boolean {
    if (!this.diagramSnapshots.size) return false;
    const diagrams = this.getManagedDiagrams();
    if (source instanceof ConnectableEntity && [...diagrams.values()].some(({ bounds }) => bounds.has(source)))
      return true;
    if (!(target instanceof ConnectableEntity)) return false;
    const diagram = [...diagrams.values()].find(({ bounds }) => bounds.has(target));
    if (!diagram) return false;
    if (target.isHiddenBySectionCollapse) return true;
    const members = [...diagram.bounds.keys()].filter((node) => !node.isHiddenBySectionCollapse);
    const memberSet = new Set<Entity>(members);
    if (
      members.some(
        (node) =>
          protectedEntities?.has(node) || node.nearestLockedAncestorSection || (node instanceof Section && node.locked),
      )
    )
      return true;
    const insideDiagram = (entity: Entity) => {
      for (let item: Entity | null = entity; item; item = item.parentSection) {
        if (memberSet.has(item)) return true;
      }
      return false;
    };
    const ancestors = new Set<Section>();
    for (const node of members) {
      for (let section = node.parentSection; section; section = section.parentSection) ancestors.add(section);
    }
    const obstacles = this.project.stageManager
      .getEntities()
      .filter(
        (node) =>
          node !== source &&
          !(node instanceof Section && ancestors.has(node)) &&
          !node.isHiddenBySectionCollapse &&
          !insideDiagram(node) &&
          !("isBackground" in node && node.isBackground),
      )
      .map((node) => node.collisionBox.getRectangle());
    const bounds = Rectangle.getBoundingRectangle(members.map((node) => diagram.bounds.get(node)!));
    const delta = this.getDiagramCollisionShift(bounds, [sourceBounds, ...obstacles]);
    this.project.sectionMoveDepth++;
    try {
      for (const node of members) {
        protectedEntities?.add(node);
        const location = diagram.bounds.get(node)!.location.add(delta);
        if (node.parentSection && insideDiagram(node.parentSection)) continue;
        if (node instanceof Section) node.moveTo(location, new Set());
        else node.moveTo(location);
      }
    } finally {
      this.project.sectionMoveDepth--;
      for (const section of [...ancestors].sort((a, b) => b.sectionDepth - a.sectionDepth))
        section.adjustLocationAndSize();
    }
    return true;
  }

  /**
   * DAG布局算法输入数据结构
   */
  private getDAGLayoutInput(entities: ConnectableEntity[]): {
    nodes: Array<{ id: string; rectangle: Rectangle }>;
    edges: Array<{ from: string; to: string }>;
  } {
    // 构建节点映射，使用UUID作为唯一标识
    const nodeMap = new Map<string, ConnectableEntity>();
    const nodes = entities.map((entity) => {
      nodeMap.set(entity.uuid, entity);
      return {
        id: entity.uuid,
        rectangle: entity.collisionBox.getRectangle(),
      };
    });

    // 构建边关系
    const edges: Array<{ from: string; to: string }> = [];
    for (const entity of entities) {
      const children = this.project.graphMethods.nodeChildrenArray(entity);
      for (const child of children) {
        // 只包含选中实体之间的连接
        if (nodeMap.has(child.uuid)) {
          edges.push({
            from: entity.uuid,
            to: child.uuid,
          });
        }
      }
    }

    return { nodes, edges };
  }

  /**
   * DAG布局算法接口
   * @param input 包含节点和边的DAG结构
   * @returns 每个节点的新位置 { [nodeId: string]: Vector }
   */
  private computeDAGLayout(input: {
    nodes: Array<{ id: string; rectangle: Rectangle }>;
    edges: Array<{ from: string; to: string }>;
  }): { [nodeId: string]: Vector } {
    const { nodes, edges } = input;
    // 先对节点进行拓扑排序并计算层数
    const { order: topologicalOrder, levels } = this.topologicalSort(nodes, edges);

    // 根据层数对节点进行分组
    const nodesByLevel: Map<number, string[]> = new Map();
    levels.forEach((level, nodeId) => {
      if (!nodesByLevel.has(level)) {
        nodesByLevel.set(level, []);
      }
      nodesByLevel.get(level)?.push(nodeId);
    });

    // 创建节点ID到节点信息的映射
    const nodeMap: Map<string, { id: string; rectangle: Rectangle }> = new Map();
    nodes.forEach((node) => {
      nodeMap.set(node.id, node);
    });

    // 计算每个节点的新位置
    const newPositions: { [nodeId: string]: Vector } = {};

    // 定义层间距和节点间距
    const horizontalSpacing = 150; // 层与层之间的基本水平间距
    const verticalSpacing = 100; // 同一层节点之间的垂直间距

    // 处理第一个节点（拓扑序第一个）
    if (topologicalOrder.length > 0) {
      const firstNodeId = topologicalOrder[0];
      const firstNode = nodeMap.get(firstNodeId)!;
      // 第一个节点位置保持不变
      newPositions[firstNodeId] = firstNode.rectangle.location;

      // 获取第一个节点的初始位置，作为所有层第一个元素的水平参考点
      const firstNodePos = newPositions[firstNodeId];
      const baseY = firstNodePos.y;

      // 计算每层的最长矩形宽度
      const maxLevel = Math.max(...Array.from(levels.values()));
      const levelMaxWidths: Map<number, number> = new Map();

      for (let level = 0; level <= maxLevel; level++) {
        const nodesInLevel = nodesByLevel.get(level) || [];
        let maxWidth = 0;

        for (const nodeId of nodesInLevel) {
          const node = nodeMap.get(nodeId)!;
          const nodeWidth = node.rectangle.width;
          if (nodeWidth > maxWidth) {
            maxWidth = nodeWidth;
          }
        }

        levelMaxWidths.set(level, maxWidth);
      }

      // 计算每层的水平偏移，考虑前一层的最长矩形宽度
      const levelOffsets: Map<number, number> = new Map();
      levelOffsets.set(0, firstNodePos.x); // 第一层的偏移就是第一个节点的x坐标

      for (let level = 1; level <= maxLevel; level++) {
        // 前一层的偏移
        const prevOffset = levelOffsets.get(level - 1) || 0;
        // 前一层的最长矩形宽度
        const prevMaxWidth = levelMaxWidths.get(level - 1) || 0;
        // 当前层的偏移 = 前一层偏移 + 前一层最长宽度 + 水平间距
        const currentOffset = prevOffset + prevMaxWidth + horizontalSpacing;
        levelOffsets.set(level, currentOffset);
      }

      // 按层数处理所有节点
      for (let level = 0; level <= maxLevel; level++) {
        const nodesInLevel = nodesByLevel.get(level) || [];
        if (nodesInLevel.length === 0) continue;

        // 计算当前层的水平位置
        const levelX = levelOffsets.get(level) || 0;

        // 处理当前层的所有节点
        for (let i = 0; i < nodesInLevel.length; i++) {
          const currentNodeId = nodesInLevel[i];

          // 如果是第一层第一个节点，已经处理过，跳过
          if (level === 0 && i === 0) continue;

          // 计算垂直位置：基于第一层第一个节点的y坐标加上垂直间距
          // 同一层的节点在垂直方向上排列
          const newY = baseY + i * verticalSpacing;

          // 设置节点位置
          newPositions[currentNodeId] = new Vector(levelX, newY);
        }
      }
    }

    return newPositions;
  }

  /**
   * 使用Kahn算法对DAG进行拓扑排序，并计算节点层数
   * @param nodes 节点数组
   * @param edges 边数组
   * @returns 包含拓扑排序结果和节点层数映射的对象
   */
  private topologicalSort(
    nodes: Array<{ id: string; rectangle: Rectangle }>,
    edges: Array<{ from: string; to: string }>,
  ): { order: string[]; levels: Map<string, number> } {
    // 构建邻接表和入度映射
    const adjacencyList: Map<string, string[]> = new Map();
    const inDegree: Map<string, number> = new Map();
    // 用于存储每个节点的层数
    const levels: Map<string, number> = new Map();

    // 初始化邻接表、入度和层数
    nodes.forEach((node) => {
      adjacencyList.set(node.id, []);
      inDegree.set(node.id, 0);
      levels.set(node.id, 0); // 初始层数设为0
    });

    // 填充邻接表和计算入度
    edges.forEach((edge) => {
      const { from, to } = edge;
      // 添加边到邻接表
      adjacencyList.get(from)?.push(to);
      // 增加目标节点的入度
      inDegree.set(to, (inDegree.get(to) || 0) + 1);
    });

    // 初始化队列，加入所有入度为0的节点
    const queue: string[] = [];
    inDegree.forEach((degree, nodeId) => {
      if (degree === 0) {
        queue.push(nodeId);
        levels.set(nodeId, 0); // 入度为0的节点层数为0
      }
    });

    const result: string[] = [];

    // 执行拓扑排序
    while (queue.length > 0) {
      const current = queue.shift()!;
      result.push(current);
      // 获取当前节点的层数
      const currentLevel = levels.get(current)!;

      // 遍历当前节点的所有邻居
      const neighbors = adjacencyList.get(current) || [];
      neighbors.forEach((neighbor) => {
        // 减少邻居的入度
        const newDegree = (inDegree.get(neighbor) || 0) - 1;
        inDegree.set(neighbor, newDegree);

        // 计算邻居节点的层数，取当前计算值与已有值的最大值
        const neighborLevel = Math.max(levels.get(neighbor) || 0, currentLevel + 1);
        levels.set(neighbor, neighborLevel);

        // 如果入度变为0，加入队列
        if (newDegree === 0) {
          queue.push(neighbor);
        }
      });
    }

    // 检查是否存在环（如果结果长度不等于节点数，说明存在环）
    if (result.length !== nodes.length) {
      console.warn("DAG布局警告：图中存在环，拓扑排序结果可能不完整");
      // 可以选择返回部分结果或抛出错误，这里选择返回部分结果
    }

    return { order: result, levels };
  }

  /**
   * DAG布局主函数
   * @param entities 选中的实体列表
   */
  public autoLayoutDAG(entities: ConnectableEntity[]): DAGLayoutResult {
    const input = this.getDAGLayoutInput(entities);
    const newPositions = this.computeDAGLayout(input);
    const nodeMap = new Map<string, ConnectableEntity>();
    entities.forEach((entity) => nodeMap.set(entity.uuid, entity));
    const previousLayouts = new Map(
      this.project.stageManager
        .getEdges()
        .filter(
          (edge) => edge.source !== edge.target && newPositions[edge.source.uuid] && newPositions[edge.target.uuid],
        )
        .map((edge) => [edge, edge.graphLayout]),
    );
    const previousLocations = new Map(
      entities.map((entity) => [entity, entity.collisionBox.getRectangle().location.clone()]),
    );
    const previousSectionCollision = Settings.isEnableSectionCollision;
    Settings.isEnableSectionCollision = false;

    try {
      for (const [nodeId, position] of Object.entries(newPositions)) {
        const entity = nodeMap.get(nodeId);
        if (entity) {
          entity.moveTo(position);
        }
      }

      this.setGraphLayout(previousLayouts.keys(), "dag");
      for (const node of entities) node.diagramLayout = undefined;
      this.project.historyManager.recordStep();
    } catch (error) {
      for (const [entity, location] of previousLocations) {
        entity.moveTo(location);
      }
      for (const [edge, layout] of previousLayouts) edge.graphLayout = layout;
      throw error;
    } finally {
      Settings.isEnableSectionCollision = previousSectionCollision;
    }

    toast.success("DAG布局已应用");
    return { movedCount: Object.keys(newPositions).length, internalEdgeCount: input.edges.length };
  }

  public autoLayoutMindMap(entities: ConnectableEntity[]): boolean {
    return this.autoLayoutGraph(entities, "mindMap");
  }

  public growMindMap(root: ConnectableEntity, entries: readonly MindMapGrowthNode[], newRoot = false): TextNode[] {
    if (newRoot) this.fitMindMapItem(root);
    if (!entries.length) return [];
    const adjacent = this.project.stageManager
      .getEdges()
      .filter((edge) => edge.source === root || edge.target === root);
    const relation = adjacent.find((edge) => edge.graphLayout === "mindMap" && edge.target === root) ?? adjacent[0];
    const delta = relation?.target.collisionBox
      .getRectangle()
      .center.subtract(relation.source.collisionBox.getRectangle().center);
    const direction = (delta && getLayoutDirection(delta.x, delta.y)) ?? Direction.Right;
    const vertical = direction === Direction.Up || direction === Direction.Down;
    const sign = direction === Direction.Up || direction === Direction.Left ? -1 : 1;
    const section = root.parentSection;
    const created: TextNode[] = [];
    const edges: LineEdge[] = [];
    for (const { text, parentIndex } of entries) {
      const parent = parentIndex === undefined ? root : created[parentIndex];
      const node = new TextNode(this.project, {
        text,
        fontScaleLevel: mindMapChildFontLevel(parent),
        borderStyle: Settings.textNodeInitBorderStyle,
      });
      const bounds = parent.collisionBox.getRectangle();
      const rect = node.collisionBox.getRectangle();
      const axis = vertical ? "y" : "x";
      const across = vertical ? "x" : "y";
      const location = bounds.center.subtract(rect.size.divide(2));
      location[axis] += sign * ((bounds.size[axis] + rect.size[axis]) / 2 + 120);
      location[across] += created.length * 8;
      node.moveTo(location);
      created.push(node);
      edges.push(new LineEdge(this.project, { associationList: [parent, node] }));
    }
    if (!newRoot) this.layoutMindMapExpansion(root, created, edges, direction);
    for (const node of created) this.project.stageManager.add(node, true);
    for (const edge of edges) this.project.stageManager.add(edge, true);
    if (section) section.children.push(...created);
    this.project.stageManager.updateReferences();
    if (newRoot) this.formatMindMap(created, root);
    return created;
  }

  private layoutMindMapExpansion(
    root: ConnectableEntity,
    created: TextNode[],
    edges: LineEdge[],
    preferredDirection: Direction,
  ) {
    const rectangles = new Map([root, ...created].map((node) => [node.uuid, node.collisionBox.getRectangle()]));
    const neighbors: MindMapNeighbors = new Map([...rectangles.keys()].map((id) => [id, new Map()]));
    const outgoing = new Map([...rectangles.keys()].map((id) => [id, new Set<string>()]));
    for (const { source, target } of edges) {
      neighbors.get(source.uuid)!.set(target.uuid, undefined);
      neighbors.get(target.uuid)!.set(source.uuid, undefined);
      outgoing.get(source.uuid)!.add(target.uuid);
    }

    const obstacles: Rectangle[] = [];
    const ancestorBounds: { bounds: Rectangle; siblings: Rectangle[]; padding: number }[] = [];
    for (let item: ConnectableEntity = root; ; ) {
      const parent = item.parentSection;
      const siblings = (parent?.children ?? this.project.stageManager.getTopLevelEntities())
        .filter(
          (node) => node !== item && !node.isHiddenBySectionCollapse && !("isBackground" in node && node.isBackground),
        )
        .map((node) => node.collisionBox.getRectangle());
      obstacles.push(...siblings);
      if (item instanceof Section && item !== root) {
        ancestorBounds.push({ bounds: item.rectangle, siblings, padding: item.contentPadding });
      }
      if (!parent) break;
      item = parent;
    }

    const directions = new Set([preferredDirection, Direction.Right, Direction.Down, Direction.Left, Direction.Up]);
    const rootBounds = rectangles.get(root.uuid)!;
    const fontScale = root instanceof TextNode ? 2 ** (root.fontScaleLevel / 2) : 1;
    const spacingScale = Math.max(0.25, Math.min(1, fontScale) * 0.5);
    const candidates = [...directions].map((direction) => {
      const fanParents = new Map<string, MindMapBranch>();
      neighbors.get(root.uuid)!.forEach((_, id, adjacent) => adjacent.set(id, direction));
      const placements = this.layoutMindMapComponent(
        { id: root.uuid, rectangle: rootBounds },
        neighbors,
        outgoing,
        rectangles,
        fanParents,
        new Set(),
        0,
        direction,
        spacingScale,
      );
      const bounds = Rectangle.getBoundingRectangle(created.map((node) => placements.get(node.uuid)!));
      const shift = this.findMindMapGroupShift(bounds, rootBounds, obstacles, 20, direction);
      let expanded = new Rectangle(bounds.location.add(shift), bounds.size);
      let overlaps = 0;
      for (const { bounds: ancestor, siblings, padding } of ancestorBounds) {
        expanded = Rectangle.getBoundingRectangle([ancestor, expanded.expandFromCenter(padding)]);
        overlaps += siblings.filter(
          (obstacle) => !ancestor.isCollideWith(obstacle) && expanded.isCollideWith(obstacle),
        ).length;
      }
      return {
        placements,
        fanParents,
        shift,
        overlaps,
        distance: shift.magnitude() + (direction === preferredDirection ? 0 : mindMapSpacing.groups),
      };
    });
    const { placements, fanParents, shift } = candidates.reduce((best, candidate) =>
      candidate.overlaps < best.overlaps || (candidate.overlaps === best.overlaps && candidate.distance < best.distance)
        ? candidate
        : best,
    );
    for (const node of created) {
      const bounds = placements.get(node.uuid)!;
      bounds.location = bounds.location.add(shift);
      node.moveTo(bounds.location);
    }
    this.alignMindMapFanPorts(edges, placements, fanParents);
    this.setGraphLayout(edges, "mindMap");
  }

  public formatMindMap(entities: ConnectableEntity[], growthRoot?: ConnectableEntity): boolean {
    const edges = this.project.stageManager.getEdges();
    const links = getMindMapTreeLinks(edges);
    const focus = !growthRoot && entities.length === 1 && !(entities[0] instanceof Section) ? entities[0] : undefined;
    const focusedDepths = new Map<ConnectableEntity, number>();
    if (growthRoot) {
      // 新建整棵树时统一排布，并按分支大小创建分组。
      const ancestors = new Set([growthRoot]);
      let root = growthRoot;
      while (links.parents.get(root)?.size === 1) {
        const parent = links.parents.get(root)!.values().next().value!;
        if (
          ancestors.has(parent) ||
          parent.nearestLockedAncestorSection ||
          parent.isHiddenBySectionCollapse ||
          (parent instanceof Section && parent.locked)
        )
          break;
        ancestors.add(parent);
        root = parent;
      }
      const tree = new Set([root, growthRoot, ...entities]);
      for (const node of tree) {
        for (const child of links.children.get(node) ?? []) {
          if (
            links.parents.get(child)?.size === 1 &&
            !child.isHiddenBySectionCollapse &&
            !child.nearestLockedAncestorSection &&
            !(child instanceof Section && child.locked)
          )
            tree.add(child);
        }
      }
      entities = [...tree];
    } else if (focus) {
      if (focus.nearestLockedAncestorSection || focus.isHiddenBySectionCollapse) return false;
      focusedDepths.set(focus, 0);
      for (const [node, depth] of focusedDepths) {
        for (const neighbor of [...(links.children.get(node) ?? []), ...(links.parents.get(node) ?? [])]) {
          if (
            focusedDepths.has(neighbor) ||
            neighbor.isHiddenBySectionCollapse ||
            neighbor.nearestLockedAncestorSection ||
            (neighbor instanceof Section && neighbor.locked)
          )
            continue;
          focusedDepths.set(neighbor, depth + 1);
        }
      }
      if (focusedDepths.size < 2) return true;
      entities = [...focusedDepths.keys()];
    } else {
      const selected = new Set(entities);
      for (const node of selected) {
        if (
          !(node instanceof Section) ||
          !node.mindMapBranch ||
          node.locked ||
          node.isCollapsed ||
          node.nearestLockedAncestorSection ||
          node.isHiddenBySectionCollapse
        )
          continue;
        for (const child of node.children) {
          if (child instanceof ConnectableEntity) selected.add(child);
        }
      }
      entities = [...selected];
    }

    const { grouped, depths, resized } = this.prepareMindMapBranches(entities, links, focusedDepths);
    if (!growthRoot) for (const node of entities) node.diagramLayout = undefined;
    const scope = getLayoutScope(entities);
    if (
      !growthRoot &&
      !grouped &&
      !resized &&
      !entities.some((node) => node.parentSection && (node.parentSection !== scope || node.parentSection.mindMapBranch))
    ) {
      return this.applyGraphLayout(entities, "mindMap", edges, true, 0, focus);
    }
    const edgesByScope = new Map<Section | null, Edge[]>();
    for (const edge of edges) {
      const parent = getLayoutScope([edge.source, edge.target]);
      if (!edgesByScope.has(parent)) edgesByScope.set(parent, []);
      edgesByScope.get(parent)!.push(edge);
    }
    const selected = new Set(entities);
    const coveredGroups = new Map<Section, boolean>();
    const coversGroup = (group: Section): boolean => {
      const cached = coveredGroups.get(group);
      if (cached !== undefined) return cached;
      const covered = group.children.every((child) => {
        if (!(child instanceof ConnectableEntity) || selected.has(child)) return true;
        if (child instanceof Section) return child.isCollapsed || child.locked || coversGroup(child);
        return !links.children.has(child) && !links.parents.has(child);
      });
      coveredGroups.set(group, covered);
      return covered;
    };
    const passes = new Map<Section | null, Set<ConnectableEntity>>();
    for (const node of entities) {
      for (let item: ConnectableEntity = node; ; ) {
        const parent = item.parentSection ?? null;
        if (
          parent &&
          parent !== scope &&
          !growthRoot &&
          !focus &&
          !parent.mindMapBranch &&
          (!edgesByScope.get(parent)?.some((edge) => !(edge instanceof LineEdge) || edge.lineType !== "dashed") ||
            !coversGroup(parent))
        ) {
          break;
        }
        if (!passes.has(parent)) passes.set(parent, new Set());
        const pass = passes.get(parent)!;
        if (pass.has(item)) break;
        pass.add(item);
        if (!parent || parent === scope) break;
        item = parent;
      }
    }
    // 内部排版完成后，外层仍将每个分组作为一个整体移动。
    passes.set(scope, new Set(entities.map((node) => getLayoutItem(node, scope)!)));
    for (const [parent, items] of [...passes].sort(([a], [b]) => (b?.sectionDepth ?? -1) - (a?.sectionDepth ?? -1))) {
      const root = parent?.mindMapBranch ? parent.children[0] : undefined;
      const depth = root instanceof ConnectableEntity ? (focusedDepths.get(root) ?? depths.get(root)) : undefined;
      if (items.size > 1) {
        this.applyGraphLayout([...items], "mindMap", edgesByScope.get(parent) ?? [], false, depth, focus);
      } else {
        const item = items.values().next().value;
        if (item instanceof Section && passes.has(item)) this.avoidMindMapItemOverlap(item);
      }
      parent?.adjustLocationAndSize();
    }
    if (scope) this.fitMindMapItem(scope);
    if (!growthRoot) this.project.historyManager.recordStep();
    return true;
  }

  private prepareMindMapBranches(
    entities: ConnectableEntity[],
    { children, parents }: ReturnType<typeof getMindMapTreeLinks>,
    focusedDepths: ReadonlyMap<ConnectableEntity, number>,
  ) {
    const selected = new Set(
      entities.filter(
        (node) => !(node instanceof Section) && !node.nearestLockedAncestorSection && !node.isHiddenBySectionCollapse,
      ),
    );
    const branches = new Map<ConnectableEntity, { size: number; entries: ConnectableEntity[]; complete: boolean }>();
    const groups: Section[] = [];
    const pendingChildCounts = new Map<Section, number>();
    const decorationCounts = new Map<Section, number>();
    const depths = new Map<ConnectableEntity, number>();
    const fontLevels = new Map<TextNode, number>();
    const setFontLevels = (
      nodes: Iterable<ConnectableEntity>,
      levels: ReadonlyMap<ConnectableEntity, number>,
      rootLevel: number,
    ) => {
      for (const node of nodes) {
        const depth = levels.get(node)!;
        if (node instanceof TextNode && depth > 0) {
          fontLevels.set(node, rootLevel - Math.min(mindMapMaxFontReduction, depth * mindMapFontStep));
        }
      }
    };
    if (focusedDepths.size) {
      const root = focusedDepths.keys().next().value;
      setFontLevels(focusedDepths.keys(), focusedDepths, root instanceof TextNode ? root.fontScaleLevel : 0);
    }
    for (const root of selected) {
      if ([...(parents.get(root) ?? [])].some((parent) => selected.has(parent))) continue;
      const tree = new Set([root]);
      depths.set(root, 0);
      let valid = true;
      for (const node of tree) {
        for (const child of children.get(node) ?? []) {
          if (!selected.has(child)) continue;
          if (tree.has(child) || parents.get(child)!.size !== 1) valid = false;
          else depths.set(child, depths.get(node)! + 1);
          tree.add(child);
        }
      }
      if (!valid) continue;

      if (!focusedDepths.size) {
        const rootLevel = root instanceof TextNode ? root.fontScaleLevel : 0;
        setFontLevels(tree, depths, rootLevel);
      }

      for (const node of [...tree].reverse()) {
        const descendants = [...(children.get(node) ?? [])];
        const childrenResults = descendants.map((child) => branches.get(child));
        const descendantCount = childrenResults.reduce((total, child) => total + (child?.size ?? 0), 0);
        const size = descendantCount + 1;
        if (!childrenResults.every((child) => child?.complete)) {
          branches.set(node, { size, complete: false, entries: [] });
          continue;
        }
        const entries = [node, ...childrenResults.flatMap((child) => child?.entries ?? [])];
        const parent = node.parentSection ?? null;
        if (!entries.every((entry) => (entry.parentSection ?? null) === parent)) {
          branches.set(node, { size, complete: false, entries: [] });
          continue;
        }
        const parentChildCount = parent ? (pendingChildCounts.get(parent) ?? parent.children.length) : 0;
        let decorationCount = 0;
        if (parent && !parent.mindMapBranch && descendantCount > 5 && parentChildCount > entries.length) {
          decorationCount =
            decorationCounts.get(parent) ??
            parent.children.filter(
              (child) =>
                !(child instanceof Section) &&
                (!(child instanceof ConnectableEntity) || (!children.has(child) && !parents.has(child))),
            ).length;
          decorationCounts.set(parent, decorationCount);
        }
        // 手动框里的独立注释或涂鸦不应导致同一分支重新建框。
        if (
          parent &&
          (parentChildCount - decorationCount === entries.length ||
            (parent.mindMapBranch && parent.children[0] === node))
        ) {
          branches.set(node, { size, complete: true, entries: [parent] });
          continue;
        }
        if (descendantCount <= 5) {
          branches.set(node, { size, complete: true, entries });
          continue;
        }

        const section = new Section(this.project, {
          text: node instanceof TextNode ? node.text.split("\n")[0] : "",
          children: entries,
          mindMapBranch: true,
          borderStyle: Settings.sectionInitBorderStyle,
        });
        this.project.stageManager.add(section, true);
        // 子分组先创建，父级成员数需要反映这次合并，实际列表稍后统一更新。
        if (parent) pendingChildCounts.set(parent, parentChildCount - entries.length + 1);
        section.parentSection = parent;
        for (const entry of entries) entry.parentSection = section;
        groups.push(section);
        branches.set(node, { size, complete: true, entries: [section] });
      }
    }
    const resizedSections = new Set<Section>();
    let resized = false;
    this.project.sectionMoveDepth++;
    try {
      for (const [node, level] of fontLevels) {
        if (Math.abs(node.fontScaleLevel - level) < 1e-9) continue;
        node.setFontScaleLevel(level);
        resized = true;
        for (let parent = node.parentSection; parent; parent = parent.parentSection) resizedSections.add(parent);
      }
    } finally {
      this.project.sectionMoveDepth--;
    }
    if (groups.length) {
      for (const parent of pendingChildCounts.keys()) {
        parent.children = parent.children.filter((child) => child.parentSection === parent);
      }
      for (const section of groups) {
        if (section.parentSection && !section.parentSection.children.includes(section)) {
          section.parentSection.children.push(section);
        }
      }
      this.project.stageManager.updateReferences();
    } else {
      for (const section of [...resizedSections].sort((a, b) => b.sectionDepth - a.sectionDepth)) {
        section.adjustLocationAndSize();
      }
    }
    return { grouped: groups.length > 0, depths, resized };
  }

  public autoLayoutGraph(entities: ConnectableEntity[], layout: GraphLayout): boolean {
    if (isOrthogonalDiagram(layout)) return this.applyManagedDiagram(entities, layout);
    return this.applyGraphLayout(entities, layout, this.project.stageManager.getEdges(), true);
  }

  private applyGraphLayout(
    entities: ConnectableEntity[],
    layout: GraphLayout,
    allEdges: Edge[],
    recordHistory: boolean,
    depthOffset = 0,
    focus?: ConnectableEntity,
    diagram?: DiagramOptions,
  ): boolean {
    const selectedRoot = layout === "mindMap" && entities.length === 1 ? entities[0] : undefined;
    const scope = getLayoutScope(entities);
    const representatives = new Map<ConnectableEntity, ConnectableEntity | undefined>();
    const getItem = (entity: ConnectableEntity) => {
      if (!representatives.has(entity)) {
        representatives.set(entity, getLayoutItem(entity, scope));
      }
      return representatives.get(entity);
    };
    const byId = new Map<string, ConnectableEntity>();
    for (const entity of entities) {
      const item = getItem(entity);
      if (
        item &&
        !item.isHiddenBySectionCollapse &&
        !(item instanceof Section && item.locked) &&
        !item.nearestLockedAncestorSection
      ) {
        byId.set(item.uuid, item);
      }
    }
    const edges: Edge[] = [];
    if (selectedRoot) {
      if (!byId.size) return false;
      for (const edge of allEdges) {
        const source = getItem(edge.source);
        const target = getItem(edge.target);
        const neighbor: ConnectableEntity | undefined =
          source === selectedRoot ? target : target === selectedRoot ? source : undefined;
        if (
          !neighbor ||
          neighbor === selectedRoot ||
          neighbor.isHiddenBySectionCollapse ||
          neighbor.nearestLockedAncestorSection ||
          (neighbor instanceof Section && neighbor.locked)
        )
          continue;
        byId.set(neighbor.uuid, neighbor);
        edges.push(edge);
      }
      if (byId.size === 1) return true;
    } else {
      if (byId.size < 2) return false;
      for (const edge of allEdges) {
        if (layout !== "mindMap" && "lineType" in edge && edge.lineType === "dashed") continue;
        const source = getItem(edge.source);
        const target = getItem(edge.target);
        if (source && target && source !== target && byId.has(source.uuid) && byId.has(target.uuid)) edges.push(edge);
      }
    }
    if (layout !== "mindMap" && edges.length === 0) return false;

    const nodes = Array.from(byId.values(), (entity) => ({
      id: entity.uuid,
      rectangle: entity.collisionBox.getRectangle(),
    }));
    const rectangles = new Map(nodes.map(({ id, rectangle }) => [id, rectangle]));

    const neighbors = new Map(nodes.map(({ id }) => [id, new Map<string, Direction | undefined>()]));
    const outgoing = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
    const incoming = new Map(nodes.map(({ id }) => [id, new Set<string>()]));
    const directEdges: Edge[] = [];
    const fishboneDirections = new Map<string, Direction>();
    const mindMapSides = new Map<string, TreeDiagramDirection>();
    const horizontalRibs = new Set<string>();
    const sourceArrowClearances = new Map<string, number>();
    const targetLabelSpaces = new Map<string, Vector>();
    const siblingOrders = new Map<string, Map<string, number>>();
    for (const edge of edges) {
      const source = getItem(edge.source)!;
      const target = getItem(edge.target)!;
      const from = source.uuid;
      const to = target.uuid;
      const fromNeighbors = neighbors.get(from)!;
      const toNeighbors = neighbors.get(to)!;
      if (from === to) continue;
      // 键盘生长和拖拽连线也会保存边缘端点，只有手动固定后才约束布局方向。
      const direct = source === edge.source && target === edge.target;
      if (direct) directEdges.push(edge);
      if (edge instanceof LineEdge && layout !== "mindMap") {
        const order = layout === "fishbone" ? edge.fishboneOrder : edge.mindMapOrder;
        if (order !== undefined) {
          if (!siblingOrders.has(from)) siblingOrders.set(from, new Map());
          const orders = siblingOrders.get(from)!;
          if (!orders.has(to)) orders.set(to, order);
        }
      }
      const hasFixedPorts = direct && (!(edge instanceof LineEdge) || edge.fixedEndpoints === true);
      const sourceNormal = hasFixedPorts ? Edge.getNormalVectorByRate(edge.sourceRectangleRate) : null;
      const targetNormal = hasFixedPorts ? Edge.getNormalVectorByRate(edge.targetRectangleRate) : null;
      const fromDirection = sourceNormal ?? targetNormal?.multiply(-1);
      const toDirection = targetNormal ?? sourceNormal?.multiply(-1);
      if (
        edge instanceof LineEdge &&
        (layout === "fishbone" ||
          (isOrthogonalDiagram(layout) &&
            (edge.arrowType === "hollow-triangle" || edge.arrowType === "filled-triangle")))
      ) {
        const clearance = (edge.arrowType === "default" || !edge.arrowType ? 10 : 16) * edge.edgeWidth;
        sourceArrowClearances.set(from, Math.max(sourceArrowClearances.get(from) ?? 0, clearance));
      }
      if (layout !== "mindMap" && edge instanceof LineEdge && edge.text.trim()) {
        const space = edge.getLayoutLabelSpace(layout);
        const previous = targetLabelSpaces.get(to);
        targetLabelSpaces.set(
          to,
          previous ? new Vector(Math.max(previous.x, space.x), Math.max(previous.y, space.y)) : space,
        );
      }
      if (layout === "fishbone") {
        const saved = edge instanceof LineEdge ? edge.fishboneDirection : undefined;
        const port = Edge.getNormalVectorByRate(edge.sourceRectangleRate);
        if (port?.x) horizontalRibs.add(from);
        const offset = rectangles.get(to)!.center.subtract(rectangles.get(from)!.center);
        const initialVertical =
          diagram?.register &&
          Math.abs(offset.y) > 2 * Math.abs(offset.x) &&
          Math.abs(offset.y) > rectangles.get(from)!.height;
        const direction =
          saved ??
          (port && getLayoutDirection(port.x, port.y)) ??
          (initialVertical || (diagram?.root === source && !diagram.register)
            ? getLayoutDirection(offset.x, offset.y)
            : undefined);
        if (direction !== undefined && !fishboneDirections.has(to)) fishboneDirections.set(to, direction);
      }
      if (
        layout === "bilateralMindMap" &&
        edge instanceof LineEdge &&
        getTreeDiagramDirection(edge.graphLayout) === undefined &&
        (edge.mindMapSide === Direction.Left || edge.mindMapSide === Direction.Right)
      ) {
        mindMapSides.set(to, edge.mindMapSide);
      }
      fromNeighbors.set(
        to,
        fromNeighbors.get(to) ?? (fromDirection && getLayoutDirection(fromDirection.x, fromDirection.y)),
      );
      toNeighbors.set(from, toNeighbors.get(from) ?? (toDirection && getLayoutDirection(toDirection.x, toDirection.y)));
      outgoing.get(from)!.add(to);
      incoming.get(to)!.add(from);
    }
    for (const [source, orders] of siblingOrders) {
      const children = outgoing.get(source)!;
      outgoing.set(
        source,
        new Set([...children].sort((a, b) => (orders.get(a) ?? Infinity) - (orders.get(b) ?? Infinity))),
      );
    }
    const fanParents = new Map<string, MindMapBranch>();
    const fishboneRoutes = new Map<string, FishboneRoute>();
    const diagramParents = new Map<string, string>();
    const diagramRoots = new Set<string>();
    const placements = this.layoutConnectedGroups(
      layout,
      neighbors,
      incoming,
      outgoing,
      rectangles,
      byId,
      fanParents,
      new Set([...byId].filter(([, entity]) => entity instanceof Section).map(([id]) => id)),
      (focus && getItem(focus))?.uuid ?? selectedRoot?.uuid,
      depthOffset,
      {
        routes: fishboneRoutes,
        directions: fishboneDirections,
        mindMapSides,
        parents: diagramParents,
        roots: diagramRoots,
        horizontalRibs,
        sourceArrowClearances,
        targetLabelSpaces,
        preferredRoot: diagram?.root ? getItem(diagram.root)?.uuid : undefined,
        allowSpanningTree: diagram?.register === true,
      },
    );
    if (isOrthogonalDiagram(layout) && !placements.size) return false;
    if (layout === "mindMap") this.avoidMindMapObstacles(placements, byId, scope);
    if (diagram?.anchor && placements.size) {
      const anchor = getItem(diagram.anchor)?.uuid;
      if (anchor && placements.has(anchor)) {
        const delta = rectangles.get(anchor)!.center.subtract(placements.get(anchor)!.center);
        for (const rect of placements.values()) rect.location = rect.location.add(delta);
      }
    }
    if (diagram && placements.size) this.avoidDiagramObstacles(placements, scope);
    const moved = [...placements].filter(([id, rect]) => {
      const original = rectangles.get(id)!.location;
      return layout !== "mindMap" ? !rect.location.nearlyEqual(original, 1e-6) : !rect.location.equals(original);
    });

    const ancestors = new Set<Section>();
    this.project.sectionMoveDepth++;
    try {
      for (const [id, rectangle] of moved) {
        const entity = byId.get(id)!;
        if (recordHistory || diagram) {
          for (let section = entity.parentSection; section; section = section.parentSection) ancestors.add(section);
        }
        if (entity instanceof Section) entity.moveTo(rectangle.location, new Set());
        else entity.moveTo(rectangle.location);
      }
    } finally {
      this.project.sectionMoveDepth--;
      for (const section of [...ancestors].sort((a, b) => b.sectionDepth - a.sectionDepth)) {
        section.adjustLocationAndSize();
      }
    }
    const arrangedEdges = isOrthogonalDiagram(layout)
      ? edges.filter((edge) => placements.has(getItem(edge.source)!.uuid) && placements.has(getItem(edge.target)!.uuid))
      : edges;
    let routesChanged = false;
    if (layout !== "mindMap") {
      for (const edge of arrangedEdges) {
        if (!(edge instanceof LineEdge)) continue;
        const source = getItem(edge.source)!.uuid;
        const target = getItem(edge.target)!.uuid;
        const parent = diagramParents.get(target) === source;
        const route = parent ? fishboneRoutes.get(target) : undefined;
        const direction = layout === "fishbone" && parent ? fishboneDirections.get(target) : undefined;
        const side = parent ? mindMapSides.get(target) : undefined;
        if (edge.fishboneRoute === route && edge.fishboneDirection === direction && edge.mindMapSide === side) continue;
        edge.fishboneRoute = route;
        edge.fishboneDirection = direction;
        edge.mindMapSide = side;
        routesChanged = true;
      }
    }
    if (diagram?.register && layout !== "mindMap") {
      if (diagramRoots.size) {
        for (const [id, item] of byId) {
          if (placements.has(id) && !diagramRoots.has(id)) item.diagramLayout = undefined;
        }
      }
      for (const id of diagramRoots) {
        byId.get(id)!.diagramLayout = layout;
      }
    }
    const portsChanged =
      layout === "fishbone"
        ? this.alignFishbonePorts(
            directEdges.filter((edge) => !fishboneRoutes.has(edge.target.uuid)),
            placements,
          )
        : layout === "mindMap" && this.alignMindMapFanPorts(directEdges, placements, fanParents);
    const layoutChanged = this.setGraphLayout(arrangedEdges, layout);
    if (recordHistory && (moved.length || portsChanged || routesChanged || layoutChanged)) {
      if (layout === "mindMap" && scope && moved.length) this.fitMindMapItem(scope);
      this.project.historyManager.recordStep();
    }
    return true;
  }

  private avoidDiagramObstacles(placements: Map<string, Rectangle>, scope: Section | null) {
    const topLevel = this.project.stageManager.getTopLevelEntities();
    const siblings = new Set(scope?.children ?? topLevel);
    for (let section = scope; section; section = section.parentSection) {
      for (const sibling of section.parentSection?.children ?? topLevel) {
        if (sibling !== section) siblings.add(sibling);
      }
    }
    const obstacles = [...siblings]
      .filter(
        (entity) =>
          !placements.has(entity.uuid) &&
          !entity.isHiddenBySectionCollapse &&
          ((entity instanceof Section && Settings.isEnableSectionCollision) || Settings.isEnableEntityCollision) &&
          !("isBackground" in entity && entity.isBackground),
      )
      .map((entity) => entity.collisionBox.getRectangle());
    if (!obstacles.length) return;
    const rectangles = [...placements.values()];
    if (!rectangles.some((rect) => obstacles.some((obstacle) => rect.isCollideWith(obstacle)))) return;
    const bounds = Rectangle.getBoundingRectangle(rectangles);
    const shift = this.getDiagramCollisionShift(bounds, obstacles);
    for (const rect of placements.values()) rect.location = rect.location.add(shift);
  }

  private getDiagramCollisionShift(bounds: Rectangle, obstacles: Rectangle[]): Vector {
    return [Direction.Right, Direction.Left, Direction.Down, Direction.Up]
      .map((direction) => this.findMindMapGroupShift(bounds, bounds, obstacles, 20, direction))
      .reduce((a, b) => (a.magnitude() <= b.magnitude() ? a : b));
  }

  private avoidMindMapObstacles(
    placements: Map<string, Rectangle>,
    nodes: ReadonlyMap<string, ConnectableEntity>,
    scope: Section | null,
  ) {
    const siblings = scope?.children ?? this.project.stageManager.getTopLevelEntities();
    const obstacles = siblings
      .filter(
        (entity) =>
          !nodes.has(entity.uuid) &&
          !entity.isHiddenBySectionCollapse &&
          !("isBackground" in entity && entity.isBackground),
      )
      .map((entity) => entity.collisionBox.getRectangle());
    if (!obstacles.length) return;

    const [anchorId, anchor] = placements.entries().next().value!;
    const blocking =
      nodes.get(anchorId) instanceof Section
        ? obstacles.find((obstacle) => anchor.expandFromCenter(Section.outerMargin).isCollideWith(obstacle))
        : undefined;
    const offset = blocking ? this.findMindMapGroupShift(anchor, blocking, obstacles, 20) : Vector.getZero();
    const shiftedAnchor = new Rectangle(anchor.location.add(offset), anchor.size);
    for (const [id, bounds] of placements) {
      const placed = new Rectangle(bounds.location.add(offset), bounds.size);
      if (id !== anchorId) {
        placed.location = placed.location.add(this.findMindMapGroupShift(placed, shiftedAnchor, obstacles, 20));
      }
      placements.set(id, placed);
      obstacles.push(placed);
    }
  }

  private fitMindMapItem(item: ConnectableEntity) {
    for (let current: ConnectableEntity | null = item; current; current = current.parentSection) {
      if (current.nearestLockedAncestorSection || (current instanceof Section && current.locked)) return;
      if (current instanceof Section) current.adjustLocationAndSize();
      this.avoidMindMapItemOverlap(current);
    }
  }

  private avoidMindMapItemOverlap(item: ConnectableEntity) {
    if (item.nearestLockedAncestorSection || (item instanceof Section && item.locked)) return;
    const siblings = item.parentSection?.children ?? this.project.stageManager.getTopLevelEntities();
    const bounds = item.collisionBox.getRectangle();
    const obstacles = siblings
      .filter(
        (entity) =>
          entity !== item && !entity.isHiddenBySectionCollapse && !("isBackground" in entity && entity.isBackground),
      )
      .map((entity) => entity.collisionBox.getRectangle());
    const clearance = item instanceof Section ? bounds.expandFromCenter(Section.outerMargin) : bounds;
    const blocking = obstacles.find((obstacle) => clearance.isCollideWith(obstacle));
    if (!blocking) return;
    const delta = this.findMindMapGroupShift(bounds, blocking, obstacles, 20);
    this.project.sectionMoveDepth++;
    try {
      const location = bounds.location.add(delta);
      if (item instanceof Section) item.moveTo(location, new Set());
      else item.moveTo(location);
    } finally {
      this.project.sectionMoveDepth--;
    }
  }

  private setGraphLayout(edges: Iterable<Edge>, layout?: PreservedGraphLayout): boolean {
    let changed = false;
    for (const edge of edges) {
      if (edge.source === edge.target || edge.graphLayout === layout) continue;
      edge.graphLayout = layout;
      changed = true;
    }
    return changed;
  }

  public getPreservedLayout(node: ConnectableEntity): PreservedGraphLayout | undefined {
    return (
      node.diagramLayout ??
      [...this.diagramSnapshots].find(([, { bounds }]) => bounds.has(node))?.[0].diagramLayout ??
      this.project.stageManager.getEdges().find((edge) => {
        if (!edge.graphLayout || (edge.source !== node && edge.target !== node)) return false;
        return (
          edge.graphLayout === "dag" ||
          edge.graphLayout === "mindMap" ||
          getLayoutScope([edge.source, edge.target]) === (node.parentSection ?? null)
        );
      })?.graphLayout
    );
  }

  public hasPreservedLayoutInTree(root: ConnectableEntity): boolean {
    if (root.diagramLayout) return true;
    const markedEdges = this.project.stageManager.getEdges().filter((edge) => edge.graphLayout);
    if (!markedEdges.length) return false;
    const nodes = new Set(this.project.graphMethods.getSuccessorSet(root, true, true));
    return markedEdges.some((edge) => nodes.has(edge.source) || nodes.has(edge.target));
  }

  public clearPreservedLayout(nodes: ConnectableEntity[]) {
    for (const node of nodes) node.diagramLayout = undefined;
    const byNode = new Set(nodes);
    const edges = this.project.stageManager
      .getEdges()
      .filter((edge) => byNode.has(edge.source) && byNode.has(edge.target));
    this.setGraphLayout(edges);
  }

  private alignFishbonePorts(edges: Edge[], placements: ReadonlyMap<string, Rectangle>): boolean {
    const automatic = Vector.same(0.5);
    let changed = false;
    for (const edge of edges) {
      if (!(edge instanceof LineEdge)) continue;
      const source = placements.get(edge.source.uuid)!;
      const target = placements.get(edge.target.uuid)!;
      if (source.right >= target.left) continue;

      // 自动端口贴到左右边的中点，让相邻分支从主轴同一点展开。
      if (edge.source.clipConnectionToBoundary && edge.sourceRectangleRate.equals(automatic)) {
        edge.sourceRectangleRate = new Vector(0.99, 0.5);
        changed = true;
      }
      if (edge.target.clipConnectionToBoundary && edge.targetRectangleRate.equals(automatic)) {
        edge.targetRectangleRate = new Vector(0.01, 0.5);
        changed = true;
      }
    }
    return changed;
  }

  private alignMindMapFanPorts(
    edges: Edge[],
    placements: ReadonlyMap<string, Rectangle>,
    fanParents: ReadonlyMap<string, MindMapBranch>,
  ) {
    if (fanParents.size === 0) return false;
    let changed = false;
    const canAdjust = (rate: Vector) =>
      rate.equals(Vector.same(0.5)) ||
      ((rate.x === 0.5 || rate.y === 0.5) && Edge.getNormalVectorByRate(rate) !== null);
    for (const edge of edges) {
      if (!(edge instanceof LineEdge) || edge.fixedEndpoints) continue;
      const from = edge.source.uuid;
      const to = edge.target.uuid;
      const forward = fanParents.get(to)?.parentId === from;
      const branch = fanParents.get(forward ? to : from);
      if (branch?.parentId !== (forward ? from : to)) continue;
      const parent = placements.get(branch.parentId)!;
      const child = placements.get(forward ? to : from)!;
      const down = parent.center.y < child.center.y;
      const parentRate = new Vector(0.5, down ? 0.99 : 0.01);
      const childRate =
        branch.side === 0 ? new Vector(0.5, down ? 0.01 : 0.99) : new Vector(branch.side < 0 ? 0.99 : 0.01, 0.5);
      const sourceRate = forward ? parentRate : childRate;
      const targetRate = forward ? childRate : parentRate;
      if (
        edge.source.clipConnectionToBoundary &&
        canAdjust(edge.sourceRectangleRate) &&
        !edge.sourceRectangleRate.equals(sourceRate)
      ) {
        edge.sourceRectangleRate = sourceRate;
        changed = true;
      }
      if (
        edge.target.clipConnectionToBoundary &&
        canAdjust(edge.targetRectangleRate) &&
        !edge.targetRectangleRate.equals(targetRate)
      ) {
        edge.targetRectangleRate = targetRate;
        changed = true;
      }
    }
    return changed;
  }

  private layoutConnectedGroups(
    layout: GraphLayout,
    neighbors: MindMapNeighbors,
    incoming: Map<string, Set<string>>,
    outgoing: Map<string, Set<string>>,
    rectangles: Map<string, Rectangle>,
    entities: ReadonlyMap<string, ConnectableEntity>,
    fanParents: Map<string, MindMapBranch>,
    sections: ReadonlySet<string>,
    selectedRoot: string | undefined,
    depthOffset: number,
    diagram: DiagramPlan,
  ): Map<string, Rectangle> {
    const unvisited = new Set(rectangles.keys());
    const components: { nodes: MindMapNode[]; degreeSum: number }[] = [];
    for (const id of unvisited) {
      unvisited.delete(id);
      let degreeSum = 0;
      const ids = [id];
      for (const current of ids) {
        const adjacent = neighbors.get(current)!;
        degreeSum += adjacent.size;
        for (const neighbor of adjacent.keys()) {
          if (unvisited.delete(neighbor)) ids.push(neighbor);
        }
      }
      components.push({ nodes: ids.map((id) => ({ id, rectangle: rectangles.get(id)! })), degreeSum });
    }
    components.sort((a, b) => b.degreeSum - a.degreeSum || b.nodes.length - a.nodes.length);

    const placements = new Map<string, Rectangle>();
    const occupied: Rectangle[] = [];
    for (const { nodes, degreeSum } of components) {
      let group: Map<string, Rectangle> | undefined;
      if (layout !== "mindMap") {
        if (!degreeSum) continue;
        const bounds = new Map(nodes.map(({ id, rectangle }) => [id, rectangle]));
        let fontScaleSum = 0;
        let textNodeCount = 0;
        for (const { id } of nodes) {
          const entity = entities.get(id);
          if (entity instanceof TextNode) {
            fontScaleSum += Math.min(1, 2 ** (entity.fontScaleLevel / 2));
            textNodeCount++;
          }
        }
        const fontScale = textNodeCount ? fontScaleSum / textNodeCount : 1;
        const spacingScale =
          layout === "fishbone" ? Math.max(0.125, fontScale * (0.5 + 0.5 * fontScale)) : Math.max(0.4, fontScale);
        group = layoutManagedDiagram(layout, bounds, incoming, outgoing, diagram, spacingScale);
      } else {
        const focus = nodes.find(({ id }) => id === selectedRoot);
        const { root, growthDirection } = focus
          ? { root: focus }
          : this.getMindMapRootAndDirection(nodes, neighbors, outgoing, incoming);
        group = this.layoutMindMapComponent(
          root,
          neighbors,
          outgoing,
          rectangles,
          fanParents,
          sections,
          depthOffset,
          growthDirection,
        );
      }
      if (!group) continue;
      const bounds = Rectangle.getBoundingRectangle([...group.values()]);
      const main = occupied[0];
      const gap = layout === "mindMap" ? mindMapSpacing.groups : 64;
      const delta = main ? this.findMindMapGroupShift(bounds, main, occupied, gap) : Vector.getZero();
      for (const [id, rectangle] of group) {
        placements.set(id, new Rectangle(rectangle.location.add(delta), rectangle.size));
      }
      occupied.push(new Rectangle(bounds.location.add(delta), bounds.size));
    }
    return placements;
  }

  private getMindMapRootAndDirection(
    nodes: MindMapNode[],
    neighbors: MindMapNeighbors,
    outgoing: Map<string, Set<string>>,
    incoming: Map<string, Set<string>>,
  ): { root: MindMapNode; growthDirection?: Direction } {
    const roots = nodes.filter(({ id }) => incoming.get(id)!.size === 0);
    const directedLinkCount = nodes.reduce((count, { id }) => count + outgoing.get(id)!.size, 0);
    const treeRoot = roots.length === 1 && directedLinkCount === nodes.length - 1 ? roots[0] : undefined;
    if (treeRoot && nodes.length > 1) {
      const rootRect = treeRoot.rectangle;
      const rootCenter = rootRect.center;
      const bounds = Rectangle.getBoundingRectangle(
        nodes.filter((node) => node !== treeRoot).map(({ rectangle }) => rectangle),
      );
      const center = bounds.center;
      // 优先判断根节点在哪一侧，以免已有树的横向或纵向跨度掩盖拖动方向。
      const growthDirection =
        getLayoutDirection(
          -offsetOutside(rootCenter.x, bounds.left, bounds.right),
          -offsetOutside(rootCenter.y, bounds.top, bounds.bottom),
        ) ??
        getLayoutDirection(
          offsetOutside(center.x, rootRect.left, rootRect.right),
          offsetOutside(center.y, rootRect.top, rootRect.bottom),
        );
      if (growthDirection !== undefined || outgoing.get(treeRoot.id)!.size > 1) {
        return { root: treeRoot, growthDirection };
      }
    }

    const hub = nodes.reduce((best, node) => {
      const degree = neighbors.get(node.id)!.size;
      const bestDegree = neighbors.get(best.id)!.size;
      return degree > bestDegree || (degree === bestDegree && outgoing.get(node.id)!.size > outgoing.get(best.id)!.size)
        ? node
        : best;
    });
    return { root: treeRoot && neighbors.get(hub.id)!.size < 3 ? treeRoot : hub };
  }

  private findMindMapGroupShift(
    bounds: Rectangle,
    main: Rectangle,
    occupied: Rectangle[],
    gap: number,
    direction?: Direction,
  ): Vector {
    const center = bounds.center.subtract(main.center);
    direction ??= getLayoutDirection(center.x, center.y) ?? Direction.Right;
    const vertical = direction === Direction.Up || direction === Direction.Down;
    const sign = direction === Direction.Up || direction === Direction.Left ? -1 : 1;
    const shift = new Vector(0, 0);
    // 按远离主结构的方向移动，保留不重叠的部分原有位置。
    for (const obstacle of [...occupied].sort((a, b) => {
      const edgeA = vertical ? (sign > 0 ? a.top : a.bottom) : sign > 0 ? a.left : a.right;
      const edgeB = vertical ? (sign > 0 ? b.top : b.bottom) : sign > 0 ? b.left : b.right;
      return sign * (edgeA - edgeB);
    })) {
      const moved = new Rectangle(bounds.location.add(shift), bounds.size);
      if (!moved.expandFromCenter(gap).isCollideWith(obstacle)) continue;
      if (vertical) {
        shift.y = sign > 0 ? obstacle.bottom + gap - bounds.top : obstacle.top - gap - bounds.bottom;
      } else {
        shift.x = sign > 0 ? obstacle.right + gap - bounds.left : obstacle.left - gap - bounds.right;
      }
    }
    return shift;
  }

  private layoutMindMapComponent(
    root: MindMapNode,
    neighbors: MindMapNeighbors,
    outgoing: Map<string, Set<string>>,
    rectangles: Map<string, Rectangle>,
    fanParents: Map<string, MindMapBranch>,
    sections: ReadonlySet<string>,
    depthOffset: number,
    growthDirection?: Direction,
    spacingScale = 1,
  ): Map<string, Rectangle> {
    const rootRect = root.rectangle;
    const directions = [Direction.Left, Direction.Right, Direction.Up, Direction.Down];
    const groups = new Map(directions.map((direction) => [direction, [] as string[]]));
    const visited = new Set([root.id]);
    for (const [child, portDirection] of neighbors.get(root.id)!) {
      const center = rectangles.get(child)!.center;
      const x = offsetOutside(center.x, rootRect.left, rootRect.right);
      const y = offsetOutside(center.y, rootRect.top, rootRect.bottom);
      // 固定端口决定曲线的出入方向，优先将分支排到端口所在侧。
      const direction =
        portDirection ??
        growthDirection ??
        getLayoutDirection(x, y) ??
        (outgoing.get(root.id)!.has(child) ? Direction.Right : Direction.Left);
      groups.get(direction)!.push(child);
      visited.add(child);
    }
    const children = new Map<string, string[]>();
    const parents = new Map([...groups.values()].flat().map((child) => [child, root.id]));
    // 先按距中心的层数确定父子关系，交叉连线保留在画布上。
    const pending = [...groups.values()].flat();
    for (const id of pending) {
      const branch = [...neighbors.get(id)!.keys()].filter((neighbor) => !visited.has(neighbor));
      children.set(id, branch);
      for (const child of branch) {
        visited.add(child);
        parents.set(child, id);
        pending.push(child);
      }
    }
    const branchGap = mindMapSpacing.branches * spacingScale;
    const placements = new Map([[root.id, rootRect]]);
    const horizontalBounds: Rectangle[] = [];

    for (const [direction, group] of groups) {
      if (group.length === 0) continue;
      const vertical = direction === Direction.Up || direction === Direction.Down;
      const depthGap = (vertical ? mindMapSpacing.verticalLevels : mindMapSpacing.horizontalLevels) * spacingScale;
      const isVerticalTree = vertical && direction === growthDirection;
      const sign = direction === Direction.Left || direction === Direction.Up ? -1 : 1;
      const depthSize = (rect: Rectangle) => (vertical ? rect.height : rect.width);
      const crossSize = (rect: Rectangle) => (vertical ? rect.width : rect.height);
      const crossCenter = (rect: Rectangle) => (vertical ? rect.center.x : rect.center.y);
      const crossOrder = (a: string, b: string) => crossCenter(rectangles.get(a)!) - crossCenter(rectangles.get(b)!);
      group.sort(crossOrder);

      const ordered = group.map((id) => ({ id, depth: 0 }));
      for (const { id, depth } of ordered) {
        const branch = children.get(id)!.sort(crossOrder);
        for (const child of branch) ordered.push({ id: child, depth: depth + 1 });
      }

      const farEdge = (rect: Rectangle) =>
        vertical ? (sign > 0 ? rect.bottom : rect.top) : sign > 0 ? rect.right : rect.left;
      const rootEdge = farEdge(rootRect);
      if (isVerticalTree && (group.length >= 5 || ordered.some(({ id }) => children.get(id)!.length >= 5))) {
        layoutVerticalMindMap(
          root.id,
          group,
          ordered.map(({ id }) => id),
          children,
          rectangles,
          sections,
          sign,
          placements,
          fanParents,
          depthOffset,
          spacingScale,
        );
      } else {
        const layouts = new Map<string, ReturnType<typeof packMindMapSiblingRows>>();
        const nodes = [{ id: root.id, depth: -1 }, ...ordered];
        for (const { id, depth } of [...nodes].reverse()) {
          const siblings = id === root.id ? group : children.get(id)!;
          const gap = branchGap * mindMapDepthScale(depthOffset + depth + 1);
          const rows = getMindMapSiblingRows(siblings, rectangles, sections);
          const packed = packMindMapSiblingRows(rows, layouts, gap);
          const rect = rectangles.get(id)!;
          packed.width = Math.max(crossSize(rect), packed.width);
          packed.height += depthSize(rect) + (siblings.length ? depthGap : 0);
          layouts.set(id, packed);
        }
        for (const { id } of nodes) {
          const parent = placements.get(id)!;
          for (const [child, offset] of layouts.get(id)!.offsets) {
            const rect = rectangles.get(child)!;
            const along = farEdge(parent) + sign * (depthGap + offset.y) - (sign < 0 ? depthSize(rect) : 0);
            const across = crossCenter(parent) + offset.x - crossSize(rect) / 2;
            placements.set(
              child,
              new Rectangle(vertical ? new Vector(across, along) : new Vector(along, across), rect.size),
            );
          }
        }
      }

      let shift = 0;
      if (!isVerticalTree) {
        for (const id of group) {
          if (neighbors.get(root.id)!.get(id) !== undefined) continue;
          const center = placements.get(id)!.center;
          const across = vertical
            ? offsetOutside(center.x, rootRect.left, rootRect.right)
            : offsetOutside(center.y, rootRect.top, rootRect.bottom);
          const along = sign * ((vertical ? center.y : center.x) - rootEdge);
          // 按节点位置分组时，避免再次布局把边缘节点分到相邻方向。
          shift = Math.max(shift, Math.abs(across) - along + 1);
        }
      }

      const groupRectangles = ordered.map(({ id }) => placements.get(id)!);
      const bounds = Rectangle.getBoundingRectangle(groupRectangles);
      if (vertical) {
        shift = horizontalBounds.reduce((distance, horizontal) => {
          if (bounds.right + branchGap <= horizontal.left || bounds.left - branchGap >= horizontal.right)
            return distance;
          return Math.max(
            distance,
            sign > 0 ? horizontal.bottom + branchGap - bounds.top : bounds.bottom + branchGap - horizontal.top,
          );
        }, shift);
      }
      const delta = vertical ? new Vector(0, shift * sign) : new Vector(shift * sign, 0);
      for (const rectangle of groupRectangles) rectangle.location = rectangle.location.add(delta);
      if (vertical) {
        for (const { id } of ordered) {
          if (children.get(id)!.length || fanParents.has(id)) continue;
          const parentId = parents.get(id)!;
          const parent = placements.get(parentId)!;
          const child = placements.get(id)!;
          const gap = sign > 0 ? child.top - parent.bottom : parent.top - child.bottom;
          if (approachesMindMapLeafVertically(child.center.x - parent.center.x, gap)) {
            fanParents.set(id, { parentId, side: 0 });
          }
        }
      }
      if (!vertical) horizontalBounds.push(new Rectangle(bounds.location.add(delta), bounds.size));
    }
    return placements;
  }
}
