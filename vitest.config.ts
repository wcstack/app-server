import { defineConfig } from "vitest/config";

export default defineConfig({
  // (the platform's own module: a stand-in over node:sqlite)
  resolve: { alias: { "cloudflare:workers": new URL("./__tests__/workers.ts", import.meta.url).pathname } },
  test: {
    include: ["__tests__/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // the page's script and what starts processes are run by e2e/
      exclude: ["src/client.ts", "src/cli.ts", "src/serve.ts", "src/hosts/bun.ts", "src/hosts/deno.ts", "src/hosts/node.ts", "src/harden.ts", "src/hardened.ts", "src/exports.ts"],
      thresholds: { statements: 95, branches: 90, functions: 93, lines: 95 },
    },
  },
});
