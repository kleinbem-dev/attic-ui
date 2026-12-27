// Thin barrel re-exporting the split pure protocol/storage/snippet/config modules.
export {
	DEFAULT_UPSTREAM_SAMPLES,
	PUBLIC_NIXOS_CACHE,
	PUBLIC_NIXOS_KEY,
	endpointOrigin,
	extractStoreHash,
	formatBytes,
	getNarDownloadUrl,
	getNarinfoUrl,
	isLoopbackHost,
	isPublicNixCache,
	parseEndpointUrl,
	resolveEndpoint,
	storeDirFromPath,
	updateBreadcrumbTrail
} from './attic/url.ts';

export {
	fetchNarInfo,
	parseCacheInfo,
	parseNarInfo,
	queryCacheInfo,
	tokenWithheld
} from './attic/protocol.ts';

export {
	getBrowserStorage,
	loadTokenForEndpoint,
	saveTokenForEndpoint,
	type StorageLike
} from './attic/storage.ts';

export { buildClientSnippets, type ClientSnippets } from './attic/snippets.ts';

export {
	buildPresets,
	loadRuntimeConfig,
	parseRuntimeConfig,
	resolveInitialTarget,
	resolvePublicKey
} from './attic/config.ts';
