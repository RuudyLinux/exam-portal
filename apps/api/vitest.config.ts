import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';

export default defineConfig({
  // esbuild, which Vitest uses by default, silently drops emitDecoratorMetadata.
  // Without it Nest cannot read constructor parameter types and every injected
  // dependency resolves as undefined. SWC emits the metadata correctly.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
