import { Settings } from "@/core/service/Settings";
import { Vector } from "@graphif/data-structures";
import { ControllerClass } from "../ControllerClass";

export class ControllerContextMenuClass extends ControllerClass {
  public openAt(event: MouseEvent) {
    if (Settings.isClassroomMode) return;
    const mouseUpLocation = new Vector(event.clientX, event.clientY);
    const worldLocation = this.project.renderer.transformView2World(mouseUpLocation);
    const stage = this.project.stageManager;
    const target =
      this.project.entityRenderer.findSectionTitleAt(mouseUpLocation) ??
      stage.findEntityByLocation(worldLocation) ??
      stage.findAssociationByLocation(worldLocation);
    if (!target?.isSelected) {
      stage.clearSelectAll();
      if (target) target.isSelected = true;
    }
    this.project.emit("contextmenu", this.project.canvas.viewToClient(mouseUpLocation), worldLocation);
  }
}
