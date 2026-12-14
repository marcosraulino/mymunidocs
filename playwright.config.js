import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  fullyParallel: true,
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://localhost:8080",
    locale: "pt-BR",
  },
  webServer: {
    command: "npm run serve",
    url: "http://localhost:8080",
    reuseExistingServer: true,
  },
});
