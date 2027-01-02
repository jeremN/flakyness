import { describe, expect, it } from 'vitest';
import { oneAtATime } from './post-ingest';

/** Work that only ends when told to, and remembers what it was given. */
function controlled() {
  const started: string[] = [];
  const ends: ((error?: Error) => void)[] = [];
  const run = oneAtATime((input: string) => {
    started.push(input);
    return new Promise<string>((resolve, reject) => {
      ends.push((error) => (error ? reject(error) : resolve(`done ${input}`)));
    });
  });
  return { run, started, ends };
}

describe('oneAtATime', () => {
  it('shares one turn between the calls that wait, with the latest input', async () => {
    const { run, started, ends } = controlled();
    const results = ['a', 'b', 'c', 'd'].map((input) => run('p', input));
    expect(started).toEqual(['a']);
    ends[0]();
    await expect(results[0]).resolves.toBe('done a');
    await expect.poll(() => started).toEqual(['a', 'd']);
    ends[1]();
    await expect(Promise.all(results.slice(1))).resolves.toEqual(['done d', 'done d', 'done d']);
  });

  it('never makes one project wait for another', () => {
    const { run, started } = controlled();
    run('p', 'a');
    run('q', 'b');
    expect(started).toEqual(['a', 'b']);
  });

  it('goes on after a failure, and starts at once when nothing runs any more', async () => {
    const { run, started, ends } = controlled();
    const first = run('p', 'a');
    const second = run('p', 'b');
    ends[0](new Error('boom'));
    await expect(first).rejects.toThrow('boom');
    await expect.poll(() => started).toEqual(['a', 'b']);
    // Still one at a time during the second turn.
    const third = run('p', 'c');
    expect(started).toEqual(['a', 'b']);
    ends[1]();
    await second;
    await expect.poll(() => started).toEqual(['a', 'b', 'c']);
    ends[2]();
    await third;
    await Promise.resolve();
    run('p', 'd');
    expect(started).toEqual(['a', 'b', 'c', 'd']);
  });
});
