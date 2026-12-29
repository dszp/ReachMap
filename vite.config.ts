import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Builds the browser app. tools/build-client.ts runs this and puts the result inside the Worker.
export default defineConfig({
  plugins: [
    tanstackRouter({
      target: 'react', routesDirectory: './src/web/routes', generatedRouteTree: './src/web/routeTree.gen.ts', addExtensions: true, quoteStyle: 'single', semicolons: true,
      // One file, so that every page opens after a sign-in has ended, without a network, and after a new version was deployed.
      autoCodeSplitting: false, disableLogging: true,
    }),
    react(),
    tailwindcss(),
  ],
  resolve: { alias: { '@': resolve(import.meta.dirname, 'src/web') } },
  build: {
    target: 'es2024',
    // Vite would add an inline script, which the content security policy blocks.
    modulePreload: false,
    // Kilobytes, for the one script. test/tools/build-client.test.ts limits its size as it is sent.
    chunkSizeWarningLimit: 1500,
    // A package of React Flow has a directive for the React compiler, which isn't used here. Bundling drops it.
    rolldownOptions: { checks: { moduleLevelDirective: false } },
  },
});
