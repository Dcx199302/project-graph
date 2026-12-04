import { Project, service } from "@/core/Project";
import { TabWorkspace } from "@/core/TabWorkspace";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { Settings } from "@/core/service/Settings";
import { EntityCreateFlashEffect } from "@/core/service/feedbackService/effectEngine/concrete/EntityCreateFlashEffect";
import { RectangleLittleNoteEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleLittleNoteEffect";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import type { Edge } from "@/core/stage/stageObject/association/Edge";
import { LineEdge } from "@/core/stage/stageObject/association/LineEdge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode, type TextNodeResizeAnchor } from "@/core/stage/stageObject/entity/TextNode";
import { Direction } from "@/types/directions";
import { resolveFontFamily } from "@/utils/font";
import type { Color } from "@graphif/data-structures";
import { colorInvert, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { toast } from "sonner";
import { activeTabAtom, store, workspacePanelAtom } from "@/state";
import {
  autoChangeTextNodeToLatexNode,
  autoChangeTextNodeToReferenceBlock,
  AutoCompleteManager,
  LatexPreviewManager,
} from "./utilsControlTools";

/**
 * 这里是专门存放代码相同的地方
 *    因为有可能多个控制器公用同一个代码，
 */
@service("controllerUtils")
export class ControllerUtils {
  private readonly autoComplete: AutoCompleteManager;
  private edgeEditor?: {
    uuid: string;
    element: HTMLTextAreaElement;
    resize: () => void;
  };

  constructor(private readonly project: Project) {
    this.autoComplete = new AutoCompleteManager(project);
  }

  private viewRectangleToClient(rectangle: Rectangle) {
    const scale = this.project.canvas.viewToClientScale();
    return new Rectangle(
      this.project.canvas.viewToClient(rectangle.location),
      new Vector(rectangle.width * scale.x, rectangle.height * scale.y),
    );
  }

  /**
   * 编辑节点
   * @param clickedNode
   */
  editTextNode(
    clickedNode: TextNode,
    selectAll = true,
    autoFormatTree = Settings.textNodeAutoFormatTreeWhenInput,
    resizeAnchor?: TextNodeResizeAnchor,
  ) {
    this.project.controller.isCameraLocked = true;
    // 停止摄像机漂移
    this.project.camera.stopImmediately();
    // 停止实体移动漂移
    this.project.entityMoveManager.stopImmediately();
    const rectWorld = clickedNode.collisionBox.getRectangle();
    const rectView = this.project.renderer.transformWorld2View(rectWorld);
    const rectClient = this.viewRectangleToClient(rectView);
    const clientScale = this.project.canvas.viewToClientScale();
    // 编辑节点
    const textBeforeEdit = clickedNode.text;
    // 进入编辑状态时，取消所有其他节点的选中，只保留当前节点选中
    this.project.stageManager.clearSelectAll();
    clickedNode.isSelected = true;
    clickedNode.isEditing = true;
    // 添加进入编辑状态的闪烁特效（只在默认缩放级别时显示）
    if (this.project.camera.isDefaultZoom()) {
      this.project.effects.addEffect(
        RectangleLittleNoteEffect.fromUtilsLittleNote(
          clickedNode,
          this.project.stageStyleManager.currentStyle.effects.successShadow,
        ),
      );
    }
    const syncTextareaPositionWithNode = (ele: HTMLTextAreaElement) => {
      const currentRectView = this.project.renderer.transformWorld2View(clickedNode.collisionBox.getRectangle());
      const currentRectClient = this.viewRectangleToClient(currentRectView);
      if (resizeAnchor === "right") {
        ele.style.right = `${(window.innerWidth - currentRectClient.right).toFixed(2)}px`;
      } else {
        ele.style.left = `${currentRectClient.left.toFixed(2)}px`;
      }
      if (resizeAnchor === "bottomCenter") {
        ele.style.bottom = `${(window.innerHeight - currentRectClient.bottom).toFixed(2)}px`;
      } else {
        ele.style.top = `${currentRectClient.top.toFixed(2)}px`;
      }
      ele.style.minWidth = `${currentRectClient.width.toFixed(2)}px`;
      ele.style.minHeight = `${currentRectClient.height.toFixed(2)}px`;
      ele.style.height = `${currentRectClient.height.toFixed(2)}px`;
      if (clickedNode.sizeAdjust === "manual") {
        ele.style.width = `${currentRectClient.width.toFixed(2)}px`;
      }
    };
    const relayoutTreeWhileEditing = () => {
      if (this.project.autoLayout.getPreservedLayout(clickedNode)) return;
      const rootNodes = this.project.graphMethods.getRoots(clickedNode, true);
      if (rootNodes.length !== 1) {
        return;
      }
      const rootNode = rootNodes[0];
      if (this.project.autoLayout.hasPreservedLayoutInTree(rootNode)) return;
      const validationResult = this.project.graphMethods.validateTreeStructure(rootNode, true);
      if (!validationResult.isValid) {
        return;
      }
      this.project.autoLayoutFastTree.autoLayoutFastTreeMode(rootNode);
      rootNode.isSelected = false;
      clickedNode.isSelected = true;
    };
    let lastAutoCompleteTabId: string;
    // 实时 LaTeX 预览管理器（输入 $...$ 时在节点上方显示）
    const latexPreview = new LatexPreviewManager();

    this.project.inputElement
      .textarea(
        clickedNode.text,
        (text, ele) => {
          const currentRequestId = latexPreview.nextRequestId();
          if (lastAutoCompleteTabId) {
            void TabWorkspace.close(lastAutoCompleteTabId);
          }
          // 自动补全逻辑
          this.autoComplete.handle(text, clickedNode, ele, (value) => {
            lastAutoCompleteTabId = value;
          });
          // onChange
          clickedNode.rename(text, resizeAnchor);
          if (autoFormatTree) {
            relayoutTreeWhileEditing();
          }
          syncTextareaPositionWithNode(ele);
          // 宽度由 inputElement.tsx 的 adjustSize（镜像 div 测量）负责，此处不再重复设置
          // 自动调整它的外层框的大小
          const fatherSections = this.project.sectionMethods.getFatherSectionsList(clickedNode);
          for (const section of fatherSections) {
            section.adjustLocationAndSize();
          }

          // 实时 LaTeX 预览：检测光标附近的 $...$ 片段
          const cursor =
            ele.selectionStart === null
              ? text.length
              : ele.selectionStart > 0 && text[ele.selectionStart - 1] === "$"
                ? ele.selectionStart - 1
                : ele.selectionStart;
          const latexContent = LatexPreviewManager.getInlineLatexAtCursor(text, cursor);
          if (latexContent !== null) {
            if (!latexPreview.isDismissed() && currentRequestId === latexPreview.currentRequestId()) {
              const currentRectView = this.project.renderer.transformWorld2View(
                clickedNode.collisionBox.getRectangle(),
              );
              latexPreview.update(latexContent, this.viewRectangleToClient(currentRectView));
            }
          } else {
            latexPreview.remove();
          }
        },
        {
          position: "fixed",
          resize: "none",
          boxSizing: "border-box",
          overflow: "hidden",
          whiteSpace: "pre-wrap",
          wordBreak: "break-all",
          left: resizeAnchor === "right" ? undefined : `${rectClient.left.toFixed(2)}px`,
          right: resizeAnchor === "right" ? `${(window.innerWidth - rectClient.right).toFixed(2)}px` : undefined,
          top: resizeAnchor === "bottomCenter" ? undefined : `${rectClient.top.toFixed(2)}px`,
          bottom:
            resizeAnchor === "bottomCenter" ? `${(window.innerHeight - rectClient.bottom).toFixed(2)}px` : undefined,
          // ====
          // auto 模式：初始给节点宽度+8作为起始值，adjustSize 会用镜像 div 立即修正
          // manual 模式：宽度固定为节点当前宽度，不扩展
          width: `${(clickedNode.sizeAdjust === "manual" ? rectClient.width : rectClient.width + 8 * clientScale.x).toFixed(2)}px`,
          minWidth: `${rectClient.width.toFixed(2)}px`,
          minHeight: `${rectClient.height.toFixed(2)}px`,
          height: `${rectClient.height.toFixed(2)}px`,
          padding: `${clickedNode.getPadding() * this.project.camera.currentScale * clientScale.x}px`,
          fontSize: `${clickedNode.getFontSize() * this.project.camera.currentScale * clientScale.x}px`,
          backgroundColor: "transparent",
          color: (clickedNode.fillColor.a === 1
            ? colorInvert(clickedNode.fillColor)
            : colorInvert(this.project.stageStyleManager.currentStyle.Background)
          ).toHexStringWithoutAlpha(),
          // 编辑描边由 Canvas 绘制，避免 WebView 的 CSS 圆角与节点轮廓不一致。
          outline: "none",
          border: "none",
          borderRadius: `${clickedNode.getBorderRadius() * clientScale.x}px`,
        },
        selectAll,
        Settings.textNodeExitEditModeOnWheel,
        { fixedWidth: clickedNode.sizeAdjust === "manual" ? rectClient.width : undefined },
      )
      .then(async () => {
        void TabWorkspace.close(lastAutoCompleteTabId);
        // 移除 LaTeX 实时预览 div
        latexPreview.dismiss();
        clickedNode!.isEditing = false;
        this.project.controller.isCameraLocked = false;
        // 完整公式在退出编辑时转换，编辑期间保留源码。
        const convertedToLatex = autoChangeTextNodeToLatexNode(this.project, clickedNode);
        if (convertedToLatex || clickedNode.text !== textBeforeEdit) {
          this.project.historyManager.recordStep();
        }

        if (!convertedToLatex) await autoChangeTextNodeToReferenceBlock(this.project, clickedNode);
      });
  }

  positionEdgeEditor(uuid: string, center: Vector, size: number, color: Color): boolean {
    const editor = this.edgeEditor;
    if (editor?.uuid !== uuid) return false;

    if (Settings.textIntegerLocationAndSizeRender) {
      center = center.toInteger();
      size = Math.round(size);
    }
    const location = this.project.canvas.viewToClient(center);
    const { x: clientScale } = this.project.canvas.viewToClientScale();
    const fontSize = `${Math.max(1, size * clientScale).toFixed(2)}px`;
    const { style } = editor.element;
    style.left = `${location.x.toFixed(2)}px`;
    style.top = `${location.y.toFixed(2)}px`;
    style.color = color.toString();
    if (style.fontSize !== fontSize) {
      style.fontSize = fontSize;
      editor.resize();
    }
    style.opacity = "1";
    return true;
  }

  async editEdgeText(edge: Edge | MultiTargetUndirectedEdge, selectAll = true): Promise<void> {
    if (this.edgeEditor) return;
    const originalText = edge.text;
    this.project.controller.isCameraLocked = true;
    this.project.controller.resetCountdownTimer();
    this.project.camera.stopImmediately();
    this.project.loop();
    try {
      await this.project.inputElement.textarea(
        edge.text,
        (text) => {
          edge.rename(text);
        },
        {
          position: "fixed",
          resize: "none",
          boxSizing: "border-box",
          overflow: "hidden",
          whiteSpace: "pre",
          textAlign: "center",
          lineHeight: "1.2",
          transform: "translate(-50%, -50%)",
          minWidth: "1em",
          padding: "0 0.15em",
          cursor: "text",
          userSelect: "text",
          fontFamily: resolveFontFamily(),
          opacity: "0",
          backgroundColor: this.project.stageStyleManager.currentStyle.Background.toString(),
          border: "none",
          outline: "none",
        },
        selectAll,
        false,
        {
          edgeLabel: (element, resize) => {
            this.edgeEditor = { uuid: edge.uuid, element, resize };
            const center = this.project.renderer.transformWorld2View(edge.textRectangle.center);
            const fontSize =
              "textFontSize" in edge && typeof edge.textFontSize === "number" ? edge.textFontSize : Renderer.FONT_SIZE;
            const color =
              edge.color.a === 0 ? this.project.stageStyleManager.currentStyle.StageObjectBorder : edge.color;
            this.positionEdgeEditor(edge.uuid, center, fontSize * this.project.camera.currentScale, color);
          },
        },
      );
      if (edge.text !== originalText) {
        this.project.historyManager.recordStep();
      }
    } finally {
      this.edgeEditor = undefined;
      this.project.controller.isCameraLocked = false;
      this.project.controller.resetCountdownTimer();
    }
  }

  /**
   * 通过快捷键的方式来打开Entity的详细信息编辑
   */
  editNodeDetailsByKeyboard() {
    const nodes = this.project.stageManager.getSelectedEntities();
    if (nodes.length === 0) {
      toast.error("请先选择一个节点，才能编辑详细信息");
      return;
    }
    this.editNodeDetails(nodes[0]);
  }

  editNodeDetails(clickedNode: Entity) {
    if (this.project.closing || !this.project.stage.includes(clickedNode)) return;
    const selected = this.project.stageManager.getSelectedEntities();
    if (selected.length !== 1 || selected[0] !== clickedNode) {
      this.project.stageManager.clearSelectAll();
      clickedNode.isSelected = true;
      this.project.loop();
    }
    if (store.get(activeTabAtom) !== this.project) TabWorkspace.focus(this.project.id);
    store.set(workspacePanelAtom, { page: "details", open: true });
  }

  async addTextNodeByLocation(location: Vector, selectCurrent: boolean = false, autoEdit: boolean = false) {
    const sections = this.project.sectionMethods.getSectionsByInnerLocation(location);
    // 新建节点
    const uuid = await this.project.nodeAdder.addTextNodeByClick(location, sections, selectCurrent);
    if (autoEdit) {
      // 自动进入编辑模式
      this.textNodeInEditModeByUUID(uuid);
    }
    return uuid;
  }
  createConnectPoint(location: Vector) {
    const sections = this.project.sectionMethods.getSectionsByInnerLocation(location);
    this.project.nodeAdder.addConnectPoint(location, sections);
  }

  addTextNodeFromCurrentSelectedNode(direction: Direction, selectCurrent = false) {
    const resizeAnchors: Partial<Record<Direction, TextNodeResizeAnchor>> = {
      [Direction.Left]: "right",
      [Direction.Up]: "bottomCenter",
      [Direction.Down]: "topCenter",
    };
    this.project.nodeAdder.addTextNodeFromCurrentSelectedNode(direction, selectCurrent).then((uuid) => {
      setTimeout(() => {
        this.textNodeInEditModeByUUID(uuid, resizeAnchors[direction], false);
      });
    });
  }

  textNodeInEditModeByUUID(uuid: string, resizeAnchor?: TextNodeResizeAnchor, autoFormatTree?: boolean) {
    const createNode = this.project.stageManager.getTextNodeByUUID(uuid);
    if (createNode === null) {
      // 说明 创建了立刻删掉了
      return;
    }
    // 整特效
    this.project.effects.addEffect(EntityCreateFlashEffect.fromCreateEntity(createNode));
    this.editTextNode(createNode, true, autoFormatTree, resizeAnchor);
  }

  /**
   * 检测鼠标是否点击到了某个stage对象上
   * @param clickedLocation
   */
  getClickedStageObject(clickedLocation: Vector) {
    const clickedTitle = this.project.entityRenderer.findSectionTitleAt(
      this.project.renderer.transformWorld2View(clickedLocation),
    );
    if (clickedTitle) return clickedTitle;
    let clickedStageObject: StageObject | null = this.project.stageManager.findEntityByLocation(clickedLocation);
    // 补充：在大标题覆盖形态下，空白区域也应该稳定命中对应的 Section。
    if (clickedStageObject === null) {
      const clickedSections = this.project.sectionMethods.getSectionsByInnerLocation(clickedLocation);
      clickedStageObject =
        clickedSections.find((section) => this.project.sectionMethods.isSectionBigTitleActive(section)) ?? null;
    }
    if (clickedStageObject === null) {
      for (const association of this.project.stageManager.getAssociations()) {
        if (!association.isPhysical) {
          continue; // 非物理对象（如 SyncAssociation）不参与点击检测
        }
        if (association instanceof LineEdge) {
          if (association.target.isHiddenBySectionCollapse && association.source.isHiddenBySectionCollapse) {
            continue;
          }
        }
        if (association.collisionBox.isContainsPoint(clickedLocation)) {
          clickedStageObject = association;
          break;
        }
      }
    }
    return clickedStageObject;
  }

  /**
   * 鼠标是否点击在了调整大小的小框上
   * @param clickedLocation
   */
  isClickedResizeRect(clickedLocation: Vector): boolean {
    const selectedEntities = this.project.stageManager.getSelectedStageObjects();

    for (const selectedEntity of selectedEntities) {
      // 检查是否是支持缩放的实体类型
      if (
        selectedEntity instanceof TextNode ||
        selectedEntity instanceof ImageNode ||
        selectedEntity instanceof SvgNode ||
        selectedEntity instanceof MediaNode ||
        selectedEntity instanceof ReferenceBlockNode
      ) {
        // 对TextNode进行特殊处理，只在手动模式下允许缩放
        if (selectedEntity instanceof TextNode && selectedEntity.sizeAdjust === "auto") {
          continue;
        }

        const resizeRect = selectedEntity.getResizeHandleRect();
        if (resizeRect.isPointIn(clickedLocation)) {
          // 点中了扩大缩小的东西
          return true;
        }
      }
    }
    return false;
  }

  /**
   * 将选中的内容标准化
   * 如果选中了外层的section，也选中了内层的物体，则取消选中内部的物体
   */
  public selectedEntityNormalizing() {
    const selectedEntities = this.project.stageManager.getSelectedEntities();
    const shallowerSections = this.project.sectionMethods.shallowerSection(
      selectedEntities.filter((entity) => entity instanceof Section),
    );
    const shallowerEntities = this.project.sectionMethods.shallowerNotSectionEntities(selectedEntities);
    for (const entity of selectedEntities) {
      if (entity instanceof Section) {
        if (!shallowerSections.includes(entity)) {
          entity.isSelected = false;
        }
      } else {
        if (!shallowerEntities.includes(entity)) {
          entity.isSelected = false;
        }
      }
    }
  }

  private getSectionTitleEditorStyle(rectangle: Rectangle, title: string): Partial<CSSStyleDeclaration> {
    const titleRect = this.viewRectangleToClient(rectangle);
    const canvasRect = this.project.canvas.element.getBoundingClientRect();
    const left = Math.max(canvasRect.left, 0) + 8;
    const top = Math.max(canvasRect.top, 0) + 8;
    const right = Math.min(canvasRect.right, window.innerWidth) - 8;
    const bottom = Math.min(canvasRect.bottom, window.innerHeight) - 8;
    const minWidth = Math.min(88, Math.max(1, right - left));
    const fontSize = Section.titleFontSize;
    const minHeight = Math.min(Math.ceil(fontSize * 1.35) + 8, Math.max(1, bottom - top));
    const initialHeight = Math.min(
      minHeight + Math.ceil((title.split("\n").length - 1) * fontSize * 1.35),
      144,
      Math.max(1, bottom - top),
    );
    const x = Math.max(left, Math.min(titleRect.left, right - minWidth));
    const y = Math.max(top, Math.min(titleRect.top, bottom - initialHeight));
    const maxWidth = Math.min(360, right - x);
    const maxHeight = Math.min(144, bottom - y);
    const { Background, CollideBoxSelected } = this.project.stageStyleManager.currentStyle;
    const textColor = colorInvert(Background);
    const focusColor = mixColors(textColor, CollideBoxSelected, 0.5).toNewAlpha(0.55);
    return {
      position: "fixed",
      resize: "none",
      boxSizing: "border-box",
      left: `${x}px`,
      top: `${y}px`,
      minWidth: `${minWidth}px`,
      maxWidth: `${Math.max(minWidth, maxWidth)}px`,
      minHeight: `${minHeight}px`,
      maxHeight: `${Math.max(minHeight, maxHeight)}px`,
      fontFamily: resolveFontFamily(),
      fontSize: `${fontSize}px`,
      lineHeight: "1.35",
      textAlign: "left",
      padding: "4px 8px",
      overflowY: "auto",
      overflowWrap: "anywhere",
      userSelect: "text",
      border: "0",
      borderRadius: "8px",
      backgroundColor: mixColors(Background, textColor, 0.04).toNewAlpha(1).toString(),
      color: textColor.toString(),
      outline: "none",
      boxShadow: `inset 0 0 0 1px ${focusColor.toString()}, 0 3px 12px rgba(0, 0, 0, 0.14)`,
    };
  }

  private getOverviewTitleEditor(section: Section, viewRect: Rectangle) {
    const center = this.project.canvas.viewToClient(viewRect.center);
    const scale = this.project.canvas.viewToClientScale();
    const canvas = this.project.canvas.element.getBoundingClientRect();
    const covered = Math.max(viewRect.width, viewRect.height) >= 20;
    const color = colorInvert(this.project.sectionRenderer.getTitleBackground(section, covered)).toString();
    const style: Partial<CSSStyleDeclaration> = {
      position: "fixed",
      boxSizing: "border-box",
      left: `${center.x}px`,
      top: `${center.y}px`,
      transform: "translate(-50%, -50%)",
      fontFamily: resolveFontFamily(),
      textAlign: "center",
      padding: "0",
      margin: "0",
      border: "0",
      outline: "none",
      resize: "none",
      backgroundColor: "transparent",
      color,
      caretColor: color,
      overflow: "hidden",
      wordBreak: "break-all",
    };
    let fontSize = Section.titleFontSize;
    const sectionTitleLayout = (element: HTMLTextAreaElement, text: string) => {
      const { textRenderer } = this.project;
      // Canvas 会省略结尾的空行，但编辑时需要给该行的光标留出位置。
      const measuredText = text.endsWith("\n") ? `${text}\u200b` : text;
      const layout =
        textRenderer.fitWrappedTextInRectangle(measuredText, viewRect, Section.titleFontSize) ??
        textRenderer.fitWrappedTextInRectangle(measuredText, viewRect);
      fontSize = layout?.fontSize ?? fontSize;
      const width = (layout?.width ?? viewRect.width * 0.9) * scale.x;
      const explicitLines = text.split("\n").length;
      const lineCount = Math.max(explicitLines, layout?.lines.length ?? 1);
      const wraps = lineCount > explicitLines;
      element.wrap = wraps ? "soft" : "off";
      element.style.whiteSpace = wraps ? "pre-wrap" : "pre";
      element.style.width = `${width}px`;
      element.style.height = "0px";

      // 系统输入控件的字宽和换行可能与 Canvas 不同，按实际尺寸防止光标把前面的文字滚出视野。
      const measure = (size: number) => {
        const lineHeight = size * (layout?.lineHeight ?? 1.15) * scale.y;
        element.style.fontSize = `${size * scale.x}px`;
        element.style.lineHeight = `${lineHeight}px`;
        const expectedHeight = Math.ceil(lineCount * lineHeight);
        const contentHeight = element.scrollHeight;
        return {
          height: Math.max(expectedHeight, contentHeight),
          fits: element.scrollWidth <= Math.ceil(width) && contentHeight <= expectedHeight + 1,
        };
      };
      let measured = measure(fontSize);
      if (!measured.fits) {
        let lower = Math.min(1, fontSize);
        let upper = fontSize;
        for (let step = 0; step < 10; step++) {
          const candidate = (lower + upper) / 2;
          if (measure(candidate).fits) lower = candidate;
          else upper = candidate;
        }
        measured = measure(lower);
      }

      const { height } = measured;
      const left = center.x - width / 2;
      const top = center.y - height / 2;
      Object.assign(element.style, {
        height: `${height}px`,
        clipPath: `inset(${Math.max(0, canvas.top - top)}px ${Math.max(0, left + width - canvas.right)}px ${Math.max(0, top + height - canvas.bottom)}px ${Math.max(0, canvas.left - left)}px)`,
      });
      element.scrollLeft = 0;
      element.scrollTop = 0;
    };
    return { style, sectionTitleLayout };
  }

  async editSectionTitle(section: Section) {
    if (section.isEditingTitle) return;
    if (this.project.sectionMethods.isObjectBeLockedBySection(section)) {
      toast.error("无法编辑已锁定的section");
      return;
    }
    const originalTitle = section.text;
    const visibleTitle = this.project.entityRenderer.getSectionTitleBounds(section);
    const sectionView = this.project.renderer.transformWorld2View(section.rectangle);
    const centered =
      Settings.sectionBitTitleRenderType === "cover" &&
      visibleTitle &&
      visibleTitle.center.distance(sectionView.center) < 0.5;
    const { style, sectionTitleLayout } = centered
      ? this.getOverviewTitleEditor(section, sectionView)
      : {
          style: this.getSectionTitleEditorStyle(
            visibleTitle ?? this.project.sectionRenderer.getCompactTitleBounds(section),
            originalTitle,
          ),
          sectionTitleLayout: undefined,
        };

    this.project.controller.isCameraLocked = true;
    this.project.camera.stopImmediately();
    section.isEditingTitle = true;
    this.project.controller.resetCountdownTimer();
    this.project.loop();
    try {
      const title = await this.project.inputElement.textarea(
        originalTitle,
        (text) => {
          if (!centered && section.text !== text) section.rename(text);
        },
        style,
        true,
        true,
        { sectionTitle: true, sectionTitleLayout },
      );
      // 输入期间保持分组边界稳定，避免标题的编辑位置随分组大小改变。
      if (centered && section.text !== title) section.rename(title);
    } finally {
      section.isEditingTitle = false;
      this.project.controller.isCameraLocked = false;
      this.project.controller.resetCountdownTimer();
      this.project.loop();
    }
    if (section.text !== originalTitle) this.project.historyManager.recordStep();
  }
}
