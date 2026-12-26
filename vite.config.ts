import { defineWebConfig } from '@kleinbem/web-config/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, '.', 'ATTIC_');
	const target = env.ATTIC_PROXY_TARGET || 'https://cache.nixos.org';
	const targetUrl = new URL(target);
	const isLoopback =
		targetUrl.hostname === 'localhost' ||
		targetUrl.hostname === '[::1]' ||
		/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(targetUrl.hostname);
	if (
		(targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') ||
		(targetUrl.protocol === 'http:' && !isLoopback)
	) {
		throw new Error('ATTIC_PROXY_TARGET must use https:// unless it targets a loopback host.');
	}

	// Local dev/preview proxy sidesteps browser CORS against caches without CORS headers.
	const proxy = {
		'/proxy-cache': {
			target,
			changeOrigin: true,
			rewrite: (path: string) => path.replace(/^\/proxy-cache/, '')
		}
	};

	// Keep loopback proxy targets off network-reachable listeners.
	const serve = { port: 4173, host: isLoopback ? '127.0.0.1' : true, proxy };

	return defineWebConfig({
		server: serve,
		vite: { preview: serve }
	});
});
