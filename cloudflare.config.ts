import { bindings, defineConfig, triggers } from "cf/config";

export default defineConfig({
	worker: {
		name: "ctf-weekly-jp",
		compatibilityDate: "2026-08-01",
		entrypoint: "src/index.ts",
		// Monday 00:00 UTC = Monday 09:00 JST
		triggers: [
			triggers.scheduled({
				schedule: "0 0 * * 1",
			}),
		],
		// Workers Logs: required by `cf observability tail`, and keeps the
		// weekly cron's console.error output queryable after the fact.
		observability: {
			logs: { enabled: true },
		},
		env: {
			AI_BASE_URL: bindings.text("https://generativelanguage.googleapis.com/v1beta/openai/"),
			// Pinned on purpose, never an alias such as gemini-flash-lite-latest: max_tokens
			// is hardcoded to 700 in src/ai.ts and on Gemini that budget covers thought
			// tokens too, so only a model that thinks at the "minimal" level fits. An alias
			// can roll onto one that does not. See ADR-0006.
			AI_MODEL: bindings.text("gemini-3.5-flash-lite"),
			CTFTIME_USER_AGENT: bindings.text("ctf-weekly-jp/1.0 (+https://github.com/LITl-l/ctf-weekly-jp)"),
			// Runtime config overrides written by /ctf config set.
			// Create with: cf kv namespaces create --title CONFIG
			CONFIG: bindings.kv({
				id: "REPLACE_WITH_YOUR_KV_NAMESPACE_ID",
			}),
			// Required secrets: cf refuses to deploy while these are unset.
			// AI_API_KEY is deliberately absent: without it the digest falls back to
			// rule-based verdicts, so it stays optional.
			DISCORD_WEBHOOK_URL: bindings.secret(),
			DISCORD_PUBLIC_KEY: bindings.secret(),
		},
	},
});
