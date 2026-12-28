import { defineConfig, devices } from "@playwright/test";

// iPhone 16 Pro size. WebKit is Safari's engine, though not the same as Safari on an iPhone,
// so Home Screen behavior and voice still need checking on the phone itself.
const iphone = {
  viewport: { width: 402, height: 874 },
  deviceScaleFactor: 3,
  hasTouch: true,
  isMobile: true,
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: "list",
  use: { baseURL: "http://localhost:4174" },
  webServer: {
    command: "npm run demo -- --port 4174 --strictPort",
    url: "http://localhost:4174",
    reuseExistingServer: true,
  },
  projects: [
    { name: "webkit", use: { ...devices["iPhone 15 Pro"], ...iphone } },
    { name: "chromium", use: { ...devices["Pixel 7"], ...iphone } },
  ],
});
