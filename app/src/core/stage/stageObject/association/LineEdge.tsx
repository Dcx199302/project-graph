import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import {
  fishboneAxisPoint,
  fishboneAxisRectangle,
  fishboneRibBendRatio,
  isOrthogonalDiagram,
  type FishboneRoute,
  type TreeDiagramDirection,
  usesDiagramUnderlines,
} from "@/core/service/controlService/autoLayoutEngine/directedLayouts";
import { Settings } from "@/core/service/Settings";
import { getLayoutItem, getLayoutScope } from "@/core/stage/stageManager/basicMethods/sectionLayout";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Edge, type PreservedGraphLayout } from "@/core/stage/stageObject/association/Edge";
import { EdgeCollisionBoxGetter } from "@/core/stage/stageObject/association/EdgeCollisionBoxGetter";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Direction } from "@/types/directions";
import { getMultiLineTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Line, Rectangle, SymmetryCurve } from "@graphif/shapes";

const layoutLabelPadding = 8;

@passExtraAtArg1
@passObject
export class LineEdge extends Edge {
  @id
  @serializable
  public uuid: string;
  @serializable
  public text: string;
  @serializable
  public color: Color = Color.Transparent;
  @serializable
  public lineType: string = "solid";
  @serializable
  public arrowType: string = "default";
  @serializable
  public fixedEndpoints?: true;
  @serializable
  public fishboneRoute?: FishboneRoute;
  @serializable
  public fishboneDirection?: Direction;
  @serializable
  public fishboneOrder?: number;
  @serializable
  public mindMapSide?: TreeDiagramDirection;
  @serializable
  public mindMapOrder?: number;
  public hasParallelLineEdge = false;
  private layoutGeometry?: {
    route: FishboneRoute | "mindMap" | "organization";
    direction: Direction;
    underlineSource: boolean;
    source: ConnectableEntity;
    target: ConnectableEntity;
    sourceRect: Rectangle;
    targetRect: Rectangle;
    lines: Line[];
  };

  get collisionBox(): CollisionBox {
    return EdgeCollisionBoxGetter.getCollisionBox(this);
  }

  static usesBoundaryPorts(node: ConnectableEntity): boolean {
    return node.clipConnectionToBoundary || node instanceof Section;
  }

  get fishboneLines(): Line[] | undefined {
    return this.graphLayout === "fishbone" ? this.layoutLines : undefined;
  }

  get layoutLines(): Line[] | undefined {
    return this.getLayoutGeometry()?.lines;
  }

  get layoutEndpoints(): [ConnectableEntity, ConnectableEntity] | undefined {
    const geometry = this.getLayoutGeometry();
    return geometry && [geometry.source, geometry.target];
  }

  private getLayoutGeometry() {
    if (this.shiftingIndex !== 0 || (this.fixedEndpoints && this.graphLayout === "fishbone")) return;
    const route =
      this.graphLayout === "fishbone"
        ? this.fishboneRoute
        : isOrthogonalDiagram(this.graphLayout) && this.mindMapSide !== undefined
          ? this.graphLayout === "organizationChart"
            ? "organization"
            : "mindMap"
          : undefined;
    if (!route) return;
    // 用布局中的分组边界接线，实际连接对象仍保留在组内。
    const scope = getLayoutScope([this.source, this.target]);
    const sourceItem = getLayoutItem(this.source, scope);
    const targetItem = getLayoutItem(this.target, scope);
    if (
      !sourceItem ||
      !targetItem ||
      sourceItem === targetItem ||
      sourceItem.isHiddenBySectionCollapse ||
      targetItem.isHiddenBySectionCollapse
    )
      return;
    const direction =
      (route === "mindMap" || route === "organization" ? this.mindMapSide : this.fishboneDirection) ?? Direction.Right;
    const underlineSource =
      route === "mindMap" && sourceItem instanceof TextNode && !usesDiagramUnderlines(sourceItem.diagramLayout);
    const sourceRect = sourceItem.collisionBox.getRectangle();
    const targetRect = targetItem.collisionBox.getRectangle();
    const cached = this.layoutGeometry;
    if (
      cached?.route === route &&
      cached.direction === direction &&
      cached.underlineSource === underlineSource &&
      cached.source === sourceItem &&
      cached.target === targetItem &&
      cached.sourceRect.location.equals(sourceRect.location) &&
      cached.sourceRect.size.equals(sourceRect.size) &&
      cached.targetRect.location.equals(targetRect.location) &&
      cached.targetRect.size.equals(targetRect.size)
    )
      return cached;
    const source = fishboneAxisRectangle(sourceRect, direction);
    const target = fishboneAxisRectangle(targetRect, direction);
    if (source.right >= target.left) return;

    const above = target.center.y < source.center.y;
    let points: Vector[];
    if (route === "mindMap") {
      const start = underlineSource ? source.rightBottom : source.rightCenter;
      const end = targetItem instanceof TextNode ? target.leftBottom : target.leftCenter;
      const x = (start.x + end.x) / 2;
      points = [start, new Vector(x, start.y), new Vector(x, end.y), end];
    } else if (route === "spine") {
      const tap = new Vector(target.center.x, source.center.y);
      if (tap.y >= target.top && tap.y <= target.bottom) return;
      const boundary = above ? target.bottomCenter : target.topCenter;
      points = [source.rightCenter, tap, boundary];
    } else if (route === "rib") {
      const start = above ? source.topCenter : source.bottomCenter;
      const end = target.leftCenter;
      const run = Math.min(24, (target.left - source.right) * fishboneRibBendRatio);
      const rise = Math.min((2 / 3) * run, Math.abs(end.y - start.y));
      points = [start, new Vector(start.x, end.y + (above ? rise : -rise)), new Vector(start.x + run, end.y), end];
    } else {
      const start = source.rightCenter;
      const end = target.leftCenter;
      const x = (start.x + end.x) / 2;
      points = [start, new Vector(x, start.y), new Vector(x, end.y), end];
    }
    points = points.map((point) => fishboneAxisPoint(point, direction));
    if (sourceItem instanceof ConnectPoint) points[0] = sourceRect.center;
    if (targetItem instanceof ConnectPoint) points[points.length - 1] = targetRect.center;
    const lines = points
      .slice(1)
      .flatMap((end, index) => (end.equals(points[index]) ? [] : [new Line(points[index], end)]));
    return (this.layoutGeometry = {
      route,
      direction,
      underlineSource,
      source: sourceItem,
      target: targetItem,
      sourceRect: sourceRect.clone(),
      targetRect: targetRect.clone(),
      lines,
    });
  }

  override get isHiddenBySectionCollapse(): boolean {
    return super.isHiddenBySectionCollapse && !this.layoutLines;
  }

  getNormalCurve(): SymmetryCurve {
    const { line, sourceRate, targetRate } = this.bodyLineGeometry;
    const forward = line.direction().normalize();
    const getDirection = (node: ConnectableEntity, rate: Vector, point: Vector, towardNeighbor: Vector) => {
      const normal = Edge.getNormalVectorByRate(rate);
      if (normal) return normal;
      if (node instanceof ConnectPoint) return towardNeighbor;
      const rect = node.collisionBox.getRectangle();
      const boundaryNormal = rect.getNormalVectorAt(point);
      // 自动端点沿节点之间的方向发散，避免同侧辐条都先水平或垂直走一段。
      if (rate.x === 0.5 && rate.y === 0.5 && LineEdge.usesBoundaryPorts(node)) {
        return boundaryNormal.dot(towardNeighbor) > 0
          ? towardNeighbor.multiply(3).add(boundaryNormal).normalize()
          : towardNeighbor;
      }
      const isInteriorAnchor =
        (node instanceof ImageNode || node.constructor.name === "ReferenceBlockNode") &&
        point.x !== rect.left &&
        point.x !== rect.right &&
        point.y !== rect.top &&
        point.y !== rect.bottom;
      return isInteriorAnchor ? towardNeighbor : boundaryNormal;
    };
    return new SymmetryCurve(
      line.start,
      getDirection(this.source, sourceRate, line.start, forward),
      line.end,
      getDirection(this.target, targetRate, line.end, forward.multiply(-1)),
    );
  }

  /**
   * 几何组偏移索引（运行时计算，非持久化）
   * 0 = 正常直线/曲线
   * 正负整数 = 向垂直方向偏移，用于同几何组的多重边自动散开
   * 取代旧的 isShifting boolean，逻辑被几何组方案完全包含
   */
  get shiftingIndex(): number {
    return this._shiftingIndex;
  }
  set shiftingIndex(value: number) {
    this._shiftingIndex = value;
  }
  private _shiftingIndex: number = 0;

  protected override get adjustBodyLineSides(): boolean {
    // 布局换边后，原先固定在背面的端点会让曲线折返。
    const fixedOutsideMindMap =
      this.fixedEndpoints &&
      !isOrthogonalDiagram(this.graphLayout) &&
      !(
        this.source instanceof TextNode &&
        this.source.isBilateralMindMapTopic &&
        this.target instanceof TextNode &&
        this.target.isBilateralMindMapTopic
      );
    if (
      fixedOutsideMindMap ||
      this.hasParallelLineEdge ||
      Settings.lineStyle === "vertical" ||
      this.source === this.target ||
      this.isUnknownDirection() ||
      !this.source.clipConnectionToBoundary ||
      !this.target.clipConnectionToBoundary
    ) {
      return false;
    }
    const isCenterOrSide = ({ x, y }: Vector) =>
      (x === 0.5 && (y === 0.01 || y === 0.5 || y === 0.99)) || (y === 0.5 && (x === 0.01 || x === 0.99));
    return isCenterOrSide(this.sourceRectangleRate) && isCenterOrSide(this.targetRectangleRate);
  }

  constructor(
    protected readonly project: Project,
    {
      associationList = [] as ConnectableEntity[],
      text = "",
      uuid = crypto.randomUUID() as string,
      color = Color.Transparent,
      sourceRectangleRate = Vector.same(0.5),
      targetRectangleRate = Vector.same(0.5),
      lineType = "solid",
      arrowType = "default",
      fixedEndpoints = undefined as true | undefined,
      graphLayout = undefined as PreservedGraphLayout | undefined,
      fishboneLayout = undefined as boolean | undefined,
      fishboneRoute = undefined as FishboneRoute | undefined,
      fishboneDirection = undefined as Direction | undefined,
      fishboneOrder = undefined as number | undefined,
      mindMapSide = undefined as TreeDiagramDirection | undefined,
      mindMapOrder = undefined as number | undefined,
    },
    /** true表示解析状态，false表示解析完毕 */
    public unknown = false,
  ) {
    super();
    this.uuid = uuid;
    this.associationList = associationList;
    this.text = text;
    this.color = color;
    this.sourceRectangleRate = sourceRectangleRate;
    this.targetRectangleRate = targetRectangleRate;
    this.lineType = lineType;
    this.arrowType = arrowType;
    this.fixedEndpoints = fixedEndpoints === true ? true : undefined;
    this.graphLayout = graphLayout ?? (fishboneLayout === true ? "fishbone" : undefined);
    this.fishboneRoute = fishboneRoute;
    this.fishboneDirection = fishboneDirection;
    this.fishboneOrder = fishboneOrder;
    this.mindMapSide = mindMapSide;
    this.mindMapOrder = mindMapOrder;

    this.adjustSizeByText();
  }

  // warn: 暂时无引用
  static fromTwoEntity(project: Project, source: ConnectableEntity, target: ConnectableEntity): LineEdge {
    const result = new LineEdge(project, {
      associationList: [source, target],
    });
    return result;
  }

  public rename(text: string) {
    this.text = text;
    this.adjustSizeByText();
  }

  /** 与渲染器保持一致的线宽，用于字号等比缩放 */
  get edgeWidth(): number {
    if (this.source instanceof TextNode) {
      return this.source.getBorderWidth();
    }
    return 2;
  }

  /** 连线文字字号，随线宽等比缩放 */
  get textFontSize(): number {
    return Renderer.FONT_SIZE * (this.edgeWidth / 2);
  }

  private getLayoutLabelArrowSpace(layout: PreservedGraphLayout | undefined): number {
    if (Settings.hideArrowWhenPointingToConnectPoint && this.target instanceof ConnectPoint) return 0;
    if (this.arrowType === "hollow-diamond" || this.arrowType === "filled-diamond") return 0;
    if (this.arrowType === "hollow-triangle" || this.arrowType === "filled-triangle") return 16 * this.edgeWidth;
    return isOrthogonalDiagram(layout) && (!this.arrowType || this.arrowType === "default") ? 0 : 9 * this.edgeWidth;
  }

  getLayoutLabelSpace(layout: PreservedGraphLayout): Vector {
    const fontSize = this.textFontSize;
    const padding = fontSize * 0.4 + layoutLabelPadding + this.getLayoutLabelArrowSpace(layout);
    return getMultiLineTextSize(this.text, fontSize, 1.2).add(Vector.same(padding));
  }

  needsLayoutLabelSpace(layout: PreservedGraphLayout): boolean {
    if (!this.text.trim() || this.graphLayout !== layout) return false;
    const last = this.layoutLines?.at(-1);
    if (!last) return false;
    const space = this.getLayoutLabelSpace(layout);
    const required = last.start.x === last.end.x ? space.y : space.x;
    return last.length() + 1e-6 < required;
  }

  getLayoutLabelCenter(segments = this.layoutLines): Vector | undefined {
    const last = segments?.at(-1);
    if (!last) return;
    const length = last.length();
    const direction = last.direction().normalize();
    const arrowSpace = Math.min(length, this.getLayoutLabelArrowSpace(this.graphLayout));
    return last.start.add(direction.multiply((length - arrowSpace) / 2));
  }

  get textRectangle(): Rectangle {
    const center = this.getLayoutLabelCenter();
    const textSize = getMultiLineTextSize(this.text, this.textFontSize, 1.2);
    if (center) return new Rectangle(center.subtract(textSize.divide(2)), textSize);
    // 自环连线的文字位置在节点左上角上方
    if (this.source.uuid === this.target.uuid) {
      const textLocation = this.source.collisionBox.getRectangle().location.add(new Vector(0, -50));
      return new Rectangle(textLocation.subtract(textSize.divide(2)), textSize);
    }
    if (this._shiftingIndex !== 0) {
      return new Rectangle(this.shiftingMidPoint.subtract(textSize.divide(2)), textSize);
    } else {
      return new Rectangle(this.bodyLine.midPoint().subtract(textSize.divide(2)), textSize);
    }
  }

  get shiftingMidPoint(): Vector {
    const BASE_OFFSET = 60;
    const midPoint = Vector.average(
      this.source.collisionBox.getRectangle().center,
      this.target.collisionBox.getRectangle().center,
    );
    // 使用规范化方向（uuid 较小的节点 → uuid 较大的节点）
    // 保证同一几何组内所有边（包括反向边）共享同一垂直轴，
    // 避免 A→B 和 B→A 因方向取反 × index 取反相互抵消、落到同侧
    const canonicalFrom =
      this.source.uuid <= this.target.uuid
        ? this.source.collisionBox.getRectangle().getCenter()
        : this.target.collisionBox.getRectangle().getCenter();
    const canonicalTo =
      this.source.uuid <= this.target.uuid
        ? this.target.collisionBox.getRectangle().getCenter()
        : this.source.collisionBox.getRectangle().getCenter();
    return midPoint.add(
      canonicalTo
        .subtract(canonicalFrom)
        .normalize()
        .rotateDegrees(90)
        .multiply(this._shiftingIndex * BASE_OFFSET),
    );
  }

  adjustSizeByText(): void {}
}
