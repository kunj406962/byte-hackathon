import { defineConfig } from "vite"

/** Bundles a TypeScript entry with its dependencies for Node. */
export default defineConfig({
  ssr: { noExternal: true },
  build: { minify: false, emptyOutDir: true },
})
