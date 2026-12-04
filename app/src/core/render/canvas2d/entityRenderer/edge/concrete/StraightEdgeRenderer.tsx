import { Color, Vector } from "@graphif/data-structures";
import { Line } from "@graphif/shapes";
import { Project, service } from "@/core/Project";
import { isOrthogonalDiagram } from "@/core/service/controlService/autoLayoutEngine/directedLayouts";
import { ConnectionPulseEffect } from "@/core/service/feedbackService/effectEngine/concrete/ConnectionPulseEffect";
import { EdgeCutEffect } from "@/core/service/feedbackService/effectEngine/concrete/EdgeCutEffect";
import { Effect } from "@/core/service/feedbackService/effectEngine/effectObject";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { SvgUtils } from "@/core/render/svg/SvgUtils";
import { EdgeRendererClass } from "@/core/render/canvas2d/entityRenderer/edge/EdgeRendererClass";

/**
 * 直线渲染器
 */
@service("straightEdgeRenderer")
export class StraightEdgeRenderer extends EdgeRendererClass {
  constructor(private readonly project: Project) {
    super();
  }

  getCuttingEffects(edge: LineEdge, segments = [edge.bodyLine]): Effect[] {
    return segments.map(({ start, end }) =>
      EdgeCutEffect.default(start, end, this.project.stageStyleManager.currentStyle.StageObjectBorder, 2),
    );
  }

  getConnectedEffects(
    startNode: ConnectableEntity,
    toNode: ConnectableEntity,
    sourceRectangleRate?: Vector,
    targetRectangleRate?: Vector,
  ): Effect[] {
    const sourceRate = sourceRectangleRate ?? Vector.same(0.5);
    const targetRate = targetRectangleRate ?? Vector.same(0.5);

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const sourceRect = startNode.collisionBox.getRectangle();
    const targetRect = toNode.collisionBox.getRectangle();
    const sourceInner = sourceRect.getInnerLocationByRateVector(sourceRate);
    const targetInner = targetRect.getInnerLocationByRateVector(targetRate);
    const line = new Line(sourceInner, targetInner);

    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(sourceRate)) {
      start = Edge.getExactEdgePositionByRate(sourceRect, sourceRate) ?? sourceInner;
    } else {
      start = sourceRect.getLineIntersectionPoint(line);
    }

    let end: Vector;
    if (toNode instanceof ConnectPoint) {
      end = toNode.geometryCenter;
    } else if (!isCenterRate(targetRate)) {
      end = Edge.getExactEdgePositionByRate(targetRect, targetRate) ?? targetInner;
    } else {
      end = targetRect.getLineIntersectionPoint(line);
    }

    return [new ConnectionPulseEffect(start, end)];
  }

  private renderLine(start: Vector, end: Vector, edge: LineEdge, width: number): void {
    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;
    const warning = this.project.controller.cutting.warningAssociations.includes(edge);
    if (warning || this.project.mouseInteraction.hoverEdges.some((hovered) => hovered.uuid === edge.uuid)) {
      const ctx = this.project.canvas.ctx;
      ctx.save();
      ctx.lineCap = "round";
      this.project.curveRenderer.renderSolidLine(
        start,
        end,
        (warning
          ? this.project.stageStyleManager.currentStyle.effects.warningShadow
          : this.project.stageStyleManager.currentStyle.CollideBoxPreSelected
        ).toNewAlpha(0.35),
        width + 4,
      );
      ctx.restore();
    }

    const lineType = edge.lineType || "solid";
    if (lineType === "dashed") {
      this.project.curveRenderer.renderDashedLine(start, end, edgeColor, width, 10 * this.project.camera.currentScale);
    } else if (lineType === "double") {
      this.project.curveRenderer.renderDoubleLine(start, end, edgeColor, width, 5 * this.project.camera.currentScale);
    } else {
      this.project.curveRenderer.renderSolidLine(start, end, edgeColor, width);
    }
  }

  public renderNormalState(edge: LineEdge, layoutLines?: Line[]): void {
    // 直线绘制
    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;

    const edgeWidth = edge.edgeWidth;
    const segments = layoutLines ?? [edge.bodyLine];
    const last = segments.at(-1)!;
    const scaledWidth = edgeWidth * this.project.camera.currentScale;
    const arrowType = edge.arrowType || "default";

    // 对空心/实心三角形，线体终点缩进到三角形底边，避免线穿入三角形内部
    const direction = last.direction().normalize();
    // 箭头的圆角描边会越过端点半个线宽，贴着文字节点时这部分会被裁切。
    const arrowEnd =
      (arrowType === "default" || arrowType === "hollow-triangle") &&
      edge.graphLayout === "fishbone" &&
      edge.target.clipConnectionToBoundary &&
      edge.layoutEndpoints?.[1] === edge.target
        ? last.end.subtract(direction.multiply(edgeWidth / 2))
        : last.end;
    for (const segment of segments) {
      const end = segment === last ? this.getAdjustedLineEnd(arrowEnd, direction, arrowType, edgeWidth) : segment.end;
      this.renderLine(
        this.project.renderer.transformWorld2View(segment.start),
        this.project.renderer.transformWorld2View(end),
        edge,
        scaledWidth,
      );
    }

    this.project.edgeRenderer.renderLabel(
      edge,
      (layoutLines && edge.getLayoutLabelCenter(layoutLines)) ?? last.midPoint(),
      edge.textFontSize,
      edgeColor,
      "outlined",
    );
    if (this.shouldRenderTargetArrow(edge)) {
      // 画箭头
      this.renderArrowHead(edge, direction, arrowEnd.clone(), 8 * edgeWidth, segments[0]);
    }
  }

  public getNormalStageSvg(edge: LineEdge, layoutLines?: Line[]): React.ReactNode {
    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;
    const segments = layoutLines ?? [edge.bodyLine];
    const line = segments.at(-1)!;
    const width = layoutLines ? edge.edgeWidth : 2;
    const lineBody = segments.map(({ start, end }) => SvgUtils.line(start, end, edgeColor, width));

    let textNode: React.ReactNode = <></>;
    if (edge.text.trim() !== "") {
      textNode = SvgUtils.textFromCenterWithStroke(
        edge.text,
        (layoutLines && edge.getLayoutLabelCenter(layoutLines)) ?? line.midPoint(),
        edge.textFontSize,
        edgeColor,
        this.project.stageStyleManager.currentStyle.Background,
        layoutLines !== undefined,
      );
    }
    // 加箭头
    const arrowHead = this.shouldRenderTargetArrow(edge)
      ? this.project.edgeRenderer.generateArrowHeadSvg(
          line.end.clone(),
          line.direction().normalize(),
          layoutLines ? 8 * width : 15,
          edgeColor,
        )
      : null;
    return (
      <>
        {lineBody}
        {textNode}
        {arrowHead}
      </>
    );
  }
  public getCycleStageSvg(): React.ReactNode {
    return <></>;
  }
  public getShiftingStageSvg(): React.ReactNode {
    return <></>;
  }

  private renderArrowHead(
    edge: LineEdge,
    direction: Vector,
    endPoint = edge.bodyLine.end.clone(),
    size = 15,
    sourceSegment?: Line,
  ) {
    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;
    const startPoint = (sourceSegment?.start ?? edge.bodyLine.start).clone();
    // edgeWidth = size / 8（size = 8 * edgeWidth）
    const edgeWidth = size / 8;
    this.project.edgeRenderer.renderArrowByType(
      endPoint,
      startPoint,
      direction,
      size,
      edgeColor,
      edge.arrowType || "default",
      edgeWidth,
      sourceSegment?.direction().normalize(),
    );
  }

  /**
   * 对三角形箭头，将线体终点从节点边缘往回缩进到三角形底边，
   * 避免线体穿入空心三角形内部。
   * 缩进量 = triSize = size * 1.8，其中 size = 8 * edgeWidth（世界坐标）
   */
  private getAdjustedLineEnd(endPoint: Vector, direction: Vector, arrowType: string, edgeWidth: number): Vector {
    if (arrowType === "hollow-triangle" || arrowType === "filled-triangle") {
      const size = 8 * edgeWidth;
      const triSize = size * 1.8;
      return endPoint.subtract(direction.clone().multiply(triSize));
    }
    return endPoint;
  }

  private shouldRenderTargetArrow(edge: LineEdge): boolean {
    if (isOrthogonalDiagram(edge.graphLayout) && edge.layoutLines && (!edge.arrowType || edge.arrowType === "default"))
      return false;
    return !(Settings.hideArrowWhenPointingToConnectPoint && edge.target instanceof ConnectPoint);
  }

  public renderShiftingState(edge: LineEdge): void {
    const shiftingMidPoint = edge.shiftingMidPoint;
    // 从source.Center到shiftingMidPoint的线
    const sourceRectangle = edge.source.collisionBox.getRectangle();
    const targetRectangle = edge.target.collisionBox.getRectangle();
    const startLine = new Line(
      sourceRectangle.getInnerLocationByRateVector(edge.sourceRectangleRate),
      shiftingMidPoint,
    );
    const endLine = new Line(shiftingMidPoint, targetRectangle.getInnerLocationByRateVector(edge.targetRectangleRate));
    const startPoint = sourceRectangle.getLineIntersectionPoint(startLine);
    const endPoint = targetRectangle.getLineIntersectionPoint(endLine);
    const scaledWidth = 2 * this.project.camera.currentScale;

    // 最后一段线体终点根据箭头类型缩进
    const arrowDirection = edge.target.collisionBox.getRectangle().getCenter().subtract(shiftingMidPoint).normalize();
    const adjustedEndPoint = this.getAdjustedLineEnd(endPoint, arrowDirection, edge.arrowType || "default", 2);

    this.renderLine(
      this.project.renderer.transformWorld2View(startPoint),
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      edge,
      scaledWidth,
    );
    this.renderLine(
      this.project.renderer.transformWorld2View(shiftingMidPoint),
      this.project.renderer.transformWorld2View(adjustedEndPoint),
      edge,
      scaledWidth,
    );

    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;
    this.project.edgeRenderer.renderLabel(edge, shiftingMidPoint, edge.textFontSize, edgeColor, "outlined");
    if (this.shouldRenderTargetArrow(edge)) {
      this.renderArrowHead(edge, arrowDirection, endPoint);
    }
  }

  public renderCycleState(edge: LineEdge): void {
    // 自环
    const edgeColor = edge.color.equals(Color.Transparent)
      ? this.project.stageStyleManager.currentStyle.StageObjectBorder
      : edge.color;
    this.project.shapeRenderer.renderArc(
      this.project.renderer.transformWorld2View(edge.target.collisionBox.getRectangle().location),
      (edge.target.collisionBox.getRectangle().size.y / 2) * this.project.camera.currentScale,
      Math.PI / 2,
      0,
      edgeColor,
      2 * this.project.camera.currentScale,
    );
    // 画箭头
    if (this.shouldRenderTargetArrow(edge)) {
      this.renderArrowHead(
        edge,
        new Vector(1, 0).rotateDegrees(15),
        edge.target.collisionBox.getRectangle().leftCenter,
      );
    }
    this.project.edgeRenderer.renderLabel(
      edge,
      edge.target.collisionBox.getRectangle().location.add(new Vector(0, -50)),
      edge.textFontSize,
      edgeColor,
      "singleLine",
    );
  }

  public renderVirtualEdge(startNode: ConnectableEntity, mouseLocation: Vector, sourceRectangleRate?: Vector): void {
    const rate = sourceRectangleRate ?? Vector.same(0.5);
    const startRect = startNode.collisionBox.getRectangle();

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const startInner = startRect.getInnerLocationByRateVector(rate);
    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(rate)) {
      start = Edge.getExactEdgePositionByRate(startRect, rate) ?? startInner;
    } else {
      start = startRect.getLineIntersectionPoint(new Line(startInner, mouseLocation));
    }

    const end = mouseLocation;
    const color = this.project.stageStyleManager.currentStyle.StageObjectBorder;
    this.project.curveRenderer.renderGradientLine(
      this.project.renderer.transformWorld2View(start),
      this.project.renderer.transformWorld2View(end),
      color.toTransparent(),
      color,
      2,
    );

    const direction = end.subtract(start);
    if (direction.magnitude() > 0) {
      this.project.edgeRenderer.renderArrowHead(end, direction.normalize(), 15, color);
    }
  }

  public renderVirtualConfirmedEdge(
    startNode: ConnectableEntity,
    endNode: ConnectableEntity,
    sourceRectangleRate?: Vector,
    targetRectangleRate?: Vector,
  ): void {
    const sourceRate = sourceRectangleRate ?? Vector.same(0.5);
    const targetRate = targetRectangleRate ?? Vector.same(0.5);
    const startRect = startNode.collisionBox.getRectangle();
    const endRect = endNode.collisionBox.getRectangle();

    const isCenterRate = (r: Vector): boolean => r.x === 0.5 && r.y === 0.5;

    const startInner = startRect.getInnerLocationByRateVector(sourceRate);
    const endInner = endRect.getInnerLocationByRateVector(targetRate);
    const line = new Line(startInner, endInner);

    let start: Vector;
    if (startNode instanceof ConnectPoint) {
      start = startNode.geometryCenter;
    } else if (!isCenterRate(sourceRate)) {
      start = Edge.getExactEdgePositionByRate(startRect, sourceRate) ?? startInner;
    } else {
      start = startRect.getLineIntersectionPoint(line);
    }

    let end: Vector;
    if (endNode instanceof ConnectPoint) {
      end = endNode.geometryCenter;
    } else if (!isCenterRate(targetRate)) {
      end = Edge.getExactEdgePositionByRate(endRect, targetRate) ?? endInner;
    } else {
      end = endRect.getLineIntersectionPoint(line);
    }

    const colorStart = this.project.stageStyleManager.currentStyle.effects.successShadow.toNewAlpha(0.5);
    const colorEnd = this.project.stageStyleManager.currentStyle.effects.successShadow.toSolid();
    this.project.curveRenderer.renderGradientLine(
      this.project.renderer.transformWorld2View(start),
      this.project.renderer.transformWorld2View(end),
      colorStart,
      colorEnd,
      2,
    );

    const direction = end.subtract(start);
    if (direction.magnitude() > 0) {
      this.project.edgeRenderer.renderArrowHead(end, direction.normalize(), 15, colorEnd);
    }
  }
}
