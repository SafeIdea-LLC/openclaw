import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import photon from "@silvia-odwyer/photon-node";
import { ensureGatewayOwnerProfile } from "__SOURCE_ROOT__/src/state/user-profiles.ts";
import {
  createOpenClawTestInstance,
  type OpenClawTestInstance,
} from "__SOURCE_ROOT__/test/helpers/openclaw-test-instance.ts";
import {
  assertServedUi,
  pairFixture,
} from "__SOURCE_ROOT__/ui/src/e2e/chat-lifecycle.test-support.ts";
import { createControlUiE2eSuite } from "__SOURCE_ROOT__/ui/src/e2e/control-ui-e2e-suite.test-support.ts";
import { waitForControlUiGatewayReady } from "__SOURCE_ROOT__/ui/src/test-helpers/control-ui-e2e-readiness.ts";
import { takeControlUiScreenshotFrame } from "__SOURCE_ROOT__/ui/src/test-helpers/control-ui-e2e-screenshot.ts";
import { rasterizeProofAnnotations } from "__SOURCE_ROOT__/ui/src/test-helpers/proof-annotations.ts";
import type { Locator, Page } from "playwright";
import { expect, it } from "vitest";

const packageRoot = await realpath(process.env.BRANDING_PACKAGE_ROOT!);
const attempt = await realpath(process.env.BRANDING_ATTEMPT_ROOT!);
const input = JSON.parse(await readFile(path.join(attempt, "input.json"), "utf8"));
assert.equal(packageRoot, input.packageRoot);
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const viewport = { width: 1440, height: 1000 };
const contextOptions = {
  viewport,
  deviceScaleFactor: 1,
  locale: "en-US",
  timezoneId: "UTC",
  colorScheme: "dark" as const,
  reducedMotion: "reduce" as const,
  serviceWorkers: "block" as const,
};

function artwork(color: readonly [number, number, number]) {
  const pixels = new Uint8Array(64 * 64 * 4);
  for (let offset = 0; offset < pixels.length; offset += 4) {
    pixels.set([...color, 255], offset);
  }
  const image = new photon.PhotonImage(pixels, 64, 64);
  try {
    return Buffer.from(image.get_bytes());
  } finally {
    image.free();
  }
}

const appArtwork = artwork([230, 140, 30]);
const agentArtwork = artwork([30, 160, 100]);
const appIdentity = {
  name: "Branding Proof",
  shortName: "Proof",
  themeColor: "#123456",
  backgroundColor: "#203040",
  icon: `data:image/png;base64,${appArtwork.toString("base64")}`,
};
let instance: OpenClawTestInstance;
const suite = createControlUiE2eSuite({
  name: "Exact package app identity proof",
  startServerBeforeBrowser: true,
  async startServer() {
    instance = await createOpenClawTestInstance({
      name: "branding-package",
      cwd: packageRoot,
      entrypoint: ["openclaw.mjs"],
      reserveIdlePort: false,
      state: { prepareProfileCatalog: false },
      env: {
        OPENCLAW_TEST_MINIMAL_GATEWAY: undefined,
        VITEST: undefined,
        NODE_ENV: undefined,
        NODE_OPTIONS: undefined,
        OPENCLAW_BUNDLED_PLUGINS_DIR: undefined,
        OPENCLAW_DISABLE_BUNDLED_PLUGINS: undefined,
        OPENCLAW_SKIP_CHANNELS: undefined,
        OPENCLAW_SKIP_PROVIDERS: undefined,
        OPENCLAW_SKIP_GMAIL_WATCHER: undefined,
        OPENCLAW_SKIP_CRON: undefined,
        OPENCLAW_SKIP_BROWSER_CONTROL_SERVER: undefined,
        OPENCLAW_SKIP_CANVAS_HOST: undefined,
        OPENCLAW_NO_AUTO_UPDATE: "1",
      },
      config: {
        gateway: { controlUi: { enabled: true, appIdentity } },
        hooks: { enabled: false },
        cron: { enabled: false },
        update: { checkOnStart: false },
        browser: { enabled: false },
        discovery: { mdns: { mode: "off" } },
        models: { catalogRefresh: { enabled: false } },
        plugins: { enabled: false },
        ui: { prefs: { theme: "claw", themeMode: "dark" } },
      },
    });
    try {
      assert((await realpath(instance.state.root)).startsWith(attempt + path.sep));
      const config = JSON.parse(await readFile(instance.configPath, "utf8"));
      await instance.state.writeConfig({
        ...config,
        agents: {
          defaults: { workspace: instance.state.workspaceDir },
          entries: {
            main: {
              name: "Proof Agent",
              identity: { name: "Proof Agent", avatar: "proof-agent.png" },
            },
          },
        },
      });
      await writeFile(path.join(instance.state.workspaceDir, "proof-agent.png"), agentArtwork);
      ensureGatewayOwnerProfile("Proof Owner", { env: instance.env });
      expect(await instance.entrypoint()).toEqual(["openclaw.mjs"]);
      await instance.startGateway();
      return {
        baseUrl: `http://127.0.0.1:${instance.port}/`,
        close: () => instance.cleanup(),
      };
    } catch (error) {
      await instance.cleanup();
      throw error;
    }
  },
});

async function capture(page: Page, section: Locator, stage: string) {
  const previews = section.locator(".settings-tab-icon__previews");
  const frame = await takeControlUiScreenshotFrame(page, section, [previews], {
    viewport,
    scrollTo: section,
    elements: [section, previews],
    animations: "disabled",
  });
  const measured = frame.elements[1];
  assert(measured);
  const annotation = {
    viewport,
    scale: 1,
    annotations: [
      {
        kind: "outline" as const,
        rect: measured.bounds,
        text: `${stage}: product icon previews, not installed PWA chrome`,
        labelAt: { x: 24, y: 24 },
        color: "#ffcc66",
      },
    ],
  };
  await writeFile(path.join(suite.artifactDir, `${stage}-clean.png`), frame.png);
  await writeFile(path.join(suite.artifactDir, `${stage}-section.png`), frame.elements[0]!.png);
  await writeFile(
    path.join(suite.artifactDir, `${stage}-annotations.json`),
    JSON.stringify(annotation, null, 2),
  );
  const annotated = await rasterizeProofAnnotations(suite.browser, {
    ...annotation,
    image: frame.png,
  });
  await writeFile(path.join(suite.artifactDir, `${stage}-annotated.png`), annotated);
}

function expectPng(bytes: Buffer, size: number, color: number[]) {
  const decoded = photon.PhotonImage.new_from_byteslice(bytes);
  try {
    expect([decoded.get_width(), decoded.get_height()]).toEqual([size, size]);
    const center = (Math.floor(size / 2) * size + Math.floor(size / 2)) * 4;
    expect([...decoded.get_raw_pixels().slice(center, center + 4)]).toEqual([...color, 255]);
  } finally {
    decoded.free();
  }
}

async function publicPng(url: URL, size: number) {
  expect(url.origin).toBe(new URL(suite.server.baseUrl).origin);
  expect(url.pathname).toBe(`/app-icon-${size}.png`);
  expect(url.searchParams.get("v")).toMatch(/^[0-9a-f]{24}$/);
  const response = await fetch(url, { redirect: "error" });
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("image/png");
  const bytes = Buffer.from(await response.arrayBuffer());
  expectPng(bytes, size, [230, 140, 30]);
  await writeFile(path.join(suite.artifactDir, `served-app-icon-${size}.png`), bytes);
  return { path: url.pathname + url.search, sha256: hash(bytes), size };
}

suite.define(() => {
  it("serves public identity and restores it after a personal icon reset and reload", async () => {
    await suite.withPage(contextOptions, async ({ page }) => {
      const publicHtml = await fetch(suite.server.baseUrl, { redirect: "error" });
      expect(publicHtml.status).toBe(200);
      const initialHead = await page.evaluate(
        (html) => {
          const parsed = new DOMParser().parseFromString(html, "text/html");
          const href = (id: string) => parsed.getElementById(id)?.getAttribute("href");
          return {
            name: parsed.title,
            identity: parsed.documentElement.getAttribute("data-openclaw-app-identity"),
            manifest: href("openclaw-manifest"),
            favicon: href("openclaw-favicon-png"),
            apple: href("openclaw-apple-touch-icon"),
          };
        },
        await publicHtml.text(),
      );
      expect(initialHead.name).toBe(appIdentity.name);
      expect(initialHead.identity).toBe("true");
      expect(initialHead.manifest).toBe("/app-manifest.webmanifest");
      assert(initialHead.favicon && initialHead.apple);
      const manifestUrl = new URL(initialHead.manifest!, suite.server.baseUrl);
      const manifestResponse = await fetch(manifestUrl, { redirect: "error" });
      expect(manifestResponse.status).toBe(200);
      expect(manifestResponse.headers.get("content-type")).toContain("application/manifest+json");
      expect(manifestResponse.headers.get("cache-control")).toBe("no-cache");
      const manifest: Record<string, unknown> & { icons: Array<{ src: string }> } =
        await manifestResponse.json();
      expect(manifest).toMatchObject({
        id: "/",
        name: appIdentity.name,
        short_name: appIdentity.shortName,
        start_url: "/",
        scope: "/",
        display: "standalone",
        theme_color: appIdentity.themeColor,
        background_color: appIdentity.backgroundColor,
        icons: [
          {
            src: expect.stringMatching(/^\/app-icon-192\.png\?v=/),
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: expect.stringMatching(/^\/app-icon-512\.png\?v=/),
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
        ],
      });
      const icons = [];
      for (const [href, size] of [
        [initialHead.favicon, 32],
        [initialHead.apple, 180],
        [manifest.icons[0]!.src, 192],
        [manifest.icons[1]!.src, 512],
      ] as const) {
        icons.push(await publicPng(new URL(href, suite.server.baseUrl), size));
      }
      await writeFile(
        path.join(suite.artifactDir, "served-manifest.json"),
        JSON.stringify(manifest, null, 2),
      );

      await pairFixture(page, instance);
      await page.goto(new URL("settings/appearance", suite.server.baseUrl).href);
      await waitForControlUiGatewayReady(page);
      await assertServedUi(page, suite.server.baseUrl, packageRoot);
      expect(await page.title()).toContain(appIdentity.name);
      const section = page.locator("#settings-appearance-tab-icon");
      const defaults = section.getByRole("button", { name: "Default", exact: true });
      const agent = section.getByRole("button", { name: "Agent avatar", exact: true });
      const apple = page.locator("#openclaw-apple-touch-icon");
      const expectedApple = new URL(initialHead.apple, suite.server.baseUrl).href;
      const expectedFavicon = new URL(initialHead.favicon, suite.server.baseUrl).href;
      const appleHref = () => apple.evaluate((link: HTMLLinkElement) => link.href);
      const previewSources = () =>
        section
          .locator(".settings-tab-icon__previews img")
          .evaluateAll((images) => images.map((image) => (image as HTMLImageElement).src));
      const expectDefault = async () => {
        await expect.poll(() => defaults.getAttribute("aria-pressed")).toBe("true");
        await expect.poll(appleHref).toBe(expectedApple);
        await expect
          .poll(previewSources)
          .toEqual([expectedFavicon, expectedApple, expectedApple, expectedApple]);
        await expect
          .poll(() => defaults.locator("img").evaluate((img: HTMLImageElement) => img.src))
          .toBe(expectedFavicon);
      };
      await expectDefault();
      await capture(page, section, "after-initial-default");
      await agent.click();
      await expect.poll(() => agent.getAttribute("aria-pressed")).toBe("true");
      await expect.poll(appleHref).toMatch(/^data:image\/png;base64,/);
      await expect
        .poll(previewSources)
        .toEqual([
          expect.stringMatching(/^data:image\/png;base64,/),
          expect.stringMatching(/^data:image\/png;base64,/),
          expect.stringMatching(/^data:image\/png;base64,/),
          expect.stringMatching(/^data:image\/png;base64,/),
        ]);
      const personalApple = await appleHref();
      expectPng(Buffer.from(personalApple.split(",")[1]!, "base64"), 180, [30, 160, 100]);
      expect((await previewSources()).slice(1)).toEqual([
        personalApple,
        personalApple,
        personalApple,
      ]);
      await capture(page, section, "after-personal-avatar");
      await defaults.click();
      await expectDefault();
      await page.reload();
      await waitForControlUiGatewayReady(page);
      await assertServedUi(page, suite.server.baseUrl, packageRoot);
      await expectDefault();
      expect(await (await fetch(manifestUrl)).json()).toEqual(manifest);
      await capture(page, section, "after-reset-reload");
      await writeFile(
        path.join(attempt, "result.json"),
        JSON.stringify(
          {
            status: "PASS",
            sourceSha: input.sourceSha,
            build: input.build,
            archiveSha256: input.archiveSha256,
            packageRoot,
            artifactDir: suite.artifactDir,
            browserVersion: suite.browser.version(),
            contextOptions,
            appArtworkSha256: hash(appArtwork),
            agentArtworkSha256: hash(agentArtwork),
            icons,
            manifest,
            servedUi: "entry bytes match installed dist/control-ui",
            states: ["after-initial-default", "after-personal-avatar", "after-reset-reload"],
            screenshotReview: "pending",
            beforeComparison: "pending",
            installedPwaChrome: "not captured",
          },
          null,
          2,
        ),
        { flag: "wx" },
      );
    });
  }, 120_000);
});
