import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: './wrangler.jsonc' },
			miniflare: {
				bindings: {
					CLOUDFLARE_ACCOUNT_ID: '00000000000000000000000000000000',
					REALTIMEKIT_APP_ID: '00000000-0000-4000-8000-000000000000',
					OWNER_EMAIL: 'owner@example.test',
					ACCESS_TEAM_DOMAIN: 'example.cloudflareaccess.com',
					ACCESS_AUD: 'test-access-aud',
					SESSION_SECRET: 'test-session-secret-with-at-least-32-characters',
					REALTIMEKIT_API_TOKEN: 'test-realtimekit-token',
					R2_ACCESS_KEY_ID: 'test-r2-key',
					R2_SECRET_ACCESS_KEY: 'test-r2-secret',
				},
			},
		}),
	],
	test: { include: ['worker/**/*.test.ts', 'src/**/*.test.ts'] },
})
