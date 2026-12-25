import assert from "node:assert/strict";
import path from "node:path";
import { createUiE2eVitestConfig } from "__SOURCE_ROOT__/test/vitest/vitest.ui-e2e.config.ts";

const attempt = process.env.BRANDING_ATTEMPT_ROOT;
const spec = path.join(attempt, "branding-package.e2e.test.ts");
const inherited = createUiE2eVitestConfig(process.env, []);
const project = inherited.test.projects.find(
  (candidate) => candidate.test?.name === "ui-e2e-serial-standalone",
);
assert(project, "Canonical standalone E2E project is required");

export default {
  ...inherited,
  root: "__SOURCE_ROOT__",
  cacheDir: path.join(attempt, "vite-root"),
  test: {
    ...inherited.test,
    include: [spec],
    passWithNoTests: false,
    reporters: ["default", "json"],
    outputFile: path.join(attempt, "vitest.json"),
    projects: [
      {
        ...project,
        root: "__SOURCE_ROOT__",
        cacheDir: path.join(attempt, "vite-project"),
        test: {
          ...project.test,
          name: "branding-package",
          include: [spec],
          exclude: [],
          setupFiles: [],
          globalSetup: ["__SOURCE_ROOT__/test/vitest/vitest.ui-e2e.global-setup.ts"],
          passWithNoTests: false,
        },
      },
    ],
  },
};
