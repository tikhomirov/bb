import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "@bb/fuzzy-match-mutation",
    include: ["test/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
  },
});
