import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // The downloaded golden repos carry their own tests; they are data here, not ours to run.
    exclude: [...configDefaults.exclude, '.golden-repos/**'],
  },
});
