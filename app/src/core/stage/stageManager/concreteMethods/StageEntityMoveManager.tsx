import { Project, service } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { EntityJumpMoveEffect } from "@/core/service/feedbackService/effectEngine/concrete/EntityJumpMoveEffect";
import { RectanglePushInEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectanglePushInEffect";
import { SoundService } from "@/core/service/feedbackService/SoundService";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { Vector } from "@graphif/data-structures";
import type { Rectangle } from "@graphif/shapes";

/**
 * 管理节点的位置移动
 * 不仅仅有鼠标拖动的移动，还有对齐造成的移动
 * 还要处理节点移动后，对Section大小造成的影响
 * 以后还可能有自动布局的功能
 */
@service("entityMoveManager")
export class EntityMoveManager {
  constructor(private readonly project: Project) {}

  private readonly dragCollisions = {
    entities: new Set<Entity>(),
    sections: new Set<Section>(),
    sectionBounds: new Map<Section, Rectangle>(),
    moved: new Set<Entity>(),
  };

  private deferDragCollisions(action: () => void) {
    const previous = this.project.deferredMoveCollisions;
    this.project.deferredMoveCollisions = this.dragCollisions;
    try {
      action();
    } finally {
      this.project.deferredMoveCollisions = previous;
    }
  }

  dragSelectedEntities(delta: Vector, withChildren: boolean) {
    this.deferDragCollisions(() => {
      if (withChildren) this.moveEntitiesWithChildren(delta);
      else this.moveSelectedEntities(delta);
    });
  }

  finishDragging(snap: () => void) {
    const { moved, entities, sections, sectionBounds } = this.dragCollisions;
    try {
      const selected = this.project.stageManager.getSelectedEntities?.() ?? [];
      if (
        selected.length === 1 &&
        moved.has(selected[0]) &&
        this.project.autoLayout?.reorderFishboneOnDrop?.(selected[0])
      )
        return;
      this.deferDragCollisions(snap);
      for (const entity of moved) {
        if (entity instanceof Section) entity.children.forEach((child) => moved.add(child));
      }
      const protectedEntities = new Set(moved);
      for (const entity of protectedEntities) {
        if (entity.parentSection) protectedEntities.add(entity.parentSection);
      }
      this.deferDragCollisions(() => {
        Entity.resolveMoveCollisions(this.project, [...entities], protectedEntities);
        // 内层分组推开同级节点后，外层分组可能继续变大。
        const resizedSections = [...sectionBounds].sort(([a], [b]) => b.sectionDepth - a.sectionDepth);
        for (const [section, before] of resizedSections) {
          if (section.rectangle.isAbsoluteIn(before)) continue;
          this.project.sectionCollisionSolver.solveEntityOverlaps(section, protectedEntities);
          sections.add(section);
        }
      });
      const visited = new Set<string>();
      for (const section of sections) {
        this.project.sectionCollisionSolver.solveOverlaps(section, visited, protectedEntities);
      }
    } finally {
      moved.clear();
      entities.clear();
      sections.clear();
      sectionBounds.clear();
    }
  }

  // ─────── 持续移动物理引擎（复用 Camera 同款物理模型）───────
  /** 方向命令向量，由快捷键 press/release 写入，值域 [-1,1]×[-1,1] */
  public moveAccelerateCommander: Vector = Vector.getZero();
  /** 当前速度 */
  private moveSpeed: Vector = Vector.getZero();
  /** 速度指数摩擦力指数（与 Camera 保持一致） */
  private readonly frictionExponent = 1.5;

  /**
   * 每帧物理 tick：把速度转化为实体位移
   * 注意：移动过程中不记录历史（避免历史爆炸），松开按键速度归零后再记录一次
   */
  tick() {
    if (this.moveAccelerateCommander.isZero() && this.moveSpeed.isZero()) {
      return;
    }

    // 摩擦力（与 Camera.tick 完全相同的公式）
    let friction = Vector.getZero();
    if (!this.moveSpeed.isZero()) {
      const speedSize = this.moveSpeed.magnitude();
      friction = this.moveSpeed
        .normalize()
        .multiply(-1)
        .multiply(Settings.moveFriction * speedSize ** this.frictionExponent)
        .limitX(-300, 300)
        .limitY(-300, 300);
    }

    // 动力（与相机移动相同的缩放感知公式：视野越宏观，移动速度越快）
    const power = this.moveAccelerateCommander
      .multiply(Settings.moveAmplitude * (1 / this.project.camera.currentScale) ** 2)
      .limitX(-300, 300)
      .limitY(-300, 300);

    this.moveSpeed = this.moveSpeed.add(power).add(friction);

    // 速度足够小时归零，防止无限微小漂移
    if (this.moveSpeed.magnitude() < 0.01) {
      this.moveSpeed = Vector.getZero();
      // 速度真正停止时记录一次历史
      if (this.moveAccelerateCommander.isZero()) {
        this.project.historyManager.recordStep();
      }
      return;
    }

    // 用整帧位移驱动实体（不触发历史记录）
    this.moveEntitiesWithChildren(this.moveSpeed, true);
  }

  /**
   * 持续移动：某方向键按下
   */
  public continuousMoveKeyPress(direction: Vector) {
    this.moveAccelerateCommander = this.moveAccelerateCommander.add(direction).limitX(-1, 1).limitY(-1, 1);
  }

  /**
   * 持续移动：某方向键松开（速度会自然衰减至停止后记录历史）
   */
  public continuousMoveKeyRelease(direction: Vector) {
    this.moveAccelerateCommander = this.moveAccelerateCommander.subtract(direction).limitX(-1, 1).limitY(-1, 1);
  }

  /**
   * 立刻刹车：清除命令向量和速度（进入编辑模式等场景使用）
   */
  public stopImmediately() {
    this.moveAccelerateCommander = Vector.getZero();
    this.moveSpeed = Vector.getZero();
  }
  // ─────────────────────────────────────────────────────────────

  /**
   * 检查实体是否可以移动（考虑锁定状态）
   * @param entity 要检查的实体
   * @returns 如果实体可以移动返回 true，否则返回 false
   */
  private canMoveEntity(entity: Entity): boolean {
    return entity.nearestLockedAncestorSection === null;
  }

  /**
   * 让某一个实体移动一小段距离
   * @param entity
   * @param delta
   * @param isAutoAdjustSection 移动的时候是否触发分组框的弹性调整
   */
  moveEntityUtils(entity: Entity, delta: Vector, isAutoAdjustSection: boolean = true) {
    // 检查实体是否可以被移动（锁定状态检查）
    if (!this.canMoveEntity(entity)) {
      return;
    }
    const deferred = this.project.deferredMoveCollisions;
    if (deferred) {
      deferred.moved.add(entity);
      if (entity instanceof Section) deferred.sections.add(entity);
    }
    // 让自己移动
    entity.move(delta);

    if (isAutoAdjustSection) {
      let current = entity.parentSection;
      while (current) {
        current.adjustLocationAndSize();
        current = current.parentSection;
      }
    }
  }

  /**
   * 跳跃式移动传入的实体
   * 会破坏嵌套关系
   * @param entity
   * @param delta
   */
  jumpMoveEntityUtils(entity: Entity, delta: Vector) {
    // 检查实体是否可以被移动（锁定状态检查）
    if (!this.canMoveEntity(entity)) {
      return;
    }

    const beforeMoveRect = entity.collisionBox.getRectangle().clone();
    console.log("JUMP MOVE");
    // 将自己移动前加特效
    this.project.effects.addEffect(new EntityJumpMoveEffect(15, beforeMoveRect, delta));

    // 即将跳入的sections区域
    const targetSection = this.project.sectionMethods.getInnermostSectionByLocation(beforeMoveRect.center.add(delta));

    // 检查目标位置是否在锁定的 section 内（包括祖先section的锁定状态）
    if (
      targetSection &&
      (targetSection.locked || this.project.sectionMethods.isObjectBeLockedBySection(targetSection))
    ) {
      return;
    }
    // 改变层级
    if (targetSection === null) {
      // 代表想要走出当前section
      if (entity.parentSection) {
        this.project.sectionInOutManager.goOutSection([entity], entity.parentSection);
      }
      this.moveEntityUtils(entity, delta, false);
    } else {
      this.project.sectionInOutManager.goInSection([entity], targetSection, () => {
        this.moveEntityUtils(entity, delta, false);
      });
      this.project.effects.addEffect(
        new RectanglePushInEffect(beforeMoveRect, targetSection.collisionBox.getRectangle()),
      );
      SoundService.play.entityJumpSoundFile();
    }
  }

  /**
   * 将某个实体移动到目标位置
   * @param entity
   * @param location
   */
  moveEntityToUtils(entity: Entity, location: Vector) {
    // 检查实体是否可以被移动（锁定状态检查）
    if (!this.canMoveEntity(entity)) {
      return;
    }
    entity.moveTo(location);
    let current = entity.parentSection;
    while (current) {
      current.adjustLocationAndSize();
      current = current.parentSection;
    }
  }

  /**
   * 移动所有选中的实体一小段距离
   * @param delta
   * @param isAutoAdjustSection
   */
  moveSelectedEntities(delta: Vector, isAutoAdjustSection: boolean = true) {
    for (const node of this.project.stageManager.getEntities()) {
      if (node.isSelected) {
        this.moveEntityUtils(node, delta, isAutoAdjustSection);
      }
    }
  }

  /**
   * 跳跃式移动所有选中的可连接实体
   * 会破坏框的嵌套关系
   * @param delta
   */
  jumpMoveSelectedConnectableEntities(delta: Vector) {
    for (const node of this.project.stageManager.getConnectableEntity()) {
      if (node.isSelected) {
        this.jumpMoveEntityUtils(node, delta);
      }
    }
    this.project.historyManager.recordStep();
  }

  /**
   * 树型移动 所有选中的实体
   * @param delta
   * @param skipDashed 是否跳过虚线边（树形格式化时传 true，避免带动虚线连接的节点）
   */
  moveEntitiesWithChildren(delta: Vector, skipDashed = true) {
    const nodesToMove = new Set<Entity>();
    for (const node of this.project.stageManager.getEntities()) {
      if (!node.isSelected || nodesToMove.has(node)) continue;
      if (node instanceof ConnectableEntity) {
        for (const successor of this.project.graphMethods.getSuccessorSet(node, true, skipDashed)) {
          nodesToMove.add(successor);
        }
      } else {
        nodesToMove.add(node);
      }
    }
    for (const node of nodesToMove) this.moveEntityUtils(node, delta);
  }
  /**
   * 树形移动传入的可连接实体
   * @param node
   * @param delta
   * @param skipDashed 是否跳过虚线边（树形格式化时传 true，避免带动虚线连接的节点）
   */
  moveWithChildren(node: ConnectableEntity, delta: Vector, skipDashed = false) {
    const successorSet = this.project.graphMethods.getSuccessorSet(node, true, skipDashed);
    for (const successor of successorSet) {
      this.moveEntityUtils(successor, delta);
    }
  }

  // 按住shift键移动
}
