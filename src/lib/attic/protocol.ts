import type { CacheInfo, NarInfo } from '../types.ts';
import {
	HTML_PREFIX_RE,
	buildCacheBaseUrl,
	defaultBaseOrigin,
	extractStoreHash,
	getNarinfoUrl,
	isLoopbackHost,
	isPublicNixCache,
	parseEndpointUrl
} from './url.ts';

const WITHHELD_MSG = 'Token not sent over plain HTTP: use an https:// endpoint';

function parseUint(raw: string | undefined, fallback = 0): number {
	return raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : fallback;
}

export function withTimeout(timeoutMs: number, signal?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function formatFetchError(err: unknown, fallback: string): string {
	const isCors =
		typeof window !== 'undefined' &&
		err instanceof TypeError &&
		err.message.toLowerCase().includes('fetch');
	if (isCors) {
		return 'Network or CORS error. Verify cache reachability and CORS headers.';
	}
	return err instanceof Error ? err.message : fallback;
}

/**
 * True when a bearer token is set but would travel over plain HTTP to a non-loopback host.
 */
export function tokenWithheld(
	endpoint: string,
	token?: string,
	baseOrigin = defaultBaseOrigin()
): boolean {
	if (!token?.trim() || isPublicNixCache(endpoint)) return false;
	const parsed = parseEndpointUrl(endpoint, baseOrigin);
	if (!parsed) return true;
	return parsed.protocol !== 'https:' && !isLoopbackHost(parsed.hostname);
}

function authHeaders(
	endpoint: string,
	token?: string,
	baseOrigin = defaultBaseOrigin()
): HeadersInit {
	const trimmed = token?.trim();
	if (!trimmed || isPublicNixCache(endpoint) || tokenWithheld(endpoint, trimmed, baseOrigin)) {
		return {};
	}
	return { Authorization: `Bearer ${trimmed}` };
}

/**
 * Parses raw Nix nix-cache-info text. Returns null on HTML fallbacks or unrecognized bodies.
 */
export function parseCacheInfo(raw: string): CacheInfo | null {
	if (!raw || HTML_PREFIX_RE.test(raw)) return null;

	const info: CacheInfo = {
		storeDir: '/nix/store',
		wantMassQuery: 0,
		priority: 40
	};
	let recognized = false;

	for (const line of raw.split(/\r?\n/)) {
		const colonIdx = line.indexOf(':');
		if (colonIdx === -1) continue;
		const key = line.slice(0, colonIdx).trim();
		const val = line.slice(colonIdx + 1).trim();
		if (key === 'StoreDir' && val.startsWith('/')) {
			info.storeDir = val;
			recognized = true;
		} else if (key === 'WantMassQuery' && /^\d+$/.test(val)) {
			info.wantMassQuery = Number(val);
			recognized = true;
		} else if (key === 'Priority' && /^\d+$/.test(val)) {
			info.priority = Number(val);
			recognized = true;
		}
	}

	return recognized ? info : null;
}

/**
 * Parses raw Nix .narinfo format into a structured NarInfo object.
 */
export function parseNarInfo(raw: string): NarInfo {
	const map: Record<string, string> = {};
	const sigs: string[] = [];

	for (const line of raw.trim().split(/\r?\n/)) {
		const colonIdx = line.indexOf(':');
		if (colonIdx === -1) continue;
		const key = line.slice(0, colonIdx).trim();
		const val = line.slice(colonIdx + 1).trim();

		if (key === 'Sig') {
			if (val) sigs.push(val);
		} else {
			map[key] = val;
		}
	}

	const deriver = map['Deriver'];
	return {
		storePath: map['StorePath'] || '',
		url: map['URL'] || '',
		compression: map['Compression'] || 'none',
		fileHash: map['FileHash'] || '',
		fileSize: parseUint(map['FileSize']),
		narHash: map['NarHash'] || '',
		narSize: parseUint(map['NarSize']),
		references: map['References'] ? map['References'].split(/\s+/).filter(Boolean) : [],
		deriver: deriver && deriver !== 'unknown-deriver' ? deriver : undefined,
		sig: sigs.length > 0 ? sigs : undefined,
		ca: map['CA'] || undefined,
		raw
	};
}

/**
 * Queries /nix-cache-info to verify cache reachability, authentication, and priority metadata.
 */
export async function queryCacheInfo(
	endpoint: string,
	cacheName: string,
	token?: string,
	signal?: AbortSignal
): Promise<{
	ok: boolean;
	status: number;
	latencyMs: number;
	info?: CacheInfo;
	error?: string;
}> {
	const cacheBase = buildCacheBaseUrl(endpoint, cacheName);
	if (!cacheBase) {
		return { ok: false, status: 400, latencyMs: 0, error: 'Invalid cache endpoint URL' };
	}

	const start = performance.now();
	try {
		const res = await fetch(`${cacheBase}/nix-cache-info`, {
			headers: authHeaders(endpoint, token),
			signal: withTimeout(6000, signal)
		});
		const latencyMs = Math.round(performance.now() - start);

		if (res.ok) {
			const info = parseCacheInfo(await res.text());
			if (!info) {
				return {
					ok: false,
					status: res.status,
					latencyMs,
					error: 'Endpoint did not return valid nix-cache-info metadata'
				};
			}
			return { ok: true, status: res.status, latencyMs, info };
		}

		return {
			ok: false,
			status: res.status,
			latencyMs,
			error:
				res.status === 401
					? tokenWithheld(endpoint, token)
						? WITHHELD_MSG
						: 'Unauthorized (token required)'
					: `HTTP ${res.status}`
		};
	} catch (err: unknown) {
		return {
			ok: false,
			status: 0,
			latencyMs: Math.round(performance.now() - start),
			error: formatFetchError(err, 'Network error')
		};
	}
}

/**
 * Fetches and parses a .narinfo record from an Attic or standard Nix HTTP binary cache.
 */
export async function fetchNarInfo(
	endpoint: string,
	cacheName: string,
	hashOrPath: string,
	token?: string,
	signal?: AbortSignal
): Promise<{ ok: boolean; status: number; data?: NarInfo; error?: string }> {
	const cleanHash = extractStoreHash(hashOrPath);
	if (!cleanHash) {
		return { ok: false, status: 400, error: 'Invalid store path or 32-character Nix hash' };
	}

	const url = getNarinfoUrl(endpoint, cacheName, cleanHash);
	if (!url) {
		return { ok: false, status: 400, error: 'Invalid cache endpoint URL' };
	}

	try {
		const res = await fetch(url, {
			headers: authHeaders(endpoint, token),
			signal: withTimeout(8000, signal)
		});

		if (res.status === 404) {
			return { ok: false, status: 404, error: 'Path not found in cache' };
		}
		if (res.status === 401) {
			return {
				ok: false,
				status: 401,
				error: tokenWithheld(endpoint, token)
					? WITHHELD_MSG
					: 'Unauthorized: Bearer token required to inspect this path'
			};
		}
		if (!res.ok) {
			return { ok: false, status: res.status, error: `Server returned HTTP ${res.status}` };
		}

		const text = await res.text();
		if (HTML_PREFIX_RE.test(text)) {
			return { ok: false, status: 502, error: 'Endpoint returned HTML instead of .narinfo' };
		}
		const data = parseNarInfo(text);
		if (!data.storePath.startsWith('/')) {
			return { ok: false, status: 502, error: 'Malformed .narinfo response (missing StorePath)' };
		}
		return { ok: true, status: 200, data };
	} catch (err: unknown) {
		return { ok: false, status: 0, error: formatFetchError(err, 'Failed to fetch .narinfo') };
	}
}
