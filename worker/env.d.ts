// Deployment vars and secrets supplied via wrangler.jsonc, .dev.vars, or secrets.
// Do not redeclare bindings already generated in worker-configuration.d.ts.

interface Env {
	CLOUDFLARE_ACCOUNT_ID?: string
	REALTIMEKIT_APP_ID?: string
	OWNER_EMAIL?: string
	R2_ACCESS_KEY_ID?: string
	R2_SECRET_ACCESS_KEY?: string
	ACCESS_TEAM_DOMAIN?: string
	ACCESS_AUD?: string
	OWNER_BOOTSTRAP_SECRET?: string
	API_TOKEN?: string
	HANDOFF_PUBLIC_KEY?: string
	BRAND_LOGO_URL?: string
	BRAND_ACCENT?: string
	BRAND_INK?: string
	BRAND_HEADING?: string
	BRAND_PARENT_NAME?: string
	BRAND_PARENT_URL?: string
}

declare namespace Cloudflare {
	interface Env {
		CLOUDFLARE_ACCOUNT_ID?: string
		REALTIMEKIT_APP_ID?: string
		OWNER_EMAIL?: string
		R2_ACCESS_KEY_ID?: string
		R2_SECRET_ACCESS_KEY?: string
		ACCESS_TEAM_DOMAIN?: string
		ACCESS_AUD?: string
		OWNER_BOOTSTRAP_SECRET?: string
		API_TOKEN?: string
		HANDOFF_PUBLIC_KEY?: string
		BRAND_LOGO_URL?: string
		BRAND_ACCENT?: string
		BRAND_INK?: string
		BRAND_HEADING?: string
		BRAND_PARENT_NAME?: string
		BRAND_PARENT_URL?: string
	}
}
