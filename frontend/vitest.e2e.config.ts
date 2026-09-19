import { defineConfig } from 'vitest/config'

// Pruebas de integración contra la API FastAPI en ejecución.
// E2E_BACKEND_URL indica dónde está (por defecto http://127.0.0.1:8000).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.e2e.test.ts'],
    testTimeout: 30_000,
  },
})
