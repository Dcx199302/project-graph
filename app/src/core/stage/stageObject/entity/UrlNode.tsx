import { Project } from "@/core/Project";
import { parseLink } from "@/core/service/dataManageService/copyEngine/stringValidTools";
import { defaultLinkTitle } from "@/utils/linkTitle";
import { NodeMoveShadowEffect } from "@/core/service/feedbackService/effectEngine/concrete/NodeMoveShadowEffect";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { getTextSize } from "@/utils/font";
import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";

/**
 * 网页链接节点
 */
@passExtraAtArg1
@passObject
export class UrlNode extends ConnectableEntity {
  @id
  @serializable
  uuid: string;
  @serializable
  title: string;
  @serializable
  customTitle?: boolean;
  @serializable
  fontScaleLevel: number;
  // 网页链接
  @serializable
  url: string;
  @serializable
  color: Color;
  @serializable
  public collisionBox: CollisionBox;

  static readonly minWidth = 108;
  static readonly height = 72;
  static readonly padding = 16;
  static readonly titleSize = 24;
  static readonly titleWeight = "600";
  static readonly iconSize = 36;
  static readonly arrowPaths = [
    [
      [12, 24],
      [24, 12],
    ],
    [
      [15, 12],
      [24, 12],
      [24, 21],
    ],
  ];
  isEditingTitle = false;

  get geometryCenter(): Vector {
    return this.collisionBox.getRectangle().center;
  }

  get displayTitle(): string {
    const title = this.title.trim();
    if (title && title !== this.url) return title;
    const link = parseLink(this.url, true);
    return link ? defaultLinkTitle(link) : i18next.t("clipboard:openLink");
  }

  get cardTitle(): string {
    return this.displayTitle.replace(/\s+/g, " ");
  }

  get cardScale(): number {
    return 2 ** (this.fontScaleLevel / 2);
  }

  get padding(): number {
    return UrlNode.padding * this.cardScale;
  }

  get titleSize(): number {
    return UrlNode.titleSize * this.cardScale;
  }

  private fitCardToTitle(anchorRate = Vector.getZero()): boolean {
    const textWidth = getTextSize(this.cardTitle, this.titleSize, undefined, UrlNode.titleWeight).x;
    const width = Math.max(
      UrlNode.minWidth * this.cardScale,
      textWidth + this.padding * 3 + UrlNode.iconSize * this.cardScale,
    );
    const height = UrlNode.height * this.cardScale;
    const before = this.rectangle;
    if (before.width === width && before.height === height) return false;
    const size = new Vector(width, height);
    this.collisionBox.shapes[0] = new Rectangle(this.getResizeLocation(before, size, anchorRate), size);
    return true;
  }

  get iconRectangle(): Rectangle {
    const size = UrlNode.iconSize * this.cardScale;
    return new Rectangle(
      new Vector(this.rectangle.right - this.padding - size, this.rectangle.center.y - size / 2),
      Vector.same(size),
    );
  }
  /**
   * 只读，获取节点的矩形
   * 若要修改节点的矩形，请使用 moveTo等 方法
   */
  public get rectangle(): Rectangle {
    return this.collisionBox.shapes[0] as Rectangle;
  }
  move(delta: Vector): void {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = newRectangle.location.add(delta);
    this.collisionBox.shapes[0] = newRectangle;

    // 移动雪花特效
    if (!this.isHiddenBySectionCollapse) {
      this.project.effects.addEffect(new NodeMoveShadowEffect(new ProgressNumber(0, 30), this.rectangle, delta));
    }
    this.updateFatherSectionByMove();
    // 移动其他实体，递归碰撞
    this.updateOtherEntityLocationByMove();
  }
  /**
   * 将某个物体 的最小外接矩形的左上角位置 移动到某个位置
   * @param location
   */
  moveTo(location: Vector): void {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = location.clone();
    this.collisionBox.shapes[0] = newRectangle;
    this.updateFatherSectionByMove();
  }
  isHiddenBySectionCollapse: boolean = false;

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      title = "",
      customTitle = undefined as boolean | undefined,
      fontScaleLevel = 0,
      details = [],
      url = "",
      collisionBox = new CollisionBox([new Rectangle(Vector.getZero(), Vector.getZero())]),
      color = Color.Transparent,
      diagramLayout = undefined as ConnectableEntity["diagramLayout"],
    },
  ) {
    super(diagramLayout);
    this.uuid = uuid;
    this.details = details;
    this.title = title;
    this.customTitle = customTitle;
    this.fontScaleLevel = fontScaleLevel;
    this.url = url;
    this.color = color;
    this.collisionBox = collisionBox;
    this.fitCardToTitle();
  }

  rename(title: string): void {
    this.title = title;
    if (this.fitCardToTitle()) this.updateFatherSectionByMove();
  }

  public override resizeByStep(step: 1 | -1, anchorRate?: Vector): void {
    this.fontScaleLevel += step;
    if (this.fitCardToTitle(anchorRate)) this.updateFatherSectionByMove();
  }
}
