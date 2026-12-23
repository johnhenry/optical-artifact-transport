import { configDefaults, defineConfig } from 'vitest/config';

const DOM_TESTS = 'packages/{sender,receiver,ui}/test/**/*.test.ts';

export default defineConfig({
  test: {
    // Vitest 4 removed environmentMatchGlobs; packages that need a DOM are a
    // separate project.
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['packages/**/test/**/*.test.ts', 'scripts/**/*.test.ts'],
          exclude: [...configDefaults.exclude, DOM_TESTS]
        }
      },
      {
        extends: true,
        test: { name: 'dom', environment: 'happy-dom', include: [DOM_TESTS] }
      }
    ]
  }
});
