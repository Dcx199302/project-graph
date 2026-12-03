import { Project, service } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { Settings } from "@/core/service/Settings";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { replaceTextWhenProtect } from "@/utils/font";
import { Color, colorInvert, mixColors, Vector } from "@graphif/data-structures";
import { CubicBezierCurve, Rectangle } from "@graphif/shapes";
import i18next from "i18next";

@service("sectionRenderer")
export class SectionRenderer {
  constructor(private readonly project: Project) {}

  private titleText(section: Section) {
    if (section.text.trim()) return section.text.trim().replace(/[\r\n]+/g, " ");
    return Settings.protectingPrivacy
      ? "+"
      : i18next.t("section.addTitle", { ns: "renderer", defaultValue: "添加标题" });
  }

  getCompactTitleBounds(section: Section): Rectangle {
    return this.getTitleLayout(section, this.project.renderer.transformWorld2View(section.rectangle), false).bounds;
  }

  getTitleBackground(section: Section, covered: boolean): Color {
    const { Background } = this.project.stageStyleManager.currentStyle;
    const fillSection = Settings.sectionBackgroundFillMode === "full";
    const tint = section.isCollapsed ? section.color.a : fillSection ? Math.min(section.color.a, 0.5) : 0;
    const background = mixColors(Background, section.color, tint);
    if (!covered) return background;
    const highlight = section.color.a === 0 ? Background : section.color;
    return mixColors(background, highlight, Settings.sectionBigTitleOpacity);
  }

  private getTitleLayout(section: Section, viewRect: Rectangle, aboveSection: boolean) {
    const inset = Math.max(Section.titleInset, this.project.camera.currentScale + 2);
    const insetX = Math.min(inset, viewRect.width / 4);
    const insetY = aboveSection ? 0 : Math.min(inset, viewRect.height / 4);
    const width = viewRect.width - 2 * insetX;
    const height = aboveSection ? Infinity : viewRect.height - 2 * insetY;
    const padding = new Vector(
      Math.min(Section.titlePadding.x, width / 8),
      Math.min(Section.titlePadding.y, height / 8),
    );
    const title = this.titleText(section);
    const text = Settings.protectingPrivacy ? replaceTextWhenProtect(title) : title;
    const textSize = this.project.textRenderer.measureMultiLineTextSize(text, Section.titleFontSize, Infinity, 1);
    const fits = textSize.x + 2 * padding.x <= width && textSize.y + 2 * padding.y <= height;
    const size = new Vector(
      Math.min(width, Section.getTitleSize(textSize).x),
      Math.min(height, textSize.y + 2 * padding.y),
    );
    const location = viewRect.location.add(new Vector(insetX, aboveSection ? -size.y - 2 : insetY));
    return {
      bounds: new Rectangle(location, size),
      title,
      textLocation: location.add(padding),
      textSize,
      fits,
    };
  }

  renderTitle(section: Section, viewport: Rectangle): Rectangle | undefined {
    if (section.isEditingTitle) return;
    const hasTitle = section.text.trim().length > 0;
    const { Background, StageObjectBorder } = this.project.stageStyleManager.currentStyle;
    const viewRect = this.project.renderer.transformWorld2View(section.rectangle);
    if (viewRect.width <= 0 || viewRect.height <= 0) return;

    const overviewMode =
      hasTitle && this.project.sectionMethods.isSectionBigTitleActive(section)
        ? Settings.sectionBitTitleRenderType
        : "none";
    const maxSide = Math.max(viewRect.width, viewRect.height);
    const background = this.getTitleBackground(section, overviewMode === "cover" && maxSide >= 20);
    if (overviewMode === "cover" && viewport.isCollideWith(viewRect)) {
      const bounds = this.project.textRenderer.renderWrappedTextInRectangle(
        section.text,
        viewRect,
        colorInvert(background),
        Section.titleFontSize,
      );
      if (bounds && viewport.isCollideWith(bounds)) return bounds;
    }

    let aboveSection = overviewMode === "top" && maxSide >= 20;
    let layout = this.getTitleLayout(section, viewRect, aboveSection);
    if (
      aboveSection &&
      (!layout.fits || !viewport.isCollideWith(new Rectangle(layout.textLocation, layout.textSize)))
    ) {
      aboveSection = false;
      layout = this.getTitleLayout(section, viewRect, false);
    }
    const { bounds, title, textLocation, fits } = layout;
    if ((hasTitle && !fits) || !viewport.isCollideWith(bounds)) return;

    if (aboveSection || !hasTitle) {
      this.project.shapeRenderer.renderRect(
        bounds,
        Color.Transparent,
        aboveSection ? StageObjectBorder : StageObjectBorder.toNewAlpha(0.45),
        1,
        4,
      );
    }
    if (!fits) return bounds;

    const ctx = this.project.canvas.ctx;
    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(bounds.left, bounds.top, bounds.width, bounds.height);
      ctx.clip();
      this.project.textRenderer.renderText(
        title,
        textLocation,
        Section.titleFontSize,
        colorInvert(aboveSection ? Background : background).toNewAlpha(hasTitle ? 1 : 0.7),
      );
    } finally {
      ctx.restore();
    }
    return bounds;
  }

  private getBorderWidth(section: Section): number {
    const scale = this.project.camera.currentScale;
    // 放大时逐渐接近 3 个屏幕像素，避免边框盖过组内内容。
    const width = scale <= 1 ? 2 * scale : 3 - 1 / scale;
    return Math.max(section.parentSection ? 0 : 1, width);
  }

  private get borderColor(): Color {
    const color = this.project.stageStyleManager.currentStyle.StageObjectBorder;
    return color.toNewAlpha(color.a * 0.6);
  }

  /** 画折叠状态 */
  private renderCollapsed(section: Section) {
    // 折叠状态
    const borderWidth = this.getBorderWidth(section);
    const borderColor = this.borderColor;
    const renderRectangle = new Rectangle(
      this.project.renderer.transformWorld2View(section.rectangle.location),
      section.rectangle.size.multiply(this.project.camera.currentScale),
    );
    this.project.shapeRenderer.renderRect(
      renderRectangle,
      section.color,
      mixColors(borderColor, Color.Black, 0.5).toNewAlpha(borderColor.a),
      borderWidth,
      Renderer.NODE_ROUNDED_RADIUS,
    );
    // 外框
    this.project.shapeRenderer.renderRect(
      new Rectangle(
        this.project.renderer.transformWorld2View(section.rectangle.location.subtract(Vector.same(4))),
        section.rectangle.size.add(Vector.same(4 * 2)).multiply(this.project.camera.currentScale),
      ),
      section.color,
      borderColor,
      borderWidth,
      Renderer.NODE_ROUNDED_RADIUS + 4 * this.project.camera.currentScale,
    );
    // 选中时渲染展开尺寸的虚线框
    if (section.isSelected) {
      const normalRect = section["_collisionBoxNormal"].getRectangle();
      this.project.shapeRenderer.renderDashedRect(
        new Rectangle(
          this.project.renderer.transformWorld2View(normalRect.location),
          normalRect.size.multiply(this.project.camera.currentScale),
        ),
        Color.Transparent,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        1.5 * this.project.camera.currentScale,
        Renderer.NODE_ROUNDED_RADIUS,
        6 * this.project.camera.currentScale,
      );
    }
  }

  // 非折叠状态
  private renderNoCollapse(section: Section) {
    const isBigTitleActive = this.project.sectionMethods.isSectionBigTitleActive(section);
    const borderWidth = this.getBorderWidth(section);
    const borderStyle = section.borderStyle;

    if (borderStyle === "none") {
      // 无边框：不绘制任何边框
    } else if (borderStyle === "dashed") {
      // 大标题激活时 dash/gap 固定为屏幕像素，普通视野下随缩放
      const dashLength = isBigTitleActive ? 10 : 12 * this.project.camera.currentScale;
      this.project.shapeRenderer.renderDashedRect(
        new Rectangle(
          this.project.renderer.transformWorld2View(section.rectangle.location),
          section.rectangle.size.multiply(this.project.camera.currentScale),
        ),
        Color.Transparent,
        this.borderColor,
        borderWidth,
        Renderer.NODE_ROUNDED_RADIUS,
        dashLength,
      );
    } else {
      // 实线边框（默认）
      this.project.shapeRenderer.renderRect(
        new Rectangle(
          this.project.renderer.transformWorld2View(section.rectangle.location),
          section.rectangle.size.multiply(this.project.camera.currentScale),
        ),
        Color.Transparent,
        this.borderColor,
        borderWidth,
        Renderer.NODE_ROUNDED_RADIUS,
      );
    }
  }

  renderBackgroundColor(section: Section) {
    if (Settings.sectionBackgroundFillMode !== "full") return;
    const color = section.color.toNewAlpha(Math.min(section.color.a, 0.5));
    this.project.shapeRenderer.renderRect(
      this.project.renderer.transformWorld2View(section.rectangle),
      color,
      Color.Transparent,
      0,
      Renderer.NODE_ROUNDED_RADIUS,
    );
  }

  renderOverviewHighlight(section: Section) {
    if (!this.project.sectionMethods.isSectionBigTitleActive(section)) return;
    const viewRect = this.project.renderer.transformWorld2View(section.rectangle);
    if (Math.max(viewRect.width, viewRect.height) < 20 && !section.isSelected && !section.isEditingTitle) return;
    const color = section.color.a === 0 ? this.project.stageStyleManager.currentStyle.Background : section.color;
    this.project.shapeRenderer.renderRect(
      viewRect,
      color.toNewAlpha(Settings.sectionBigTitleOpacity),
      Color.Transparent,
      0,
      Renderer.NODE_ROUNDED_RADIUS,
    );
  }

  render(section: Section): void {
    if (section.isHiddenBySectionCollapse) {
      return;
    }

    if (section.isCollapsed) {
      // 折叠状态
      this.renderCollapsed(section);
    } else {
      // 非折叠状态
      this.renderNoCollapse(section);
    }

    if (!section.isSelected && this.project.references.sections[section.text]) {
      this.project.referenceBlockRenderer.renderSourceSectionBorder(
        section,
        this.project.references.sections[section.text].length,
      );
    }

    if (section.isSelected) {
      // 在外面增加一个框，编辑标题时以虚线渲染
      this.project.collisionBoxRenderer.render(
        section.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        section.isEditingTitle,
      );
      // 锁定且选中时：在碰撞箱矩形右上角画半透明绿色三角形（右上角点、右边上四分之一点、上边右四分之一点）
      if (section.locked && !section.isEditingTitle) {
        const rect = section.collisionBox.getRectangle();
        const p1 = rect.rightTop; // 最右上角
        const p2 = new Vector(rect.right, rect.top + rect.size.y / 4); // 右边上四分之一
        const p3 = new Vector(rect.right - rect.size.x / 4, rect.top); // 上边右四分之一
        const pointsView = [p1, p2, p3].map((p) => this.project.renderer.transformWorld2View(p));
        const fillColor = this.project.stageStyleManager.currentStyle.CollideBoxSelected.toNewAlpha(0.35);
        this.project.shapeRenderer.renderPolygonAndFill(pointsView, fillColor, fillColor, 0, "round");
      }
    }
    // debug: 绿色虚线 观察父子关系
    if (Settings.showDebug) {
      for (const child of section.children) {
        const start = section.rectangle.topCenter;
        const end = child.collisionBox.getRectangle().leftTop;
        const DIS = 100;
        // const rate = (end.y - start.y) / section.rectangle.height;
        this.project.curveRenderer.renderGradientBezierCurve(
          new CubicBezierCurve(
            this.project.renderer.transformWorld2View(start),
            this.project.renderer.transformWorld2View(start.add(new Vector(0, -DIS))),
            this.project.renderer.transformWorld2View(end.add(new Vector(0, -DIS))),
            this.project.renderer.transformWorld2View(end),
          ),
          Color.Green,
          Color.Red,
          2 * this.project.camera.currentScale,
        );
      }
    }
  }
}
