import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "@bb/text-utils-mutation",
    include: ["test/**/*.test.ts"],
    exclude: ["dist/**", "node_modules/**"],
  },
});
