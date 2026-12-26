import { resolve } from 'node:path';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    conditions: ['@slotbench/source', ...defaultClientConditions],
  },
  build: {
    rolldownOptions: {
      input: ['index.html', 'renderer.html', 'scene.html'].map(file => resolve(import.meta.dirname, file)),
    },
  },
});
