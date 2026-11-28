import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const wranglerConfig = process.env.WRANGLER_CONFIG?.trim()

export default defineConfig({
	plugins: [
		react(),
		tailwindcss(),
		cloudflare(wranglerConfig ? { configPath: wranglerConfig } : undefined),
	],
	// RealtimeKit's SDK is one large chunk, loaded only on the meeting page.
	build: { chunkSizeWarningLimit: 3000 },
})
