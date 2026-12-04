import type { Project } from "@/core/Project";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";

export type StageClipboardCopy = {
  id: string;
  stageObjects: unknown;
  attachments: Map<string, Blob>;
  cut?: { source: Project; entities: Entity[]; roots: Entity[] } | "finished";
};

// 系统剪贴板只保存标识，舞台对象始终从本次运行自己的内存取出。
export const VirtualClipboard = {
  copy: undefined as StageClipboardCopy | undefined,
  replace(copy?: StageClipboardCopy) {
    const previous = this.copy;
    this.copy = copy;
    if (previous && previous !== copy) finishCut(previous);
  },
};

export function finishCut(copy: StageClipboardCopy) {
  const cut = copy.cut;
  if (!cut || cut === "finished") return;
  copy.cut = "finished";
  if (!cut.source.closing) cut.source.loop();
}
