/**
 * Reactive clipboard helper with auto-clearing success and failure indicators.
 */
export class ClipboardFeedback {
	copiedId = $state<string | null>(null);
	failedId = $state<string | null>(null);
	#timer: ReturnType<typeof setTimeout> | null = null;
	#destroyed = false;
	#queue: Promise<void> = Promise.resolve();

	copy(text: string, id = 'default'): Promise<boolean> {
		const run = this.#queue.then(async (): Promise<boolean> => {
			if (this.#destroyed) return false;
			try {
				await navigator.clipboard.writeText(text);
				if (this.#destroyed) return true;
				if (this.#timer) clearTimeout(this.#timer);
				this.copiedId = id;
				this.failedId = null;
				this.#timer = setTimeout(() => {
					this.copiedId = null;
					this.#timer = null;
				}, 2000);
				return true;
			} catch {
				if (this.#destroyed) return false;
				if (this.#timer) clearTimeout(this.#timer);
				this.copiedId = null;
				this.failedId = id;
				this.#timer = setTimeout(() => {
					this.failedId = null;
					this.#timer = null;
				}, 3000);
				return false;
			}
		});
		this.#queue = run.then(
			() => undefined,
			() => undefined
		);
		return run;
	}

	destroy(): void {
		this.#destroyed = true;
		if (this.#timer) {
			clearTimeout(this.#timer);
			this.#timer = null;
		}
	}
}
