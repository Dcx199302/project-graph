// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import { createInstance } from "i18next";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import { expect, it, vi } from "vitest";
import { parse } from "yaml";
import { Rectangle } from "@graphif/shapes";
import { Vector } from "@graphif/data-structures";
import { Project } from "@/core/Project";
import OutlineWindow from "./OutlineWindow";

const state = vi.hoisted(() => ({ project: undefined as unknown }));
vi.mock("@/core/Project", async () => ({ Project: (await import("node:events")).EventEmitter }));
vi.mock("@/state", () => ({ activeResourceTabAtom: {} }));
vi.mock("jotai", () => ({ useAtom: () => [state.project] }));
vi.mock("@/core/subWindowOpen", () => ({}));
vi.mock("@/core/stage/stageObject/abstract/Association", () => ({ ConnectableAssociation: class {} }));
vi.mock("@/core/algorithm/graphStructureAnalysis", () => ({
  analyzeGraphStructures: (nodes: { uuid: string; text: string }[]) =>
    nodes.map((node) => ({
      id: node.uuid,
      title: node.text,
      type: "isolated",
      titleEntity: node,
      nodes: [node],
      nodeCount: 1,
      associations: [],
      edgeCount: 0,
    })),
}));

it("shows statistics in the footer, selects from the row, and searches hidden group paths", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let refresh: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    refresh = callback;
    return 1;
  });
  const bounds = new Rectangle(Vector.getZero(), new Vector(200, 100));
  const makeNode = (uuid: string, group: string) => ({
    uuid,
    text: "生产构建优化",
    parentSection: { text: group },
    isSelected: false,
    collisionBox: { getRectangle: () => bounds },
  });
  const selected = makeNode("a", "路由");
  const other = makeNode("b", "部署");
  const nodes = [selected, other];
  const clearSelectAll = vi.fn();
  const resetByRectangle = vi.fn();
  const project = Object.assign(new (Project as unknown as typeof EventEmitter)(), {
    id: "project",
    stageManager: { getConnectableEntity: () => nodes, getAssociations: () => [], clearSelectAll },
    contentSearch: { getStageObjectText: (node: { text: string }) => node.text },
    controller: { resetCountdownTimer: vi.fn() },
    camera: { resetByRectangle },
  });
  state.project = project;
  const zh_CN = parse(readFileSync(resolve(import.meta.dirname, "../locales/zh_CN.yml"), "utf8"));
  const i18n = createInstance();
  await i18n.init({ lng: "zh_CN", resources: { zh_CN } });
  const container = document.createElement("div");
  const root = createRoot(container);
  document.body.append(container);
  try {
    act(() =>
      root.render(
        <I18nextProvider i18n={i18n}>
          <OutlineWindow />
        </I18nextProvider>,
      ),
    );
    const footer = container.querySelector("footer")!;
    expect(footer.textContent).toContain("2 个结构");
    expect(footer.querySelector('[aria-label="刷新大纲"]')).toBeTruthy();
    expect(container.textContent).not.toContain("路由");
    expect(container.textContent).not.toContain("部署");
    const search = container.querySelector("input")!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setValue.call(search, "路由 生产");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(footer.textContent).toContain("1 个结构");
    expect(container.querySelectorAll("li button")).toHaveLength(1);
    const row = container.querySelector<HTMLButtonElement>("li button")!;
    act(() => row.click());
    expect(resetByRectangle).toHaveBeenCalledExactlyOnceWith(bounds);
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(clearSelectAll).toHaveBeenCalledOnce();
    expect(selected.isSelected).toBe(true);
    expect(other.isSelected).toBe(false);

    selected.text = "还原后的标题";
    act(() => {
      project.emit("stage-restored");
      refresh?.(0);
    });
    expect(container.textContent).toContain("没有匹配的结构");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
