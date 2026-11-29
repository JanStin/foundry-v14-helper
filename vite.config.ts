import { defineConfig } from "vite";

export default defineConfig({
  build: {
    target: "es2022",
    outDir: "scripts",
    emptyOutDir: false,
    lib: { entry: "src/main.ts", formats: ["es"], fileName: () => "module.js" },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
