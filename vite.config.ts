import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** Lists the hashed bundles so the service worker can cache them all at once. */
const assetList = (): Plugin => ({
  name: 'asset-list',
  apply: 'build',
  generateBundle(_, bundle) {
    const files = Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `/${f}`)
    this.emitFile({ type: 'asset', fileName: 'asset-list.json', source: JSON.stringify(files) })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), assetList()],
})
