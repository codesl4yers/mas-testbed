/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// La interfaz se sirve como estático en su propio dominio (Coolify) y habla con
// la API del agente en otro dominio: ver VITE_ENDPOINT_AGENTE y CORS_ORIGINS.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // La prueba contra el backend vivo solo corre con `npm run test:e2e`.
    exclude: ['src/**/*.e2e.test.{ts,tsx}'],
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
  },
})
