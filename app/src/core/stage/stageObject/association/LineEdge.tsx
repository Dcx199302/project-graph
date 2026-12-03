import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import {
  fishboneAxisPoint,
  fishboneAxisRectangle,
  type FishboneRoute,
} from "@/core/service/controlService/autoLayoutEngine/directedLayouts";
import { Settings } from "@/core/service/Settings";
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
  public hasParallelLineEdge = false;

  get collisionBox(): CollisionBox {
    return EdgeCollisionBoxGetter.getCollisionBox(this);
  }

  static usesBoundaryPorts(node: ConnectableEntity): boolean {
    return node.clipConnectionToBoundary || node instanceof Section;
  }

  get fishboneLines(): Line[] | undefined {
    if (this.graphLayout !== "fishbone" || !this.fishboneRoute || this.fixedEndpoints || this.shiftingIndex !== 0)
      return;
    const direction = this.fishboneDirection ?? Direction.Right;
    const source = fishboneAxisRectangle(this.source.collisionBox.getRectangle(), direction);
    const target = fishboneAxisRectangle(this.target.collisionBox.getRectangle(), direction);
    if (source.right >= target.left) return;

    const above = target.center.y < source.center.y;
    let points: Vector[];
    if (this.fishboneRoute === "spine") {
      const tap = new Vector(target.center.x, source.center.y);
      if (tap.y >= target.top && tap.y <= target.bottom) return;
      const boundary = above ? target.bottomCenter : target.topCenter;
      points = [source.rightCenter, tap, boundary];
    } else if (this.fishboneRoute === "rib") {
      const start = above ? source.topCenter : source.bottomCenter;
      const end = target.leftCenter;
      const rise = Math.min(16, Math.abs(end.y - start.y));
      points = [start, new Vector(start.x, end.y + (above ? rise : -rise)), new Vector(start.x + 24, end.y), end];
    } else {
      const start = source.rightCenter;
      const end = target.leftCenter;
      const x = (start.x + end.x) / 2;
      points = [start, new Vector(x, start.y), new Vector(x, end.y), end];
    }
    points = points.map((point) => fishboneAxisPoint(point, direction));
    if (this.source instanceof ConnectPoint) points[0] = this.source.geometryCenter;
    if (this.target instanceof ConnectPoint) points[points.length - 1] = this.target.geometryCenter;
    return points.slice(1).flatMap((end, index) => (end.equals(points[index]) ? [] : [new Line(points[index], end)]));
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
    if (
      this.fixedEndpoints ||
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

  get textRectangle(): Rectangle {
    const textSize = getMultiLineTextSize(this.text, this.textFontSize, 1.2);
    // 自环连线的文字位置在节点左上角上方
    if (this.source.uuid === this.target.uuid) {
      const textLocation = this.source.collisionBox.getRectangle().location.add(new Vector(0, -50));
      return new Rectangle(textLocation.subtract(textSize.divide(2)), textSize);
    }
    if (this._shiftingIndex !== 0) {
      return new Rectangle(this.shiftingMidPoint.subtract(textSize.divide(2)), textSize);
    } else {
      const labelLine = this.fishboneLines?.at(-1) ?? this.bodyLine;
      return new Rectangle(labelLine.midPoint().subtract(textSize.divide(2)), textSize);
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
