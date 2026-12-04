// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { Project } from "@/core/Project";
import { VirtualClipboard, type StageClipboardCopy } from "./VirtualClipboard";
import { readStageClipboard, writeStageClipboard } from "./systemClipboard";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));
vi.mock("@/core/service/Settings", () => ({ Settings: { clipboardPasteMode: "auto" } }));

const call = vi.mocked(invoke);

afterEach(() => {
  VirtualClipboard.replace();
  call.mockReset();
});

describe("desktop stage clipboard", () => {
  it("publishes the copy ID with external text and keeps a matching copy repeatable", async () => {
    const copy = { id: crypto.randomUUID(), stageObjects: [], attachments: new Map() };
    call.mockResolvedValueOnce(undefined).mockResolvedValue(copy.id);
    await writeStageClipboard(copy, "External text");
    expect(call).toHaveBeenCalledWith("write_stage_clipboard", new TextEncoder().encode("External text"), {
      headers: { "x-project-graph-copy-id": copy.id, "x-project-graph-format": "text" },
    });
    expect(await readStageClipboard(false)).toBe(copy);
    expect(await readStageClipboard(false)).toBe(copy);
  });

  it("clears a pending cut when external content replaces it, even with the same public text", async () => {
    const loop = vi.fn();
    const copy: StageClipboardCopy = {
      id: "old-cut",
      stageObjects: [],
      attachments: new Map(),
      cut: { source: { loop } as unknown as Project, entities: [], roots: [] },
    };
    VirtualClipboard.replace(copy);
    call.mockImplementation(async (command) =>
      command === "read_stage_copy_id"
        ? null
        : command === "read_stage_clipboard"
          ? { text: "Same public text", files: [] }
          : new ArrayBuffer(0),
    );
    expect(await readStageClipboard(false)).toMatchObject({ items: [{ text: "Same public text" }] });
    expect(VirtualClipboard.copy).toBeUndefined();
    expect(copy.cut).toBe("finished");
    expect(loop).toHaveBeenCalledOnce();
  });

  it("preserves file order and uses the public text for forced plain paste", async () => {
    VirtualClipboard.copy = { id: "old-copy", stageObjects: [], attachments: new Map() };
    call.mockImplementation(async (command) =>
      command === "read_stage_copy_id"
        ? null
        : { text: "public text", html: null, files: ["/tmp/z.png", "/tmp/a.svg"] },
    );
    expect(await readStageClipboard(false)).toMatchObject({ files: ["/tmp/z.png", "/tmp/a.svg"] });
    call.mockClear();
    expect(await readStageClipboard(true)).toMatchObject({ items: [{ text: "public text" }], files: [] });
    expect(call).toHaveBeenCalledTimes(1);
  });
});
