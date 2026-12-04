// @vitest-environment jsdom

import { beforeEach, expect, it, vi } from "vitest";
import { fetch } from "@tauri-apps/plugin-http";
import { resolveLinkTitle } from "./linkTitle";

vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));

const page = { kind: "web", target: "https://www.example.com/article#section" } as const;

beforeEach(() => vi.resetAllMocks());

it("uses the page title, decoding HTML entities without rendering the page", async () => {
  vi.mocked(fetch).mockResolvedValue(
    new Response("<head><title> Research &amp; Design </title></head>", {
      headers: { "content-type": "text/html; charset=utf-8" },
    }),
  );
  await expect(resolveLinkTitle(page)).resolves.toBe("Research & Design");
  expect(fetch).toHaveBeenCalledWith(
    new URL("https://www.example.com/article"),
    expect.objectContaining({ credentials: "omit" }),
  );
});

it("prefers an explicit title and derives a project title without requesting either address", async () => {
  await expect(resolveLinkTitle(page, " My bookmark ")).resolves.toBe("My bookmark");
  await expect(
    resolveLinkTitle({ kind: "project", target: "prg://open?path=/tmp/Ideas.prg&target=node-id" }),
  ).resolves.toBe("Ideas");
  expect(fetch).not.toHaveBeenCalled();
});

it("uses the domain when the webpage is unavailable", async () => {
  vi.mocked(fetch).mockRejectedValue(new Error("offline"));
  await expect(resolveLinkTitle(page)).resolves.toBe("example.com");
});

it("uses the encoded target node name ahead of the project filename", async () => {
  const title = "目标分组 & #1";
  await expect(
    resolveLinkTitle({
      kind: "project",
      target: `prg://open?path=/tmp/Ideas.prg&target=node-id&title=${encodeURIComponent(title)}`,
    }),
  ).resolves.toBe(title);
  expect(fetch).not.toHaveBeenCalled();
});

it("reads Baidu's UTF-8 title when the response header omits the charset", async () => {
  vi.mocked(fetch).mockResolvedValue(
    new Response('<html><head><meta charset="utf-8"><title>百度一下，你就知道</title></head></html>', {
      headers: { "content-type": "text/html" },
    }),
  );
  await expect(resolveLinkTitle({ kind: "web", target: "https://baidu.com" })).resolves.toBe("百度一下，你就知道");
});
