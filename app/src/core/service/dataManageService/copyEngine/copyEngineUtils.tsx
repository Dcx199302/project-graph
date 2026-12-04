import { SetFunctions } from "@/core/algorithm/setFunctions";
import { Project } from "@/core/Project";
import { ConnectableAssociation } from "@/core/stage/stageObject/abstract/Association";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import { Edge } from "@/core/stage/stageObject/association/Edge";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { SyncAssociation } from "@/core/stage/stageObject/association/SyncAssociation";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";

/**
 *
 */
export namespace CopyEngineUtils {
  /**
   * 根据一部分物体，获取所有相关的实体
   * 可以用于选中复制的时候
   * （导出mermaid也会用到这个工具函数）
   */
  export function getAllStageObjectFromEntities(project: Project, entities: Entity[]): StageObject[] {
    //
    if (entities.length === 0) {
      return [];
    }
    const selectedUUIDs = new Set(entities.map((it) => it.uuid));
    const result: StageObject[] = [...entities];
    const isHaveSection = entities.some((it) => it instanceof Section);
    if (isHaveSection) {
      // 如果有框，则获取框内的实体
      const innerEntities = project.sectionMethods.getAllEntitiesInSelectedSectionsOrEntities(entities);
      // 根据 selectedUUIDs 过滤
      const filteredInnerEntities = innerEntities.filter((it) => !selectedUUIDs.has(it.uuid));
      result.push(...filteredInnerEntities);
      // 补充 selectedUUIDs
      for (const entity of filteredInnerEntities) {
        selectedUUIDs.add(entity.uuid);
      }
    }

    // O(N), N 为当前舞台对象数量
    for (const association of project.stageManager.getAssociations()) {
      if (association instanceof ConnectableAssociation) {
        if (association instanceof Edge) {
          if (selectedUUIDs.has(association.source.uuid) && selectedUUIDs.has(association.target.uuid)) {
            result.push(association);
          }
        } else if (association instanceof MultiTargetUndirectedEdge) {
          // 无向边
          const associationUUIDs = new Set(association.associationList.map((it) => it.uuid));
          if (SetFunctions.isSubset(associationUUIDs, selectedUUIDs)) {
            result.push(association);
          }
        }
      } else if (
        association instanceof SyncAssociation &&
        association.associationList.length > 1 &&
        association.associationList.every((entity) => selectedUUIDs.has(entity.uuid))
      ) {
        result.push(association);
      }
    }
    return result;
  }

  export function attachmentIdOf(object: StageObject): string | undefined {
    if (
      object instanceof ImageNode ||
      object instanceof SvgNode ||
      object instanceof MediaNode ||
      object instanceof ReferenceBlockNode
    ) {
      return object.attachmentId;
    }
  }

  export function collectAttachmentFromStageObjects(project: Project, stageObjects: StageObject[]): Map<string, Blob> {
    const attachments = new Map<string, Blob>();
    for (const object of stageObjects) {
      const id = attachmentIdOf(object);
      if (!id) continue;
      const blob = project.attachments.get(id);
      if (blob) attachments.set(id, blob);
    }
    return attachments;
  }
}
