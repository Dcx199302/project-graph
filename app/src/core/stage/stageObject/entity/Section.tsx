import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { getMultiLineTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Line, Rectangle, Shape } from "@graphif/shapes";
import { Value } from "platejs";

@passExtraAtArg1
@passObject
export class Section extends ConnectableEntity {
  @id
  @serializable
  public uuid: string;
  _isEditingTitle: boolean = false;
  private _collisionBoxWhenCollapsed: CollisionBox;
  private titleTopClearance = 0;
  @serializable
  private _collisionBoxNormal: CollisionBox;

  public get isEditingTitle() {
    return this._isEditingTitle;
  }
  public set isEditingTitle(value: boolean) {
    this._isEditingTitle = value;
    this.project.sectionRenderer.render(this);
  }

  /**
   * 小于多少的情况下，开始渲染大标题
   */
  static bigTitleCameraScale = 0.2;
  static readonly contentPadding = 36;
  private static readonly nestedMindMapPadding = [Section.contentPadding, 26, 18];
  static readonly outerMargin = 12;
  static readonly titleFontSize = 16;
  static readonly titlePadding = new Vector(8, 4);
  static readonly titleInset = 4;
  private static readonly minTitleWidth = 88;

  static getTitleSize(textSize: Vector): Vector {
    const size = textSize.add(Section.titlePadding.multiply(2));
    return new Vector(Math.max(size.x, Section.minTitleWidth), size.y);
  }

  get contentPadding(): number {
    return this.mindMapBranch
      ? Section.nestedMindMapPadding[Math.min(this.sectionDepth, Section.nestedMindMapPadding.length - 1)]
      : Section.contentPadding;
  }

  get contentTopPadding(): number {
    return this.contentPadding + this.titleTopClearance;
  }

  protected override get collisionMargin() {
    return Section.outerMargin;
  }

  distanceToBorder(location: Vector): number {
    const { left, right, top, bottom } = this.rectangle;
    const x = Math.max(left - location.x, location.x - right);
    const y = Math.max(top - location.y, location.y - bottom);
    if (x <= 0 && y <= 0) return -Math.max(x, y);
    return Math.hypot(Math.max(0, x), Math.max(0, y));
  }

  public get collisionBox(): CollisionBox {
    if (this.isCollapsed) {
      return this._collisionBoxWhenCollapsed;
    } else if (this.locked) {
      // 锁定状态下使用整个矩形作为碰撞箱
      return new CollisionBox([this.rectangle]);
    } else {
      return this._collisionBoxNormal;
    }
  }

  /** 获取折叠状态下的碰撞箱 */
  private collapsedCollisionBox(titleSize: Vector): CollisionBox {
    const centerLocation = this._collisionBoxNormal.getRectangle().center;
    const collapsedRectangleSize = titleSize.add(Vector.same(Renderer.NODE_PADDING * 2));
    const collapsedRectangle = new Rectangle(
      centerLocation.clone().subtract(collapsedRectangleSize.multiply(0.5)),
      collapsedRectangleSize,
    );
    return new CollisionBox([collapsedRectangle]);
  }

  @serializable
  color: Color = Color.Transparent;
  @serializable
  text: string;
  @serializable
  children: Entity[];
  @serializable
  mindMapBranch?: true;

  /** 是否是折叠状态 */
  @serializable
  isCollapsed: boolean;
  /**
   * 是否锁定 Section 内部物体
   * 当 locked 为 true 时，Section 内部的所有物体都不能移动或删除
   */
  @serializable
  locked: boolean = false;
  /**
   * 边框样式：实线、虚线、无边框
   */
  @serializable
  borderStyle: "solid" | "dashed" | "none" = "solid";
  isHiddenBySectionCollapse = false;

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      text = "",
      collisionBox = new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(0, 0))]),
      _collisionBoxNormal: collisionBoxNormal = undefined as CollisionBox | undefined,
      color = Color.Transparent,
      locked = false,
      isCollapsed = false,
      children = [] as Entity[],
      mindMapBranch = undefined as true | undefined,
      diagramLayout = undefined as ConnectableEntity["diagramLayout"],
      details = [] as Value,
      borderStyle = "solid" as "solid" | "dashed" | "none",
    } = {},
    public unknown = false,
  ) {
    super(diagramLayout);
    this.uuid = uuid;

    if (collisionBoxNormal) {
      // 从序列化数据恢复：直接使用保存的 _collisionBoxNormal（含正确位置）
      this._collisionBoxNormal = collisionBoxNormal;
    } else {
      // 新建：从 collisionBox 参数构建 _collisionBoxNormal
      const rect = collisionBox.getRectangle();
      const shapes: Shape[] = rect.getBoundingLines();
      this._collisionBoxNormal = new CollisionBox(shapes);
    }
    this._collisionBoxWhenCollapsed = collisionBox;

    this.color = color;
    this.text = text;
    this.locked = locked;
    this.isCollapsed = isCollapsed;
    this.details = details;
    this.children = children;
    this.mindMapBranch = mindMapBranch;
    this.borderStyle = borderStyle;
    // 一定要放在最后
    this.adjustLocationAndSize();
  }

  /**
   * 根据多个实体创建Section
   * @param entities
   */
  static fromEntities(project: Project, entities: Entity[]): Section {
    const section = new Section(project, {
      text: "section",
      children: entities,
      borderStyle: Settings.sectionInitBorderStyle,
    });

    return section;
  }

  rename(newName: string) {
    this.text = newName;
    this.adjustLocationAndSize();
    for (let parent = this.parentSection; parent; parent = parent.parentSection) {
      parent.adjustLocationAndSize();
    }
  }

  /**
   * 根据子内容 自动调整分组框的位置和大小
   * 如果没有子内容，则
   *   自动调整大小为 标题+padding，位置为 当前碰撞箱外接矩形的左上角
   */
  adjustLocationAndSize() {
    const deferredBounds = this.project.deferredMoveCollisions?.sectionBounds;
    if (deferredBounds && !deferredBounds.has(this)) deferredBounds.set(this, this.rectangle);

    let rectangle: Rectangle;
    const foldedTextSize = getMultiLineTextSize(this.text, Renderer.FONT_SIZE, 1);
    const titleSize = Section.getTitleSize(
      getMultiLineTextSize(this.text.trim() ? this.text : "", Section.titleFontSize, 1),
    );
    const titleInset = Vector.same(Section.titleInset);
    const titleOuterSize = titleSize.add(titleInset.multiply(2));
    this.titleTopClearance = 0;

    if (this.children.length === 0) {
      rectangle = new Rectangle(
        this.collisionBox.getRectangle().location,
        new Vector(
          Math.max(foldedTextSize.x + Renderer.NODE_PADDING * 2, titleOuterSize.x, 100),
          Math.max(foldedTextSize.y + Renderer.NODE_PADDING * 2, titleOuterSize.y, 100),
        ),
      );
    } else {
      const bounds = this.children.map((child) => child.collisionBox.getRectangle());
      const descendants = new Set<Entity>();
      const collect = (entity: Entity) => {
        if (descendants.has(entity)) return;
        descendants.add(entity);
        if (entity instanceof Section && !entity.isCollapsed) entity.children.forEach(collect);
      };
      this.children.forEach(collect);
      // 只包含端点全部在框内的包围线；跨分组连线不能反过来撑大两边的框。
      for (const edge of this.project.stageManager.getAssociations()) {
        if (
          edge instanceof MultiTargetUndirectedEdge &&
          edge.renderType !== "line" &&
          edge.associationList.length >= 2 &&
          edge.associationList.every((node) => descendants.has(node))
        ) {
          bounds.push(edge.collisionBox.getRectangle());
        }
      }
      const content = Rectangle.getBoundingRectangle(bounds, this.contentPadding);
      const titleLeft = content.left + titleInset.x;
      const titleRight = titleLeft + titleSize.x;
      let top = content.top;
      for (const bound of bounds) {
        if (bound.left < titleRight && bound.right > titleLeft) {
          top = Math.min(top, bound.top - titleOuterSize.y);
        }
      }
      this.titleTopClearance = content.top - top;
      rectangle = Rectangle.fromEdges(
        content.left,
        top,
        Math.max(content.right, content.left + titleOuterSize.x),
        content.bottom,
      );
    }

    const titleRectangle = new Rectangle(rectangle.location.add(titleInset), titleSize);
    this._collisionBoxNormal.shapes = [...rectangle.getBoundingLines(), titleRectangle];
    // 调整折叠状态
    this._collisionBoxWhenCollapsed = this.collapsedCollisionBox(foldedTextSize);
  }
  /**
   * 根据自身的折叠状态调整子节点的状态
   * 以屏蔽触碰和显示
   */
  adjustChildrenStateByCollapse(parentCollapsed = false) {
    const shouldHide = parentCollapsed || this.isCollapsed;
    if (shouldHide) {
      this.children.forEach((child) => {
        child.isHiddenBySectionCollapse = true;
        if (child instanceof Section) {
          child.adjustChildrenStateByCollapse(true);
        }
      });
    } else {
      this.children.forEach((child) => {
        if (child instanceof Section) {
          child.adjustChildrenStateByCollapse(false);
        }
      });
    }
  }

  /**
   * 只读，获取节点的矩形
   * 若要修改节点的矩形，请使用 moveTo等 方法
   */
  public get rectangle(): Rectangle {
    if (this.isCollapsed) {
      return this._collisionBoxWhenCollapsed.getRectangle();
    } else {
      const topLine: Line = this._collisionBoxNormal.shapes[0] as Line;
      const rightLine: Line = this._collisionBoxNormal.shapes[1] as Line;
      const bottomLine: Line = this._collisionBoxNormal.shapes[2] as Line;
      const leftLine: Line = this._collisionBoxNormal.shapes[3] as Line;
      return new Rectangle(
        new Vector(leftLine.start.x, topLine.start.y),
        new Vector(rightLine.end.x - leftLine.start.x, bottomLine.end.y - topLine.start.y),
      );
    }
  }

  public get geometryCenter() {
    return this.rectangle.location.clone().add(this.rectangle.size.clone().multiply(0.5));
  }

  move(delta: Vector, movingSeparately?: ReadonlySet<Entity>): void {
    const outermostMove = this.project.sectionMoveDepth === 0;
    this.project.sectionMoveDepth++;
    try {
      // 让自己移动
      for (const shape of this.collisionBox.shapes) {
        if (shape instanceof Line) {
          shape.start = shape.start.add(delta);
          shape.end = shape.end.add(delta);
        } else if (shape instanceof Rectangle) {
          shape.location = shape.location.add(delta);
        }
      }
      // 让内部元素也移动
      for (const child of this.children) {
        // 批量布局按目标节点跳过，拖拽时按选区跳过，避免连带移动两次。
        if (movingSeparately ? movingSeparately.has(child) : child.isSelected) {
          continue;
        }
        if (child instanceof Section) child.move(delta, movingSeparately);
        else child.move(delta);
      }
    } finally {
      this.project.sectionMoveDepth--;
    }

    // 移动雪花特效
    if (!this.isHiddenBySectionCollapse) {
      this.project.effects.addMoveShadow(this.rectangle, delta);
    }
    if (outermostMove) {
      this.updateFatherSectionByMove();
      // 移动其他实体，递归碰撞
      this.updateOtherEntityLocationByMove();
    }
  }
  protected override collideWithOtherEntity(other: Entity): void {
    if (!Settings.isEnableEntityCollision) {
      return;
    }
    if (other instanceof Section) {
      if (this.project.sectionMethods.isEntityInSection(this, other)) {
        return;
      }
    }
    if (this.project.sectionMethods.isEntityInSection(other, this)) {
      return;
    }
    super.collideWithOtherEntity(other);
  }

  /**
   * 将某个物体 的最小外接矩形的左上角位置 移动到某个位置
   * @param location
   */
  moveTo(location: Vector, movingSeparately?: ReadonlySet<Entity>): void {
    const currentLeftTop = this.rectangle.location;
    const delta = location.clone().subtract(currentLeftTop);
    this.move(delta, movingSeparately);
    this.updateFatherSectionByMove();
  }
}
