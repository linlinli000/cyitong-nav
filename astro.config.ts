import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import astroIcon from 'astro-icon';
import { buildIconHashes } from './src/lib/icon-hashes';

export default defineConfig({
  site: 'https://nav.cyitong.top',
  integrations: [
    astroIcon(),
  ],
  vite: {
    plugins: [tailwindcss()],
    define: { __ICON_HASHES__: JSON.stringify(buildIconHashes()) },
  },
});
