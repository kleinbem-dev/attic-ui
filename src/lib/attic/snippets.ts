import {
	PUBLIC_NIXOS_CACHE,
	PUBLIC_NIXOS_KEY,
	defaultBaseOrigin,
	isPublicNixCache,
	parseEndpointUrl
} from './url.ts';

function escapeNixString(value: string): string {
	return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$\{/g, '\\${');
}

function sanitizeTokenWord(value: string): string {
	return value.replace(/\s+/g, '');
}

function shellQuote(value: string): string {
	if (/^[a-zA-Z0-9._:/-]+$/.test(value)) return value;
	return `'${value.replace(/'/g, `'\\''`)}'`;
}

export interface ClientSnippets {
	cacheUrl: string;
	nixos: string;
	nixconf: string;
	cli: string;
}

/**
 * Generates escaped NixOS, nix.conf, and CLI configuration snippets for a target cache.
 */
export function buildClientSnippets(
	endpoint: string,
	cacheName: string,
	publicKey?: string | null,
	baseOrigin = defaultBaseOrigin()
): ClientSnippets {
	const parsedEndpoint = parseEndpointUrl(endpoint, baseOrigin);
	const cleanEndpoint = parsedEndpoint ? parsedEndpoint.href.replace(/\/+$/, '') : PUBLIC_NIXOS_CACHE;
	const trimmedCache = cacheName.trim();
	const isNixosOrg = isPublicNixCache(cleanEndpoint);
	const cacheUrl =
		isNixosOrg || !trimmedCache
			? cleanEndpoint
			: `${cleanEndpoint}/${encodeURIComponent(trimmedCache)}`;
	const cleanKey = publicKey ? sanitizeTokenWord(publicKey.trim()) : '';

	if (isNixosOrg) {
		return {
			cacheUrl: PUBLIC_NIXOS_CACHE,
			nixos: `nix.settings = {\n  substituters = [\n    "${PUBLIC_NIXOS_CACHE}"\n  ];\n  trusted-public-keys = [\n    "${PUBLIC_NIXOS_KEY}"\n  ];\n};`,
			nixconf: `substituters = ${PUBLIC_NIXOS_CACHE}\ntrusted-public-keys = ${PUBLIC_NIXOS_KEY}`,
			cli: `# Query public NixOS cache directly via Nix CLI:\nnix path-info --store ${PUBLIC_NIXOS_CACHE} /nix/store/...`
		};
	}

	const nixosKeyLine = cleanKey
		? `"${escapeNixString(cleanKey)}"`
		: `# "${escapeNixString(trimmedCache || 'cache-name')}:<public-signing-key>"`;

	const nixos = `nix.settings = {
  substituters = [
    "${PUBLIC_NIXOS_CACHE}"
    "${escapeNixString(cacheUrl)}"
  ];
  trusted-public-keys = [
    "${PUBLIC_NIXOS_KEY}"
    ${nixosKeyLine}
  ];
};`;

	const nixconf = `substituters = ${PUBLIC_NIXOS_CACHE} ${sanitizeTokenWord(cacheUrl)}
trusted-public-keys = ${PUBLIC_NIXOS_KEY}${cleanKey ? ` ${cleanKey}` : ''}`;

	if (!trimmedCache) {
		return {
			cacheUrl,
			nixos,
			nixconf,
			cli: `# Query binary cache directly via Nix CLI:\nnix path-info --store ${shellQuote(cacheUrl)} /nix/store/...`
		};
	}

	const hostLabel =
		parseEndpointUrl(cleanEndpoint)
			?.hostname.split('.')[0]
			?.replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
	const serverRef = `${hostLabel}:${trimmedCache}`;

	const cli = `# 1. Log in to the Attic server
attic login ${shellQuote(hostLabel)} ${shellQuote(cleanEndpoint)} <your-token>

# 2. Inspect cache metadata and signing key
attic cache info ${shellQuote(serverRef)}

# 3. Push store paths manually
attic push ${shellQuote(serverRef)} /nix/store/...

# 4. Watch local Nix store and push new builds automatically
attic watch-store ${shellQuote(serverRef)}`;

	return { cacheUrl, nixos, nixconf, cli };
}
