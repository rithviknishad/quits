import { defineConfig, devices } from "@playwright/test";
import { env, ORIGIN, PORT } from "./e2e/server";

/** The built app on the real server. Only the model that reads photos is scripted (quits/readers/fake.py). */
export default defineConfig({
  testDir: "e2e",
  workers: 1, // the scripted reader's answers are one queue
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: ORIGIN, serviceWorkers: "block", locale: "en-IN", timezoneId: "Asia/Kolkata" },
  projects: [
    {
      name: "android",
      use: {
        ...devices["Pixel 7"],
        launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--enable-unsafe-swiftshader"] },
        permissions: ["camera", "clipboard-write", "clipboard-read"],
      },
    },
    // Safari's engine. It has no virtual passkeys and no fake camera, so those tests run on android only.
    { name: "iphone", use: { ...devices["iPhone 15"] } },
  ],
  webServer: {
    command: `rm -rf ${env.QUITS_DATA_DIR} && .venv/bin/python manage.py migrate -v0 && .venv/bin/uvicorn config.asgi:application --port ${PORT} --log-level warning`,
    cwd: "../backend",
    env,
    url: `${ORIGIN}/healthz`,
    reuseExistingServer: false,
  },
});
