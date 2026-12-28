import { defineConfig } from "@playwright/test";
// Own port, never reused: 5173 is Vite's default, and tests would silently run against whatever other project is open there.
const port = Number(process.env.E2E_PORT ?? 5187); const url = `http://localhost:${port}`;
export default defineConfig({
  testDir: "tests/e2e", timeout: 30000, workers: 2, reporter: "list",
  use: { baseURL: url },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }, { name: "firefox", use: { browserName: "firefox" } }, { name: "webkit", use: { browserName: "webkit" } }],
  webServer: { command: `pnpm --filter @dev-usma-07/playground exec vite --port ${port} --strictPort`, url, reuseExistingServer: false, timeout: 60000 },
});
