// @vitest-environment jsdom

import type { Project } from "@/core/Project";
import { projectPanelAtom } from "@/state";
import { createStore, Provider } from "jotai";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProjectSidebar, ProjectSidebarToggle } from "./project-sidebar";

vi.mock("@/core/Tab", () => ({ isResourceTab: () => false }));
vi.mock("@/sub/AttachmentsWindow", () => ({ default: () => <p>Attachment list</p> }));
vi.mock("@/sub/TagWindow", () => ({ default: () => <p>Tag list</p> }));
vi.mock("@/sub/OutlineWindow", () => ({ ProjectOutline: () => <p>Graph outline</p> }));
vi.mock("@/sub/ReferencesWindow", () => ({ default: () => <p>Reference list</p> }));
vi.mock("@/sub/ColorWindow", () => ({ ColorManagerPanel: () => <p>Color swatches</p> }));
vi.mock("@/sub/FindWindow", () => ({ default: () => <input aria-label="Find on canvas" /> }));
vi.mock("@/sub/BackgroundManagerWindow", () => ({ default: () => <p>Background list</p> }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

it("opens the sidebar from the titlebar and restores the selected panel on reopening", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const store = createStore();
  const project = { id: "project", isDraft: true } as unknown as Project;
  const panelBody = () => container.querySelector("section");
  const click = async (label: string) => {
    await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click());
  };

  try {
    await act(async () =>
      root.render(
        <Provider store={store}>
          <header>
            <ProjectSidebarToggle project={project} />
          </header>
          <ProjectSidebar project={project} />
        </Provider>,
      ),
    );
    expect(container.querySelectorAll("[role=radio]")).toHaveLength(7);
    expect(panelBody()).toBeNull();

    await click("expand");
    expect(panelBody()?.textContent).toContain("Graph outline");
    expect(container.querySelector('[aria-label="collapse"]')?.getAttribute("aria-expanded")).toBe("true");

    await click("canvasTabs:search");
    const searchInput = panelBody()?.querySelector('[aria-label="Find on canvas"]');
    const searchButton = container.querySelector<HTMLButtonElement>('[aria-label="canvasTabs:search"]')!;
    expect(searchInput).not.toBeNull();
    expect(searchButton.textContent).toBe("canvasTabs:search");
    expect(container.querySelector('[aria-label="outline"]')?.textContent).toBe("");
    await act(async () => searchButton.focus());
    expect(searchButton.hasAttribute("aria-describedby")).toBe(false);

    await click("canvasTabs:search");
    expect(searchButton.getAttribute("aria-checked")).toBe("true");
    expect(panelBody()?.querySelector('[aria-label="Find on canvas"]')).toBe(searchInput);

    await click("attachments");
    expect(panelBody()?.textContent).toContain("Attachment list");
    expect(container.querySelector('[aria-label="attachments"]')?.getAttribute("aria-checked")).toBe("true");

    await click("tags");
    expect(panelBody()?.textContent).toContain("Tag list");
    expect(container.textContent).not.toContain("Attachment list");

    await act(async () => store.set(projectPanelAtom, { projectId: project.id, panel: "outline" }));
    expect(panelBody()?.textContent).toContain("Graph outline");
    expect(container.querySelector('[aria-label="outline"]')?.textContent).toBe("outline");
    expect(container.querySelector('[aria-label="canvasTabs:search"]')?.textContent).toBe("");

    await click("references");
    expect(panelBody()?.textContent).toContain("saveForReferences");
    await click("collapse");
    expect(panelBody()).toBeNull();
    expect(container.querySelector('[aria-label="expand"]')?.getAttribute("aria-expanded")).toBe("false");
    await click("expand");
    expect(panelBody()?.textContent).toContain("saveForReferences");

    await act(async () =>
      container
        .querySelector('[aria-label="references"]')!
        .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(panelBody()).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("references");
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
