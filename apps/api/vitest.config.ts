import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';

import { resolve } from 'node:path';

export default defineConfig({
  // Tests run against shared's TypeScript source, so they never depend on a stale build.
  resolve: {
    alias: {
      '@exam/shared': resolve(__dirname, '../../packages/shared/src/index.ts'),
    },
  },
  // esbuild, which Vitest uses by default, silently drops emitDecoratorMetadata.
  // Without it Nest cannot read constructor parameter types and every injected
  // dependency resolves as undefined. SWC emits the metadata correctly.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    // The integration suites share one live database, so files run one at a time.
    fileParallelism: false,
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
