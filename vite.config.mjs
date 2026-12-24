import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig(({ mode }) => {
  const pagesPath = process.env.NESTORY_PAGES_BASE ?? "/nestory";
  const normalized = pagesPath.replace(/^\/+|\/+$/g, "");
  return {
    plugins: [vue()],
    base: mode === "pages" && normalized ? "/" + normalized + "/" : "/",
  };
});