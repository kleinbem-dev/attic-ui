import type { BreadcrumbItem, SamplePath } from '../types.ts';

export const PUBLIC_NIXOS_CACHE = 'https://cache.nixos.org';
export const PUBLIC_NIXOS_KEY =
	'cache.nixos.org-1:6NCHdD59X431o0gWypbMrAURkbJ16ZPMQFGspcDShjY=';

// Leaf packages outside stdenv/fetchFromGitHub/nodejs so Nix FOD and allowedReferences = [] stay clean.
export const DEFAULT_UPSTREAM_SAMPLES: SamplePath[] = [
	{ name: 'hello-2.12.3', hash: 'sd779x86bjaqxj2lzh2jsir4h0zjz6d1', group: 'Upstream' },
	{ name: 'ripgrep-15.2.0', hash: 'whbrk657qmih065xal60m4khwf6cb9pj', group: 'Upstream' },
	{ name: 'fd-10.5.1', hash: 'p7m1rnj0fm1nm9hwwj9vrgy3fc7grgg2', group: 'Upstream' }
];

export const HTML_PREFIX_RE = /^\s*<(!doctype|html)\b/i;
export const NIX_HASH_RE = /^[0-9a-df-np-sv-z]{32}$/i;

export function defaultBaseOrigin(): string | undefined {
	return typeof window !== 'undefined' && window.location?.origin
		? window.location.origin
		: undefined;
}

export function ownString(record: Record<string, string>, key: string): string | undefined {
	return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/**
 * Parses an endpoint URL, allowing only http:, https:, or same-origin relative paths (/...).
 * Rejects protocol-relative (//..., /\...) and non-HTTP schemes (javascript:, data:, etc.).
 */
export function parseEndpointUrl(endpoint: string, baseOrigin = defaultBaseOrigin()): URL | null {
	const trimmed = endpoint.trim();
	if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return null;

	try {
		if (trimmed.startsWith('/')) {
			if (!baseOrigin) return null;
			const base = new URL(baseOrigin);
			const parsed = new URL(trimmed, base);
			if (parsed.origin !== base.origin || parsed.pathname.startsWith('//')) return null;
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
			return parsed;
		}
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
}

export function isLoopbackHost(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function endpointOrigin(endpoint: string, baseOrigin = defaultBaseOrigin()): string {
	return parseEndpointUrl(endpoint, baseOrigin)?.origin ?? '';
}

/**
 * Normalizes a valid HTTP(S) or relative endpoint URL, stripping trailing slashes.
 * Returns '' if the endpoint is empty or uses a disallowed scheme.
 */
export function resolveEndpoint(endpoint: string, baseOrigin = defaultBaseOrigin()): string {
	const trimmed = endpoint.trim();
	const parsed = parseEndpointUrl(trimmed, baseOrigin);
	if (!parsed) return '';
	const stripped = (trimmed.startsWith('/') ? trimmed : parsed.href).replace(/\/+$/, '');
	return stripped || parsed.origin;
}

/**
 * Derives the Nix store directory from a full store path (e.g. `/nix/store/abc-foo` -> `/nix/store`),
 * falling back to the provided directory when no path is available.
 */
export function storeDirFromPath(storePath: string | undefined, fallback = '/nix/store'): string {
	if (storePath) {
		const lastSlash = storePath.lastIndexOf('/');
		if (lastSlash > 0) return storePath.slice(0, lastSlash);
	}
	return fallback.replace(/\/+$/, '') || '/nix/store';
}

/**
 * Returns true when the endpoint points to the official public NixOS binary cache.
 */
export function isPublicNixCache(endpoint: string): boolean {
	return parseEndpointUrl(endpoint)?.hostname === 'cache.nixos.org';
}

export function buildCacheBaseUrl(endpoint: string, cacheName: string): string {
	const base = resolveEndpoint(endpoint);
	if (!base) return '';
	const trimmedCache = cacheName.trim();
	if (!trimmedCache || isPublicNixCache(endpoint)) {
		return base;
	}
	return `${base}/${encodeURIComponent(trimmedCache)}`;
}

/**
 * Formats a byte count using binary IEC units (B through PiB).
 */
export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
	const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
	const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
	const size = bytes / 1024 ** i;
	return `${size.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

/**
 * Extracts the 32-character Nix base32 hash from a store path or bare hash prefix.
 */
export function extractStoreHash(input: string): string {
	const trimmed = input.trim();
	const match =
		trimmed.match(/\/nix\/store\/([0-9a-df-np-sv-z]{32})(?:$|[-/.])/i) ||
		trimmed.match(/^([0-9a-df-np-sv-z]{32})(?:$|-)/i);
	return match ? match[1].toLowerCase() : '';
}

export function getNarinfoUrl(endpoint: string, cacheName: string, hashOrPath: string): string {
	const cleanHash = extractStoreHash(hashOrPath);
	const cacheBase = buildCacheBaseUrl(endpoint, cacheName);
	if (!cleanHash || !cacheBase) return '';
	return `${cacheBase}/${cleanHash}.narinfo`;
}

export function getNarDownloadUrl(endpoint: string, cacheName: string, narUrl: string): string {
	const trimmedNar = narUrl.trim();
	if (!trimmedNar || trimmedNar.startsWith('//') || trimmedNar.startsWith('/\\')) return '';

	if (/^[a-z][a-z0-9+.-]*:/i.test(trimmedNar)) {
		try {
			const parsed = new URL(trimmedNar);
			return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : '';
		} catch {
			return '';
		}
	}

	const cacheBase = buildCacheBaseUrl(endpoint, cacheName);
	if (!cacheBase) return '';
	return `${cacheBase}/${trimmedNar.replace(/^\/+/, '')}`;
}

/**
 * Appends or rewinds an inspected Nix store path in the closure breadcrumb trail.
 */
export function updateBreadcrumbTrail(
	trail: BreadcrumbItem[],
	storePath: string,
	maxItems = 12
): BreadcrumbItem[] {
	const hash = extractStoreHash(storePath);
	if (!hash) return trail;

	const existingIdx = trail.findIndex((item) => item.hash === hash);
	if (existingIdx !== -1) {
		return trail.slice(0, existingIdx + 1);
	}

	const baseName = storePath.split('/').pop() ?? '';
	const dashIdx = baseName.indexOf('-');
	const label =
		dashIdx !== -1 && dashIdx < baseName.length - 1 ? baseName.slice(dashIdx + 1) : hash.slice(0, 8);
	return [...trail, { hash, label }].slice(-maxItems);
}
