// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectTabs } from "./ProjectTabs";
import { Project, ProjectState } from "./core/Project";
import { ComponentTab } from "./core/Tab";

vi.mock("./core/Project", () => ({ Project: class {}, ProjectState: { Unsaved: "unsaved", Saved: "saved" } }));
vi.mock("./core/Tab", () => ({
  ComponentTab: class {},
  isWelcomeTab: (tab: ComponentTab) => tab.reuseKey === "WelcomeWindow",
}));
vi.mock("./core/TabWorkspace", () => ({ TabWorkspace: {} }));
vi.mock("./core/service/Settings", () => ({ Settings: { use: () => [false] } }));
vi.mock("./core/service/feedbackService/SoundService", () => ({ SoundService: { play: {} } }));
vi.mock("./utils/font", () => ({ replaceTextWhenProtect: (text: string) => text }));
vi.mock("./components/tab-context-menu", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it("shows only canvas labels and keeps the docked tool available by its icon", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const project = Object.assign(Object.create(Project.prototype), {
    id: "project",
    title: "Canvas.prg",
    closable: true,
    projectState: ProjectState.Saved,
  });
  const tool = Object.assign(Object.create(ComponentTab.prototype), {
    id: "tool",
    reuseKey: "ColorPaletteWindow",
    title: "Color palette",
  });
  const onTabClick = vi.fn();
  const onTabClose = vi.fn();
  const onNewTab = vi.fn();
  const click = (selector: string) => act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());

  try {
    await act(async () =>
      root.render(
        <ProjectTabs
          groupId="main"
          tabs={[tool, project]}
          draftPositions={new Map()}
          hasResourceTabs
          activeTab={project}
          onTabClick={onTabClick}
          onTabClose={onTabClose}
          onNewTab={onNewTab}
          isClassroomMode={false}
        />,
      ),
    );
    expect(Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent)).toEqual(["Canvas.prg"]);
    expect(container.textContent).not.toContain("Color palette");
    await click('button[aria-label="Color palette"]');
    await click('button[aria-label="new"]');
    await click('button[aria-label="close Canvas.prg"]');
    expect(onTabClick).toHaveBeenCalledExactlyOnceWith(tool);
    expect(onNewTab).toHaveBeenCalledOnce();
    expect(onTabClose).toHaveBeenCalledExactlyOnceWith(project);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("labels welcome as a main tab and numbers only the currently open drafts", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const createDraft = (id: string, title: string) =>
    Object.assign(Object.create(Project.prototype), { id, title, closable: true, projectState: ProjectState.Saved });
  const first = createDraft("first", "临时草稿 (9)");
  const second = createDraft("second", "临时草稿 (10)");
  const welcome = Object.assign(Object.create(ComponentTab.prototype), {
    id: "welcome",
    reuseKey: "WelcomeWindow",
    closable: true,
  });
  const render = (drafts: Project[]) =>
    act(async () =>
      root.render(
        <ProjectTabs
          groupId="main"
          tabs={[...drafts, welcome]}
          draftPositions={new Map(drafts.map((draft, index) => [draft.id, index + 1]))}
          hasResourceTabs={drafts.length > 0}
          activeTab={welcome}
          onTabClick={vi.fn()}
          onTabClose={vi.fn()}
          isClassroomMode={false}
        />,
      ),
    );
  const titles = () => Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent);

  try {
    await render([first, second]);
    expect(titles()).toEqual(["draft (1)", "draft (2)", "welcome"]);
    expect(container.querySelector('[aria-label="close welcome"]')).toBeTruthy();
    await render([second]);
    expect(titles()).toEqual(["draft", "welcome"]);
    await render([]);
    expect(titles()).toEqual(["welcome"]);
    expect(container.querySelector('[aria-label="close welcome"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
