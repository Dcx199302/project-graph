import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { isMac } from "@/utils/platform";
import { Vector } from "@graphif/data-structures";

export class ControllerCameraMac {
  constructor(protected readonly project: Project) {}

  /**
   * 在mac系统下，判断是否是鼠标滚轮事件
   * @param event 事件对象
   */
  isMouseWheel(event: WheelEvent) {
    // 这里mac暂不考虑侧边横向滚轮。
    if (event.deltaX !== 0 && event.deltaY !== 0) {
      // 斜向滚动肯定不是鼠标滚轮。因为滚轮只有横向滚轮和竖向滚轮
      return false;
    } else {
      // 垂直方向滚动
      const distance = Math.abs(event.deltaY);
      // 在mac系统下

      // 测试者“雨幕”反馈数据：
      // 鼠标滚轮：移动距离是整数
      // 触摸板：小数

      // 测试者“大道”反馈数据：
      // 鼠标滚动一格：整数，会显示好多小数字，4 5 6 7 6 5 4这样的。

      // M4 mackbook实测：
      // 鼠标滚动一格，会显示一格数字 4.63535543
      // 反而是触摸版，会显示 (1, 4), (0, 3) .... 很多小整数向量
      if (Settings.macTrackpadAndMouseWheelDifference === "tarckpadFloatAndWheelInt") {
        if (Number.isInteger(distance)) {
          // 整数距离，是鼠标滚轮
          return true;
        } else {
          // 小数距离，是触摸板
          return false;
        }
      } else if (Settings.macTrackpadAndMouseWheelDifference === "trackpadIntAndWheelFloat") {
        if (Number.isInteger(distance)) {
          return false;
        }
        return true;
      }
      // 无法检测出逻辑
      return false;
    }
  }

  moveCameraByTouchPadTwoFingerMove(event: WheelEvent) {
    // 过滤 -0
    if (Math.abs(event.deltaX) < 0.01 && Math.abs(event.deltaY) < 0.01) {
      return;
    }
    if (this.project.controller.pressingKeySet.has(" ")) {
      this.handleRectangleSelectByTwoFingerMove(event);
      return;
    } else if (this.project.controller.pressingKeySet.has("meta") && isMac) {
      this.handleDrageMoveEntityByTwoFingerMove(event);
      return;
    }
    const diffLocation = new Vector(event.deltaX, event.deltaY).multiply(
      Settings.moveAmplitude / (4 * this.project.camera.currentScale),
    );
    this.project.camera.location = this.project.camera.location.add(diffLocation);
  }

  private handleRectangleSelectByTwoFingerMove(event: WheelEvent) {
    const dx = event.deltaX;
    const dy = event.deltaY;
    // TODO: 调用矩形框选
    const rectangle = this.project.rectangleSelect.getRectangle();
    if (rectangle) {
      // 正在框选中
      const selectEndLocation = this.project.rectangleSelect.getSelectEndLocation();
      this.project.rectangleSelect.moveSelecting(
        selectEndLocation.add(new Vector(-dx, -dy).divide(this.project.camera.currentScale)),
      );
    } else {
      // 开始框选
      const mouseLocation = new Vector(event.clientX, event.clientY);
      const worldLocation = this.project.renderer.transformView2World(mouseLocation);
      this.project.rectangleSelect.startSelecting(worldLocation);
    }
  }

  private handleDrageMoveEntityByTwoFingerMove(event: WheelEvent) {
    const dx = event.deltaX;
    const dy = event.deltaY;
    const diffLocation = new Vector(-dx, -dy).divide(this.project.camera.currentScale);
    this.project.entityMoveManager.moveSelectedEntities(diffLocation);
  }
}
