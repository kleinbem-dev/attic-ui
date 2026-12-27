import type { CachePreset, RuntimeConfig, SamplePath } from '../types.ts';
import { withTimeout } from './protocol.ts';
import type { StorageLike } from './storage.ts';
import {
	HTML_PREFIX_RE,
	NIX_HASH_RE,
	PUBLIC_NIXOS_CACHE,
	PUBLIC_NIXOS_KEY,
	defaultBaseOrigin,
	extractStoreHash,
	isLoopbackHost,
	isPublicNixCache,
	ownString,
	parseEndpointUrl,
	resolveEndpoint
} from './url.ts';

/**
 * Sanitizes an untrusted JSON payload into a strongly typed RuntimeConfig.
 */
export function parseRuntimeConfig(raw: unknown, baseOrigin?: string): RuntimeConfig {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
	const obj = raw as Record<string, unknown>;
	const cfg: RuntimeConfig = {};

	if (typeof obj.subtitle === 'string' && obj.subtitle.trim()) cfg.subtitle = obj.subtitle.trim();
	if (typeof obj.footer === 'string' && obj.footer.trim()) cfg.footer = obj.footer.trim();
	if (typeof obj.defaultEndpoint === 'string' && resolveEndpoint(obj.defaultEndpoint, baseOrigin)) {
		cfg.defaultEndpoint = resolveEndpoint(obj.defaultEndpoint, baseOrigin);
	}
	if (typeof obj.defaultCache === 'string') cfg.defaultCache = obj.defaultCache.trim();
	if (typeof obj.upstreamFallback === 'boolean') cfg.upstreamFallback = obj.upstreamFallback;

	if (obj.publicKeys && typeof obj.publicKeys === 'object' && !Array.isArray(obj.publicKeys)) {
		const keys: Record<string, string> = {};
		for (const [k, v] of Object.entries(obj.publicKeys)) {
			if (typeof v === 'string' && v.trim()) keys[k] = v.trim();
		}
		if (Object.keys(keys).length > 0) cfg.publicKeys = keys;
	}

	if (Array.isArray(obj.presets)) {
		const presets: CachePreset[] = [];
		for (const item of obj.presets) {
			if (!item || typeof item !== 'object') continue;
			const p = item as Record<string, unknown>;
			const ep = typeof p.endpoint === 'string' ? resolveEndpoint(p.endpoint, baseOrigin) : '';
			if (!ep) continue;
			const label = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : ep;
			const cacheName = typeof p.cacheName === 'string' ? p.cacheName.trim() : '';
			presets.push({ label, endpoint: ep, cacheName });
		}
		if (presets.length > 0) cfg.presets = presets;
	}

	if (Array.isArray(obj.samples)) {
		const samples: SamplePath[] = [];
		for (const item of obj.samples) {
			if (!item || typeof item !== 'object') continue;
			const s = item as Record<string, unknown>;
			const hash = typeof s.hash === 'string' ? extractStoreHash(s.hash) : '';
			const name = typeof s.name === 'string' ? s.name.trim() : '';
			if (!hash || !name || !NIX_HASH_RE.test(hash)) continue;
			samples.push({
				name,
				hash,
				description: typeof s.description === 'string' ? s.description.trim() : undefined,
				group: typeof s.group === 'string' && s.group.trim() ? s.group.trim() : undefined
			});
		}
		if (samples.length > 0) cfg.samples = samples;
	}

	if (obj.specs && typeof obj.specs === 'object' && !Array.isArray(obj.specs)) {
		const specs: Record<string, string> = {};
		for (const [k, v] of Object.entries(obj.specs)) {
			if (typeof v === 'string' && v.trim()) specs[k] = v.trim();
		}
		if (Object.keys(specs).length > 0) cfg.specs = specs;
	}

	return cfg;
}

/**
 * Loads optional runtime operator configuration from ./config.json.
 * Silently returns {} when absent (404) or when an SPA HTML fallback is returned.
 */
export async function loadRuntimeConfig(signal?: AbortSignal): Promise<RuntimeConfig> {
	try {
		const res = await fetch('./config.json', {
			cache: 'no-cache',
			signal: withTimeout(1500, signal)
		});
		if (!res.ok) return {};
		const text = await res.text();
		if (!text.trim() || HTML_PREFIX_RE.test(text)) return {};
		return parseRuntimeConfig(JSON.parse(text));
	} catch {
		return {};
	}
}

/**
 * Builds deduplicated endpoint presets from runtime config, hosting origin, and cache.nixos.org.
 */
export function buildPresets(
	runtimeConfig: RuntimeConfig,
	locationOrigin = defaultBaseOrigin()
): CachePreset[] {
	const list: CachePreset[] = [];
	const seen = new Set<string>();
	for (const p of runtimeConfig.presets ?? []) {
		const key = `${p.endpoint}::${p.cacheName}`;
		if (seen.has(key)) continue;
		seen.add(key);
		list.push(p);
	}

	const originUrl = locationOrigin ? parseEndpointUrl(locationOrigin) : null;
	if (originUrl && !isLoopbackHost(originUrl.hostname) && !isPublicNixCache(originUrl.origin)) {
		const cacheName = runtimeConfig.defaultCache ?? 'main';
		const key = `${originUrl.origin}::${cacheName}`;
		if (!seen.has(key) && !list.some((p) => p.endpoint === originUrl.origin)) {
			list.push({ label: originUrl.hostname, endpoint: originUrl.origin, cacheName });
			seen.add(key);
		}
	}

	if (!list.some((p) => isPublicNixCache(p.endpoint))) {
		list.push({ label: 'cache.nixos.org', endpoint: PUBLIC_NIXOS_CACHE, cacheName: '' });
	}
	return list;
}

/**
 * Resolves the initial cache endpoint and cache name across URL params, storage, config, and origin.
 */
export function resolveInitialTarget(
	params: URLSearchParams,
	storage: Pick<StorageLike, 'getItem'>,
	runtimeConfig: RuntimeConfig,
	locationOrigin = defaultBaseOrigin()
): { endpoint: string; cacheName: string } {
	const presets = buildPresets(runtimeConfig, locationOrigin);
	const urlCache = params.get('cache');
	const urlPreset = params.get('preset')?.trim();
	if (urlPreset) {
		const matched = presets.find(
			(p) =>
				p.label === urlPreset ||
				parseEndpointUrl(p.endpoint, locationOrigin)?.hostname === urlPreset
		);
		if (matched) {
			return {
				endpoint: matched.endpoint,
				cacheName: urlCache ?? matched.cacheName
			};
		}
	}

	const urlEndpoint = params.get('endpoint');
	if (urlEndpoint) {
		const resolved = resolveEndpoint(urlEndpoint, locationOrigin);
		if (resolved) {
			return {
				endpoint: resolved,
				cacheName: urlCache ?? (isPublicNixCache(resolved) ? '' : (runtimeConfig.defaultCache ?? ''))
			};
		}
	}

	try {
		const savedEndpoint = storage.getItem('attic-endpoint');
		if (savedEndpoint) {
			const resolved = resolveEndpoint(savedEndpoint, locationOrigin);
			if (resolved) {
				const savedCache = storage.getItem('attic-cache');
				return {
					endpoint: resolved,
					cacheName: urlCache ?? savedCache ?? ''
				};
			}
		}
	} catch {
		// Ignore storage read failures.
	}

	if (runtimeConfig.defaultEndpoint) {
		return {
			endpoint: runtimeConfig.defaultEndpoint,
			cacheName:
				urlCache ??
				(isPublicNixCache(runtimeConfig.defaultEndpoint) ? '' : (runtimeConfig.defaultCache ?? ''))
		};
	}

	const originUrl = locationOrigin ? parseEndpointUrl(locationOrigin) : null;
	if (originUrl && !isLoopbackHost(originUrl.hostname)) {
		return {
			endpoint: originUrl.origin,
			cacheName:
				urlCache ?? (isPublicNixCache(originUrl.origin) ? '' : (runtimeConfig.defaultCache ?? 'main'))
		};
	}

	return {
		endpoint: PUBLIC_NIXOS_CACHE,
		cacheName: urlCache ?? ''
	};
}

/**
 * Resolves a public signing key for the active endpoint/cache from runtime config or cache.nixos.org.
 */
export function resolvePublicKey(
	endpoint: string,
	cacheName: string,
	publicKeys?: Record<string, string>
): string | null {
	if (isPublicNixCache(endpoint)) return PUBLIC_NIXOS_KEY;
	if (!publicKeys) return null;
	const cleanEp = resolveEndpoint(endpoint);
	const cleanCache = cacheName.trim();
	const fullUrl = cleanEp && cleanCache ? `${cleanEp}/${cleanCache}` : cleanEp;
	return (
		(fullUrl ? ownString(publicKeys, fullUrl) : undefined) ??
		(cleanCache ? ownString(publicKeys, cleanCache) : undefined) ??
		(cleanEp ? ownString(publicKeys, cleanEp) : undefined) ??
		ownString(publicKeys, '*') ??
		null
	);
}
