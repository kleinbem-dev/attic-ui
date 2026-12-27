# Architecture

`attic-ui` is a pure static SvelteKit 5 SPA (`ssr = false`, `prerender = true`, `@sveltejs/adapter-static`) for inspecting Attic and Nix HTTP binary caches directly from the browser.

## Module Boundaries

| Layer | Path | Responsibility |
|---|---|---|
| Protocol & config core | `src/lib/attic-api.ts`, `src/lib/attic/`, `src/lib/types.ts` | Thin barrel over pure submodules (`src/lib/attic/url.ts`, `protocol.ts`, `storage.ts`, `snippets.ts`, `config.ts`) for Nix/Attic protocol parsing (`nix-cache-info`, `.narinfo`), URL/scheme allowlisting, origin-scoped bearer-token storage (`attic-tokens`), client snippet generation (`buildClientSnippets`), and runtime `./config.json` loading. Must remain free of Svelte runtime imports so `test/attic-api.test.ts` runs directly under `node --test`. |
| Clipboard helper | `src/lib/clipboard.svelte.ts` | Shared Svelte 5 runes helper (`ClipboardFeedback`) managing copy confirmation/failure state and timer cleanup. |
| Presentational components | `src/lib/components/Header.svelte`, `src/lib/components/CacheTelemetry.svelte`, `src/lib/components/NarinfoInspector.svelte`, `src/lib/components/ClientConfig.svelte` | Stateless or locally-scoped Svelte 5 components driven by explicit callback props and `@kleinbem/web-config` semantic theme tokens (`bg-accent-soft` + `text-accent-soft-fg` for tinted badges/tabs/links; `bg-accent` + `text-accent-fg` for primary buttons). |
| State coordinator | `src/routes/+layout.svelte`, `src/routes/+page.svelte` | Top-level SPA state, preset switching, `AbortController` request cancellation, and `CommandPalette` actions. |
| Packaging | `package.nix`, `flake.nix` | Pure `nixpkgs`-ready `buildNpmPackage` derivation installing static SPA output directly into `$out/` with `nix flake check` smoke verification. |

## Key Invariants

- **Fleet-agnostic defaults**: Never hardcode private IPs, internal domains, or signing keys in `src/`. Operator defaults belong in runtime `./config.json`.
- **Token & URL safety**: Bearer tokens must never be sent over non-loopback `http://` or carried across origins when the endpoint changes. All rendered `href` targets must pass `http:` / `https:` allowlisting.
- **No Svelte imports in protocol core**: `src/lib/attic-api.ts` and `src/lib/types.ts` stay pure TypeScript for hermetic `node --test` execution.
- **Nix purity**: Keep `package.nix` free of IFD (`importNpmLock`) and eval-time `fetchGit`; update `npmDepsHash` whenever `package-lock.json` changes.
