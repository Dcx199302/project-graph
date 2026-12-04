import { Project, service } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { Color, colorInvert, Vector } from "@graphif/data-structures";

@service("urlNodeRenderer")
export class UrlNodeRenderer {
  constructor(private readonly project: Project) {}

  render(node: UrlNode): void {
    const { renderer, shapeRenderer, camera, stageStyleManager } = this.project;
    const style = stageStyleManager.currentStyle;
    const scale = camera.currentScale;
    const cardScale = node.cardScale * scale;
    const hovered = node.rectangle.isPointIn(renderer.transformView2World(MouseLocation.vector()));
    if (node.isSelected) {
      this.project.collisionBoxRenderer.render(node.collisionBox, style.CollideBoxSelected);
    }

    const border = style.StageObjectBorder;
    const fill = node.color.a === 0 ? border.toNewAlpha(0.06) : node.color;
    const textColor = colorInvert(node.color.a === 1 ? node.color : style.Background);
    shapeRenderer.renderRect(
      renderer.transformWorld2View(node.rectangle),
      fill,
      border.toNewAlpha(hovered ? 0.65 : 0.32),
      1.5 * cardScale,
      Renderer.NODE_ROUNDED_RADIUS * cardScale,
    );

    const titleSize = node.titleSize * scale;
    if (titleSize <= Settings.ignoreTextNodeTextRenderLessThanFontSize) return;
    if (!node.isEditingTitle)
      this.project.textRenderer.renderText(
        node.cardTitle,
        renderer.transformWorld2View(
          new Vector(node.rectangle.left + node.padding, node.rectangle.center.y - node.titleSize / 2),
        ),
        titleSize,
        textColor,
        undefined,
        UrlNode.titleWeight,
      );

    const icon = renderer.transformWorld2View(node.iconRectangle);
    shapeRenderer.renderRect(icon, textColor.toNewAlpha(hovered ? 0.2 : 0.1), Color.Transparent, 0, 8 * cardScale);
    const ctx = this.project.canvas.ctx;
    ctx.save();
    ctx.translate(icon.left, icon.top);
    ctx.scale(cardScale, cardScale);
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = textColor.toString();
    ctx.beginPath();
    for (const [[x, y], ...points] of UrlNode.arrowPaths) {
      ctx.moveTo(x, y);
      for (const [px, py] of points) ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }
}
