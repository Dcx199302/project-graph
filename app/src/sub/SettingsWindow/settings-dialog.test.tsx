// @vitest-environment jsdom

import { store, tabsAtom } from "@/state";
import { Provider } from "jotai";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import SettingsWindow from ".";

vi.mock("@/core/Tab", () => ({ isResourceTab: () => false }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./about", () => ({ default: () => <p>About page</p> }));
vi.mock("./settings", () => ({ default: () => <p>General settings page</p> }));
vi.mock("./account", () => ({ default: () => null }));
vi.mock("./credits", () => ({ default: () => null }));
vi.mock("./customization", () => ({ default: () => null }));
vi.mock("./extensions", () => ({ default: () => null }));
vi.mock("./keybinds", () => ({ default: () => <button data-pg-recording-shortcut>Record</button> }));
vi.mock("./keybindsGlobal", () => ({ default: () => null }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("opens one settings dialog, switches to the requested section and restores focus on close", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const trigger = document.createElement("button");
  const container = document.createElement("div");
  document.body.append(trigger, container);
  const root = createRoot(container);
  const workspace = store.get(tabsAtom);
  const pressEscape = () => {
    document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  };

  try {
    await act(async () => {
      root.render(
        <Provider store={store}>
          <SettingsWindow />
        </Provider>,
      );
    });
    trigger.focus();
    await act(async () => SettingsWindow.open("about"));
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("About page");

    await act(async () => SettingsWindow.open("keybinds"));
    await act(async () => pressEscape());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Record");

    await act(async () => SettingsWindow.open());
    const dialogs = document.querySelectorAll('[role="dialog"]');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].textContent).toContain("General settings page");
    expect(store.get(tabsAtom)).toBe(workspace);

    await act(async () => pressEscape());
    await act(async () => vi.advanceTimersByTimeAsync(20));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  } finally {
    await act(async () => root.unmount());
  }
});
