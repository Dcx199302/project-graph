import type { Project } from "@/core/Project";
import { RectangleFadeEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleFadeEffect";
import { RectangleTransformEffect } from "@/core/service/feedbackService/effectEngine/concrete/RectangleTransformEffect";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { Color, ProgressNumber } from "@graphif/data-structures";
import { serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { get } from "lodash";

export type AICanvasChange = {
  added: number;
  updated: number;
  removed: number;
  bounds: Rectangle | undefined;
};

type CanvasItem = { signature: string; bounds?: Rectangle };
type SerializedItem = { uuid?: string; $?: string };

function captureCanvas(project: Project): Map<string, CanvasItem> {
  const objects = serialize(project.stage) as SerializedItem[];
  const resolve = (item: SerializedItem): SerializedItem =>
    typeof item.$ === "string" && /^\/\d+(?:\/|$)/.test(item.$)
      ? (get(objects, item.$.slice(1).split("/")) ?? item)
      : item;
  const ids = new Set(project.stage.map((item) => item.uuid));
  return new Map(
    project.stage.map((item, index) => [
      item.uuid,
      {
        // 历史快照里的引用路径会随着数组下标变化，比较时使用稳定的对象 UUID。
        signature: JSON.stringify(resolve(objects[index]), (key, value) => {
          if (!key || !value || typeof value !== "object") return value;
          const ref = resolve(value).uuid;
          return ref && ids.has(ref) ? ref : value;
        }),
        bounds:
          item.isPhysical && !("isHiddenBySectionCollapse" in item && item.isHiddenBySectionCollapse)
            ? item.collisionBox.getRectangle()
            : undefined,
      },
    ]),
  );
}

const emptyCanvasActivity: { pending: number; changes: readonly AICanvasChange[] } = { pending: 0, changes: [] };

export class AICanvasActivity {
  private snapshot = emptyCanvasActivity;
  private listeners = new Set<() => void>();
  private run = 0;

  constructor(private readonly project: Project) {}

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  reset() {
    this.run++;
    this.publish(emptyCanvasActivity);
  }

  start() {
    const run = this.run;
    this.publish({ ...this.snapshot, pending: this.snapshot.pending + 1 });
    return {
      finish: () => {
        if (run === this.run) this.publish({ ...this.snapshot, pending: this.snapshot.pending - 1 });
      },
      reportAddition: (entity: Entity) => {
        if (run !== this.run) return;
        this.showChanges(
          new Map(),
          new Map([[entity.uuid, { signature: "", bounds: entity.collisionBox.getRectangle() }]]),
        );
      },
    };
  }

  observe(execute: () => unknown): unknown {
    const project = this.project;
    const revision = project.historyManager.commitRevision;
    const before = captureCanvas(project);
    try {
      return execute();
    } finally {
      if (revision !== project.historyManager.commitRevision) this.showChanges(before, captureCanvas(project));
    }
  }

  private publish(snapshot: typeof emptyCanvasActivity) {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }

  private showChanges(before: Map<string, CanvasItem>, after: Map<string, CanvasItem>) {
    const summary: AICanvasChange = { added: 0, updated: 0, removed: 0, bounds: undefined };
    const regions: { from?: Rectangle; to?: Rectangle }[] = [];
    for (const [id, item] of after) {
      const previous = before.get(id);
      if (previous?.signature === item.signature) continue;
      summary[previous ? "updated" : "added"]++;
      regions.push({ from: previous?.bounds, to: item.bounds });
    }
    for (const [id, item] of before) {
      if (after.has(id)) continue;
      summary.removed++;
      regions.push({ from: item.bounds });
    }
    if (!regions.length) return;

    const rectangles = regions.flatMap(({ from, to }) => to ?? from ?? []);
    if (rectangles.length) summary.bounds = Rectangle.getBoundingRectangle(rectangles);
    const project = this.project;
    project.controller.resetCountdownTimer();
    this.publish({ ...this.snapshot, changes: [...this.snapshot.changes.slice(-7), summary] });
    if (!summary.bounds) return;

    const reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const color = project.stageStyleManager.currentStyle.CollideBoxSelected;
    const fades = (bounds: Rectangle) =>
      new RectangleFadeEffect(new ProgressNumber(0, 22), bounds, Color.Transparent, color, 2);
    if (reducedMotion || rectangles.length > 12) {
      project.effects.addEffect(fades(summary.bounds));
      return;
    }
    project.effects.addEffects(
      regions.flatMap(({ from, to }) => {
        const bounds = to ?? from;
        if (!bounds) return [];
        if (from && to && (!from.location.equals(to.location) || !from.size.equals(to.size))) {
          return [RectangleTransformEffect.fromRectangles(project, from, to), fades(to)];
        }
        return [fades(bounds)];
      }),
    );
  }
}
