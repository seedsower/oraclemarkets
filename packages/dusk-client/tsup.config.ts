import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["cjs"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "node22",
  // Dependencies stay external; @omnipair/dusk-sdk is loaded lazily (see src/sdk.ts).
});
