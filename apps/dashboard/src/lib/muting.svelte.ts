const UNDO_MS = 8000;

interface MutableTest {
  id: string;
  testName: string;
}
interface Outcome {
  result: { type: string; data?: Record<string, unknown> };
  update: () => Promise<void>;
}

/**
 * Mutes and unmutes tests through the `setStatus` form action of a page, and
 * remembers the last muted one for a while so that the page can offer to undo.
 */
export class Muting {
  last = $state<MutableTest | null>(null);
  error = $state<string | null>(null);

  constructor() {
    $effect(() => {
      if (!this.last) return;
      const timer = setTimeout(() => (this.last = null), UNDO_MS);
      return () => clearTimeout(timer);
    });
  }

  /** The `enhance` callback of a mute (`ignored`) or unmute (`active`) form. */
  submit(test: MutableTest, status: 'ignored' | 'active') {
    return () =>
      async ({ result, update }: Outcome) => {
        const failed = result.type !== 'success';
        this.error = failed ? String(result.data?.message ?? 'Failed to update status') : null;
        this.last = status === 'ignored' && !failed ? test : null;
        await update();
      };
  }
}
