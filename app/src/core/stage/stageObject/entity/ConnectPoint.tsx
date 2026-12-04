import { Project } from "@/core/Project";
// import { CircleChangeRadiusEffect } from "@/core/service/feedbackService/effectEngine/concrete/CircleChangeRadiusEffect";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";

/**
 * 质点不再区分膨胀状态和收缩状态
 */
@passExtraAtArg1
@passObject
export class ConnectPoint extends ConnectableEntity {
  // 坍缩状态半径
  static CONNECT_POINT_SHRINK_RADIUS = 15;

  get geometryCenter(): Vector {
    return this.collisionBox.getRectangle().center;
  }

  isHiddenBySectionCollapse: boolean = false;

  @serializable
  collisionBox: CollisionBox;
  @id
  @serializable
  uuid: string;

  get radius(): number {
    return this.collisionBox.getRectangle().width / 2;
  }

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      collisionBox = new CollisionBox([
        new Rectangle(Vector.getZero(), Vector.same(ConnectPoint.CONNECT_POINT_SHRINK_RADIUS * 2)),
      ]),
      details = [],
      diagramLayout = undefined as ConnectableEntity["diagramLayout"],
    },
    public unknown = false,
  ) {
    super(diagramLayout);
    this.uuid = uuid;
    this.collisionBox = collisionBox;
    this.details = details;
  }

  move(delta: Vector): void {
    const newRectangle = this.collisionBox.getRectangle();
    newRectangle.location = newRectangle.location.add(delta);
    this.collisionBox.shapes[0] = newRectangle;
    this.updateFatherSectionByMove();
  }

  moveTo(location: Vector): void {
    const newRectangle = this.collisionBox.getRectangle();
    newRectangle.location = location;
    this.collisionBox.shapes[0] = newRectangle;
    this.updateFatherSectionByMove();
  }

  public override resizeByStep(step: 1 | -1, anchorRate = Vector.same(0.5)): void {
    const before = this.collisionBox.getRectangle();
    if (before.width <= 0) return;
    const size = before.size.multiply(Math.SQRT2 ** step);
    this.collisionBox.shapes[0] = new Rectangle(this.getResizeLocation(before, size, anchorRate), size);
    this.updateFatherSectionByMove();
  }
}
