import { Project, service } from "@/core/Project";
import { Association } from "@/core/stage/stageObject/abstract/Association";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { SyncAssociation } from "@/core/stage/stageObject/association/SyncAssociation";
import { LatexNode } from "@/core/stage/stageObject/entity/LatexNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { Color } from "@graphif/data-structures";

type ColorableStageObject = TextNode | Section | PenStroke | SvgNode | LatexNode | UrlNode | Association;

/**
 * 管理所有 节点/连线 的颜色
 * 不仅包括添加颜色和去除颜色，还包括让颜色变暗和变亮等
 */
@service("stageObjectColorManager")
export class StageObjectColorManager {
  private preview?: { color: Color; objects: ColorableStageObject[] };

  constructor(private readonly project: Project) {}

  static canSetColor(object: StageObject): object is ColorableStageObject {
    return (
      object instanceof TextNode ||
      object instanceof Section ||
      object instanceof PenStroke ||
      object instanceof SvgNode ||
      object instanceof LatexNode ||
      object instanceof UrlNode ||
      (object instanceof Association && !(object instanceof SyncAssociation))
    );
  }

  private selectedColorableObjects() {
    return this.project.stageManager.getSelectedStageObjects().filter(StageObjectColorManager.canSetColor);
  }

  setSelectedStageObjectColor(color: Color, skipHistory = false) {
    for (const object of this.selectedColorableObjects()) {
      if (object instanceof TextNode) {
        object.setColor(color);
        this.project.syncAssociationManager.syncFrom(object, "color");
      } else if (object instanceof SvgNode) {
        void object.changeColor(color);
      } else {
        object.color = color;
      }
    }
    if (!skipHistory) this.project.historyManager.recordStep();
    this.refreshCanvas();
  }

  previewSelectedStageObjectColor(color: Color) {
    // SVG 改色会替换附件，只在确认时执行。
    const objects = this.selectedColorableObjects().filter((object) => !(object instanceof SvgNode));
    const preview = { color, objects };
    this.preview = preview;
    this.refreshCanvas();
    return () => {
      if (this.preview !== preview) return;
      this.preview = undefined;
      if (!this.project.closing) this.refreshCanvas();
    };
  }

  renderWithColorPreview(render: () => void) {
    const preview = this.preview;
    if (!preview) {
      render();
      return;
    }
    // 预览只作用于绘制帧，保存和撤销历史仍读取原色。
    const previous = preview.objects.map((object) => ({
      object,
      color: object.color,
      showColorInMindMap: object instanceof TextNode ? object.showColorInMindMap : undefined,
    }));
    try {
      for (const { object } of previous) {
        if (object instanceof TextNode) object.setColor(preview.color);
        else object.color = preview.color;
      }
      render();
    } finally {
      for (const { object, color, showColorInMindMap } of previous) {
        object.color = color;
        if (object instanceof TextNode) object.showColorInMindMap = showColorInMindMap;
      }
    }
  }

  private refreshCanvas() {
    this.project.controller.resetCountdownTimer();
    this.project.loop();
  }

  darkenNodeColor() {
    for (const node of this.project.stageManager.getTextNodes()) {
      if (node.isSelected && node.color) {
        const darkenedColor = node.color.clone();
        darkenedColor.r = Math.max(darkenedColor.r - 20, 0);
        darkenedColor.g = Math.max(darkenedColor.g - 20, 0);
        darkenedColor.b = Math.max(darkenedColor.b - 20, 0);
        node.color = darkenedColor;
      }
    }
    this.project.historyManager.recordStep();
  }

  lightenNodeColor() {
    for (const node of this.project.stageManager.getTextNodes()) {
      if (node.isSelected && node.color) {
        const lightenedColor = node.color.clone();
        lightenedColor.r = Math.min(lightenedColor.r + 20, 255);
        lightenedColor.g = Math.min(lightenedColor.g + 20, 255);
        lightenedColor.b = Math.min(lightenedColor.b + 20, 255);
        node.color = lightenedColor;
      }
    }
    this.project.historyManager.recordStep();
  }
}
