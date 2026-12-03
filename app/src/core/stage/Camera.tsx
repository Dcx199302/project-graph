import { Project, service } from "@/core/Project";
import { easeOutExpo } from "@/core/service/feedbackService/effectEngine/mathTools/easings";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SoundService } from "../service/feedbackService/SoundService";
import { Direction } from "@/types/directions";
import { Queue, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { toast } from "sonner";

type CameraView = { location: Vector; scale: number };
const wheelZoomDurationMs = 72;

/**
 * 摄像机
 *
 * 该摄像机可以看成是悬浮在空中的，能上下左右四个方向喷气的小型飞机。
 * 喷气的含义是：按下WASD键可以控制四个喷气孔喷气，产生动力，松开立刻失去动力。
 * 同时空气有空气阻力，会对速度的反方向产生阻力。
 * 但滚轮会控制摄像机的缩放镜头。同时缩放大小也会影响喷气动力的大小，越是观看细节，喷的动力越小，移动越慢。
 */
@service("camera")
export class Camera {
  // 坐标转换需要除以缩放倍率，因此下限必须大于 0。
  static readonly MIN_ZOOM = 0.01;

  static validScale(value: number, fallback: number): number {
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }

  static limitZoom(value: number, fallback: number): number {
    return Math.max(Camera.MIN_ZOOM, Number.isFinite(value) ? value : fallback);
  }
  /**
   * 空气摩擦力速度指数
   * 指数=2，表示 f = -k * v^2
   * 指数=1，表示 f = -k * v
   * 指数越大，速度衰减越快
   */
  readonly frictionExponent = 1.5;

  /**
   * 摄像机的位置（世界坐标）
   * 实际上代表的是 currentLocation
   */
  location: Vector = Vector.getZero();
  /**
   * 上次鼠标缩放滚轮交互位置
   * 世界坐标
   */

  targetLocationByScale: Vector = Vector.getZero();

  /** 当前的 画布/摄像机移动的速度矢量 */
  speed: Vector = Vector.getZero();

  /**
   * 可以看成一个九宫格，主要用于处理 w s a d 按键移动，
   * 当同时按下w和s，这个值会是(-1,-1)，表示朝着左上移动
   */

  accelerateCommander: Vector = Vector.getZero();

  /**
   * 当前镜头缩放比例 >1放大 <1缩小
   * 会逐渐趋近于目标缩放比例
   */
  currentScale: number = 1;
  /** 目标镜头缩放比例 */
  targetScale: number = 1;
  private wheelZoom?: { targetScale: number; endTime: number; lastFrameTime: number };

  /**
   * 震动特效导致的位置偏移
   * 也就是当有震动特效的时候，不是舞台在震动，而是摄像机在震动
   */
  readonly shakeLocation: Vector = Vector.getZero();

  private fitViewState: {
    previous: CameraView;
    fitted: CameraView;
    selection: ReadonlyMap<string, number>;
    overview?: CameraView;
  } | null = null;

  // pageup / pagedown 爆炸式移动

  private readonly shockMoveDiffLocationsQueue = new Queue<Vector>();
  /**
   * 触发一次翻页式移动
   *
   * 触发一次后，接下来的60帧里，摄像机都会移动一小段距离，朝向目的位置移动
   */
  pageMove(direction: Direction) {
    // 计算爆炸式移动的目标位置
    const targetLocation = this.location.clone();
    const rect = this.project.renderer.getCoverWorldRectangle();
    if (direction === Direction.Up) {
      targetLocation.y -= rect.height * 0.5;
    } else if (direction === Direction.Down) {
      targetLocation.y += rect.height * 0.5;
    } else if (direction === Direction.Left) {
      targetLocation.x -= rect.width * 0.5;
    } else if (direction === Direction.Right) {
      targetLocation.x += rect.width * 0.5;
    }
    // 生成接下来一些帧里的移动轨迹位置点。
    this.bombMove(targetLocation);
  }
  /**
   * 爆炸式移动
   * @param targetLocation 摄像机即将要移动到的世界坐标
   */
  bombMove(targetLocation: Vector, frameCount = 40) {
    // 先清空之前的队列
    this.shockMoveDiffLocationsQueue.clear();
    // 生成接下来一些帧里的移动轨迹位置点。
    const movePoints = [];
    for (let i = 0; i < frameCount; i++) {
      // 进度：0~1
      const rate = easeOutExpo(i / frameCount);
      const newPoint = this.location.add(targetLocation.subtract(this.location).multiply(rate));
      movePoints.push(newPoint);
    }
    // 根据位置轨迹点生成距离变化小向量段
    const diffLocations = [];
    for (let i = 1; i < movePoints.length; i++) {
      const diff = movePoints[i].subtract(movePoints[i - 1]);
      diffLocations.push(diff);
      // 将距离变化加入队列
      this.shockMoveDiffLocationsQueue.enqueue(diff);
    }
  }

  private tickIndex = -1;
  private hasResetOnOpen = false;

  tick() {
    // --- 初次打开文件的时候，重制视野
    this.tickIndex++; // 从0开始
    if (this.tickIndex >= 3 && !this.hasResetOnOpen) {
      this.reset(); // 刚打开文件的时候，重制视野。如果画布还没挂载（w=0或h=0），会在后续tick中重试
    }

    // 计算摩擦力 与速度方向相反,固定值,但速度为0摩擦力就不存在
    // 获得速度的大小和方向

    if (Number.isNaN(this.location.x) || Number.isNaN(this.location.y)) {
      // 实测只有把摩擦力和动力都拉满时才会瞬间触发NaN，当玩家正常数据状态下有意识地向远处飞时反而不会触发
      // 因此这个彩蛋可能是个bug。先暂时改成正常的提示语
      // this.project.effects.addEffect(new TextRiseEffect("派蒙：前面的区域以后再来探索吧？"));
      toast.error("数值溢出了，已自动重置视野" + `${this.location.x}, ${this.location.y}`);
      this.speed = Vector.getZero();
      this.reset();
      return;
    }

    this.currentScale = Camera.validScale(this.currentScale, 1);
    this.targetScale = Camera.validScale(this.targetScale, this.currentScale);
    // 冲击式移动
    if (!this.shockMoveDiffLocationsQueue.isEmpty()) {
      const diffLocation = this.shockMoveDiffLocationsQueue.dequeue();
      if (diffLocation !== undefined) {
        this.location = this.location.add(diffLocation);
      }
    }

    // 计算摩擦力
    let friction = Vector.getZero();

    if (!this.speed.isZero()) {
      const speedSize = this.speed.magnitude();

      friction = this.speed
        .normalize()
        .multiply(-1)
        .multiply(Settings.moveFriction * speedSize ** this.frictionExponent)
        .limitX(-300, 300)
        .limitY(-300, 300);
    }

    // 计算动力
    /** 摄像机 >1放大 <1缩小，为了让放大的时候移动速度慢，所以取倒数 */
    // 为了加强宏观快速移动，微观慢速移动的特性，动力计算公式再取了一个平方
    let power = this.accelerateCommander.multiply(Settings.moveAmplitude * (1 / this.currentScale) ** 2);
    power = power.limitX(-300, 300).limitY(-300, 300);

    // 速度 = 速度 + 加速度（动力+摩擦力）
    this.speed = this.speed.add(power).add(friction);
    this.location = this.location.add(this.speed);

    this.advanceZoom();
    if (this.isStartZoomIn) {
      this.targetScale = Camera.limitZoom(this.targetScale * 1.05, this.currentScale);
    }
    if (this.isStartZoomOut) {
      this.targetScale = Camera.limitZoom(this.targetScale * 0.95, this.currentScale);
    }
    this.tickNumber++;
  }
  /**
   * 当前的帧编号
   */
  private tickNumber = 0;
  /**
   * 多少帧以后，才能继续跟随鼠标缩放
   */
  private allowScaleFollowMouseLocationTicks = 0;
  setAllowScaleFollowMouseLocationTicks(ticks: number) {
    this.allowScaleFollowMouseLocationTicks = ticks;
  }

  zoomInByKeyboardPress() {
    this.targetScale = Camera.limitZoom(this.targetScale * (1 + Settings.cameraKeyboardScaleRate), this.currentScale);
    this.addScaleFollowMouseLocationTime(5);
  }

  zoomOutByKeyboardPress() {
    this.targetScale = Camera.limitZoom(this.targetScale * (1 - Settings.cameraKeyboardScaleRate), this.currentScale);
    this.addScaleFollowMouseLocationTime(5);
  }

  public addScaleFollowMouseLocationTime(sec: number) {
    this.allowScaleFollowMouseLocationTicks = this.tickNumber + sec * 60;
  }

  public isStartZoomIn: boolean = false;
  public isStartZoomOut: boolean = false;

  /**
   * 强制清除移动动力命令
   * 防止无限滚屏
   */
  clearMoveCommander() {
    this.accelerateCommander = Vector.getZero();
  }

  /**
   * 突然停止摄像机所有运动
   * 清除移动动力、速度、缩放操作
   */
  stopImmediately() {
    this.wheelZoom = undefined;
    this.targetScale = this.currentScale;
    this.accelerateCommander = Vector.getZero();
    this.speed = Vector.getZero();
    this.isStartZoomIn = false;
    this.isStartZoomOut = false;
    this.shockMoveDiffLocationsQueue.clear();
  }

  applyGesture(previous: Vector, current: Vector, scaleFactor: number) {
    if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) return;
    const anchor = this.project.renderer.transformView2World(previous);
    this.stopImmediately();
    this.currentScale = this.targetScale = Camera.limitZoom(this.currentScale * scaleFactor, this.currentScale);
    const center = new Vector(this.project.renderer.w / 2, this.project.renderer.h / 2);
    this.location = anchor.subtract(current.subtract(center).subtract(this.shakeLocation).divide(this.currentScale));
    this.targetLocationByScale = anchor;
  }

  smoothWheelZoom(scale: number, point: Vector) {
    const now = performance.now();
    const previous = this.wheelZoom;
    this.wheelZoom = {
      targetScale: scale,
      endTime: now + wheelZoomDurationMs,
      lastFrameTime:
        previous?.targetScale === this.targetScale && now < previous.endTime ? previous.lastFrameTime : now,
    };
    this.targetLocationByScale = this.project.renderer.transformView2World(point);
    this.targetScale = scale;
  }

  panByViewDelta(delta: Vector) {
    this.stopImmediately();
    this.location = this.location.add(delta.divide(this.currentScale));
  }

  private advanceZoom() {
    const delta = this.targetScale - this.currentScale;
    const distance = Math.abs(delta);
    let speed = Settings.scaleExponent;
    if (delta === 0 || speed === 0) {
      this.wheelZoom = undefined;
      return;
    }

    const wheelZoom = this.wheelZoom?.targetScale === this.targetScale ? this.wheelZoom : undefined;
    this.wheelZoom = wheelZoom;
    if (wheelZoom) {
      const now = performance.now();
      const remaining = Math.max(0, wheelZoom.endTime - now);
      // 延续上一帧的进度，连续滚动时也能推进缓动，最后一个有效增量后按时收尾。
      const previousRemaining = wheelZoom.endTime - wheelZoom.lastFrameTime;
      speed = Math.max(speed, 1 - (remaining / previousRemaining) ** 3);
      wheelZoom.lastFrameTime = now;
    }

    const renderer = this.project.renderer;
    const anchor =
      Settings.scaleCameraByMouseLocation && (wheelZoom || this.tickNumber > this.allowScaleFollowMouseLocationTicks)
        ? renderer.transformWorld2View(this.targetLocationByScale)
        : undefined;
    const x = anchor?.x ?? renderer.w / 2;
    const y = anchor?.y ?? renderer.h / 2;
    const farthestEdge = Math.max(1, x, renderer.w - x, y, renderer.h - y);
    const onePixel = this.currentScale / farthestEdge;
    // 短缓动在剩余位移不到半个像素时直接收尾，其余缩放保留原有的最小步长。
    const step = wheelZoom ? distance * speed : Math.max(distance * speed, onePixel);
    if (distance <= step || (wheelZoom && distance <= onePixel / 2)) {
      this.currentScale = this.targetScale;
      this.wheelZoom = undefined;
    } else {
      this.currentScale += Math.sign(delta) * step;
    }
    if (anchor) {
      this.location = this.location.add(this.targetLocationByScale.subtract(renderer.transformView2World(anchor)));
    }
  }

  // 确保这个函数在软件打开的那一次调用
  constructor(private readonly project: Project) {}

  /**
   * 重置摄像机的缩放，让其画面刚好能容下舞台上所有内容的外接矩形
   * 还是不要有动画过度了，因为过度效果会带来一点卡顿（2024年10月25日）
   */
  reset() {
    // --防止初次打开文件就重制视野，导致NaN--
    if (this.project.renderer.w === 0 || this.project.renderer.h === 0) {
      return;
    }
    this.hasResetOnOpen = true;
    this.setView(this.getFullView());
    this.stopImmediately();
    SoundService.play.viewAdjustSoundFile();
  }

  resetBySelected() {
    const bounds = this.getSelectedBounds();
    if (!bounds) {
      this.reset();
      return;
    }
    this.resetByRectangle(bounds);
    SoundService.play.viewAdjustSoundFile();
  }

  resetByRectangle(viewRectangle: Rectangle) {
    this.setView(this.getRectangleView(viewRectangle));
  }

  private getSelectedBounds(): Rectangle | undefined {
    const selected = this.project.stageManager.getSelectedEntities();
    if (selected.length) return Rectangle.getBoundingRectangle(selected.map((e) => e.collisionBox.getRectangle()));
  }

  private getLocalFitView(selected: Entity[]): CameraView {
    const entities = new Set(selected);
    for (const entity of selected) {
      if (!(entity instanceof ConnectableEntity) || entity instanceof Section) continue;
      const { graphMethods } = this.project;
      for (const neighbor of [...graphMethods.nodeParentArray(entity), ...graphMethods.nodeChildrenArray(entity)]) {
        if (!neighbor.isHiddenBySectionCollapse) entities.add(neighbor);
      }
    }
    return this.getRectangleView(
      Rectangle.getBoundingRectangle([...entities].map((e) => e.collisionBox.getRectangle())),
    );
  }

  private getContainingSection(selected: Entity[]): Section | null {
    let parent = selected[0].parentSection;
    while (parent) {
      const section = parent;
      if (selected.every((entity) => this.project.sectionMethods.isEntityInSection(entity, section))) return section;
      parent = parent.parentSection;
    }
    return null;
  }

  private getFullView(margin = Vector.getZero()): CameraView {
    const { w, h } = this.project.renderer;
    const size = this.project.stageManager.getSize();
    return {
      location: this.project.stageManager.getCenter(),
      scale: Camera.limitZoom(
        Math.min(
          Settings.cameraResetViewPaddingRate,
          Math.max(1, w - 2 * margin.x) / size.x,
          Math.max(1, h - 2 * margin.y) / size.y,
        ),
        this.currentScale,
      ),
    };
  }

  private getRectangleView(rectangle: Rectangle): CameraView {
    const { w, h } = this.project.renderer;
    const size = rectangle.size.multiply(Settings.cameraResetViewPaddingRate);
    return {
      location: rectangle.center,
      scale: Camera.limitZoom(Math.min(Settings.cameraResetMaxScale, w / size.x, h / size.y), this.currentScale),
    };
  }

  private setView(view: CameraView) {
    this.location = view.location.clone();
    this.targetLocationByScale = view.location.clone();
    this.currentScale = this.targetScale = view.scale;
  }

  private isAtView(view: CameraView) {
    return this.currentScale === view.scale && this.targetScale === view.scale && this.location.equals(view.location);
  }

  toggleFitView() {
    const { w, h } = this.project.renderer;
    if (w <= 0 || h <= 0) return;

    const selected = this.project.stageManager.getSelectedEntities();
    const getGlobalOverview = () => {
      const clientScale = this.project.canvas.viewToClientScale();
      const margin = new Vector(15 / Camera.validScale(clientScale.x, 1), 15 / Camera.validScale(clientScale.y, 1));
      return this.getFullView(margin);
    };
    const fitted = selected.length ? this.getLocalFitView(selected) : getGlobalOverview();
    const lastFit = this.fitViewState;
    const sameFit =
      lastFit &&
      lastFit.fitted.scale === fitted.scale &&
      lastFit.fitted.location.equals(fitted.location) &&
      lastFit.selection.size === selected.length &&
      selected.every((entity) => lastFit.selection.get(entity.uuid) === entity.selectionOrder);
    if (sameFit && this.isAtView(fitted)) {
      if (!selected.length) {
        this.restoreCameraState();
      } else {
        const parent = this.getContainingSection(selected);
        if (parent) {
          lastFit.overview = this.getRectangleView(parent.rectangle);
        } else if (!selected.some((entity) => entity instanceof Section)) {
          lastFit.overview = getGlobalOverview();
        } else {
          lastFit.overview = undefined;
        }
        if (lastFit.overview) {
          this.setView(lastFit.overview);
          this.stopImmediately();
        }
      }
    } else {
      if (!sameFit || !lastFit.overview || !this.isAtView(lastFit.overview)) {
        this.fitViewState = {
          previous: { location: this.location.clone(), scale: this.currentScale },
          fitted,
          selection: new Map(selected.map((entity) => [entity.uuid, entity.selectionOrder])),
        };
      }
      this.hasResetOnOpen = true;
      this.setView(fitted);
      this.stopImmediately();
    }
    SoundService.play.viewAdjustSoundFile();
  }

  restoreCameraState() {
    if (!this.fitViewState) return;
    this.setView(this.fitViewState.previous);
    this.fitViewState = null;
    this.stopImmediately();
  }

  resetScale() {
    this.currentScale = 1;
    this.targetScale = 1;
  }

  resetLocationToZero() {
    this.bombMove(Vector.getZero());
  }

  isDefaultZoom(): boolean {
    return 0.1 < this.currentScale && this.currentScale < 4;
  }
}
