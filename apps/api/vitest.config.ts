import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Los suites de integración comparten la base y manipulan el trigger
    // append-only (capturar/dropear/restaurar). Correr archivos en serie
    // evita que dos workers compitan por el mismo trigger.
    fileParallelism: false,
  },
});
