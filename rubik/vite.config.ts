import { defineConfig } from 'vite';

/**
 * GitHub Pages 的项目站点位于 `/<repo>/`，而开发服务器与本地预览位于根路径。
 * 工作流会设置 GITHUB_PAGES，使同一份配置同时服务两种场景，
 * 而无需把仓库名写死在文档里。
 */
const forPages = process.env.GITHUB_PAGES === 'true';

export default defineConfig({
  base: forPages ? '/CGProject2/' : '/',
  build: {
    // three.js 压缩后约 500 kB；把它拆成独立 chunk 可以让应用包保持较小，
    // 并在应用代码变更时继续复用已缓存的第三方库文件。
    rollupOptions: {
      output: {
        // Rolldown 只接受函数形式：包名映射表会在构建时被拒绝。
        manualChunks(id: string) {
          return id.includes('node_modules/three') ? 'three' : undefined;
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
});
