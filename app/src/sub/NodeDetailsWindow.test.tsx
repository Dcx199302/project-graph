// @vitest-environment jsdom

import type { Project } from "@/core/Project";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { EventEmitter } from "node:events";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import NodeDetailsPanel from "./NodeDetailsWindow";

vi.mock("@/components/editor/plugins/fixed-toolbar-kit", () => ({ FixedToolbarKit: [] }));
vi.mock("@/components/editor/plugins/floating-toolbar-kit", () => ({ FloatingToolbarKit: [] }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/ui/editor", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/ui/editor")>();
  const { useEditorReadOnly, useEditorRef } = await import("platejs/react");
  return {
    ...original,
    Editor: () => {
      const editor = useEditorRef();
      const readOnly = useEditorReadOnly();
      return (
        <>
          <original.Editor />
          <button disabled={readOnly} onClick={() => editor.tf.insertText("!", { at: editor.api.end([0]) })}>
            Add punctuation
          </button>
        </>
      );
    },
  };
});

function node(uuid: string, text: string) {
  return {
    uuid,
    details: [{ type: "p", children: [{ text }] }],
  } as Entity;
}

it("follows a single selected node and saves edits to that node in the sidebar", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const first = node("first", "First details");
  const second = node("second", "Second details");
  const events = new EventEmitter();
  let selected: Entity[] = [];
  let locked = false;
  const syncFrom = vi.fn();
  const recordStep = vi.fn();
  const project = Object.assign(events, {
    stage: [first, second],
    stageManager: { getSelectedEntities: () => selected },
    copyEngine: { canPaste: true },
    sectionMethods: { isObjectBeLockedBySection: () => locked },
    historyManager: { recordStep },
    syncAssociationManager: { syncFrom },
    loop: vi.fn(),
  }) as unknown as Project;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const editor = () => container.querySelector("button")!;
  try {
    await act(async () => root.render(<NodeDetailsPanel project={project} />));
    expect(container.textContent).toContain("selectNode");

    selected = [first];
    await act(async () => vi.advanceTimersByTime(100));
    expect(container.querySelector("[data-slate-editor]")?.textContent).toBe("First details");
    await act(async () => editor().click());
    expect(first.details[0].children).toEqual([{ text: "First details!" }]);
    expect(syncFrom).toHaveBeenCalledExactlyOnceWith(first, "details");
    expect(recordStep).toHaveBeenCalledOnce();

    selected = [second];
    await act(async () => vi.advanceTimersByTime(100));
    expect(container.querySelector("[data-slate-editor]")?.textContent).toBe("Second details");
    second.details = node(second.uuid, "Updated elsewhere").details;
    await act(async () => {
      events.emit("stage-commit");
    });
    expect(container.querySelector("[data-slate-editor]")?.textContent).toBe("Updated elsewhere");
    expect(recordStep).toHaveBeenCalledOnce();
    locked = true;
    await act(async () => {
      events.emit("stage-commit");
    });
    expect(editor().disabled).toBe(true);

    const restored = node(second.uuid, "Restored details");
    project.stage = [first, restored];
    selected = [restored];
    await act(async () => {
      events.emit("stage-restored");
    });
    expect(container.querySelector("[data-slate-editor]")?.textContent).toBe("Restored details");

    selected = [first, restored];
    await act(async () => vi.advanceTimersByTime(100));
    expect(container.textContent).toContain("selectNode");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
