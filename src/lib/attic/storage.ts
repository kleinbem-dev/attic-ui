import { defaultBaseOrigin, endpointOrigin, isPublicNixCache, ownString } from './url.ts';

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
}

const noopStorage: StorageLike = {
	getItem: () => null,
	setItem: () => {},
	removeItem: () => {}
};

/**
 * Safely acquires window.localStorage without throwing when browser policy blocks Web Storage.
 */
export function getBrowserStorage(): StorageLike {
	try {
		return typeof window !== 'undefined' && window.localStorage ? window.localStorage : noopStorage;
	} catch {
		return noopStorage;
	}
}

const TOKENS_KEY = 'attic-tokens';

function readTokenMap(storage: StorageLike, baseOrigin?: string): Record<string, string> {
	let map: Record<string, string> = {};
	try {
		const raw = storage.getItem(TOKENS_KEY);
		if (raw) {
			const parsed: unknown = JSON.parse(raw);
			if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
				for (const [k, v] of Object.entries(parsed)) {
					if (typeof v === 'string' && v.trim()) map[k] = v;
				}
			}
		}

		// Migrate single-slot legacy keys once without leaking across origins.
		const legacyToken = storage.getItem('attic-token');
		const savedEndpoint = storage.getItem('attic-endpoint') ?? '';
		const savedOrigin =
			savedEndpoint && !isPublicNixCache(savedEndpoint)
				? endpointOrigin(savedEndpoint, baseOrigin)
				: '';
		const legacyOrigin = storage.getItem('attic-token-origin') || savedOrigin || baseOrigin || '';
		if (legacyToken?.trim() && legacyOrigin) {
			map[legacyOrigin] ??= legacyToken;
			storage.setItem(TOKENS_KEY, JSON.stringify(map));
			storage.removeItem('attic-token');
			storage.removeItem('attic-token-origin');
		}
	} catch {
		map = {};
	}
	return map;
}

/**
 * Loads the saved bearer token bound strictly to the endpoint's origin.
 */
export function loadTokenForEndpoint(
	storage: StorageLike,
	endpoint: string,
	baseOrigin = defaultBaseOrigin()
): string {
	const origin = endpointOrigin(endpoint, baseOrigin);
	if (!origin || isPublicNixCache(endpoint)) return '';
	const map = readTokenMap(storage, baseOrigin);
	return ownString(map, origin) ?? '';
}

/**
 * Persists or clears a bearer token scoped strictly to the endpoint's origin.
 */
export function saveTokenForEndpoint(
	storage: StorageLike,
	endpoint: string,
	token: string,
	baseOrigin = defaultBaseOrigin()
): void {
	const origin = endpointOrigin(endpoint, baseOrigin);
	if (!origin || isPublicNixCache(endpoint)) return;
	try {
		const map = readTokenMap(storage, baseOrigin);
		const trimmed = token.trim();
		if (trimmed) {
			map[origin] = trimmed;
		} else {
			delete map[origin];
		}
		storage.setItem(TOKENS_KEY, JSON.stringify(map));
	} catch {
		// Ignore quota / private-browsing storage errors.
	}
}
