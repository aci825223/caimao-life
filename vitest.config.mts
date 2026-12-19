import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Pure-logic unit tests never mount native views; alias react-native to a
      // tiny stub so token modules (Platform.select / StyleSheet.create) resolve.
      'react-native': fileURLToPath(new URL('./tests/mocks/react-native.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    clearMocks: true,
    restoreMocks: true,
  },
});
