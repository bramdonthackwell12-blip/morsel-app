import { defineConfig } from "@playwright/test";

// Takes the pictures in docs/media from the demo: npm run media
export default defineConfig({
  testDir: ".",
  testMatch: "*.media.ts",
  fullyParallel: true,
  reporter: "line",
  timeout: 20_000,
  use: {
    baseURL: "http://localhost:4175",
    viewport: { width: 402, height: 874 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    actionTimeout: 5000,
    timezoneId: "America/New_York",
    locale: "en-US",
  },
  webServer: {
    command: "npm run demo -- --port 4175 --strictPort",
    cwd: "..",
    url: "http://localhost:4175",
    reuseExistingServer: true,
  },
});
