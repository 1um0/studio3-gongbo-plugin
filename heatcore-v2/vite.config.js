import { defineConfig } from "vite";

// 两个页面：home.html 首页，index.html 配置沙盘
export default defineConfig({
  build: {
    chunkSizeWarningLimit: 2000,
    rollupOptions: { input: { home: "home.html", index: "index.html" } }
  }
});
