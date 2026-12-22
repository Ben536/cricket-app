import { defineConfig } from 'vite'

// npm run game:build -> game/dist. three comes from a CDN (see the import map).
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  build: {
    minify: false, modulePreload: false, emptyOutDir: true,
    rollupOptions: { external: ['three'], output: { entryFileNames: 'game.js', assetFileNames: '[name][extname]' } },
  },
})
