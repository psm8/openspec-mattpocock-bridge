import { defineConfig } from "vitest/config";

export default defineConfig({
  // The archive tests drive real git; on Windows each git call can take 100 ms or more.
  test: { include: ["test/unit/**/*.test.ts"], testTimeout: 30_000 },
});
