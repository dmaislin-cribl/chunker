import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// e2e/ holds the Playwright UI tests (npm run test:ui), not vitest's.
export default mergeConfig(viteConfig, defineConfig({ test: { setupFiles: ['tests/setup.ts'], exclude: [...configDefaults.exclude, 'e2e/**'] } }));
