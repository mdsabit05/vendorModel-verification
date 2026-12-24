import { defineConfig } from "vitest/config";
import { resolve } from "node:path";
const r = (p: string) => resolve(__dirname, p);
export default defineConfig({
  resolve: {
    alias: {
      "@vv/engine": r("engine/src/index.ts"),
      "@vv/validators": r("packages/validators/src/index.ts"),
      "@vv/shared-types": r("packages/shared-types/src/index.ts"),
    },
  },
  test: { include: ["tests/**/*.test.ts"], testTimeout: 30000 },
});
