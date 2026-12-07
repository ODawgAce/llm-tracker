import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // bin.ts uruchamia tylko runCli (testowane osobno), types.ts i index.ts nie mają logiki.
      exclude: ['src/bin.ts', 'src/types.ts', 'src/index.ts'],
      reporter: ['text', 'html', 'lcov', 'cobertura'],
      reportsDirectory: 'coverage',
      // Build kończy się błędem, gdy pokrycie spadnie poniżej tych progów.
      thresholds: {
        lines: 90,
        statements: 90,
        functions: 90,
        branches: 80,
      },
    },
  },
});
