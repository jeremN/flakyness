// Which tests each run holds, for hundreds of runs of 20,000 tests: one bit per
// test and per run, where a `Set` of names takes about 40 bytes.

/** Numbers the tests of a project, so that its sets can be compared bit by bit. */
export class TestDirectory {
  private readonly numbers = new Map<string, number>();
  readonly names: string[] = [];

  numberOf(name: string): number {
    let number = this.numbers.get(name);
    if (number === undefined) {
      number = this.names.length;
      this.numbers.set(name, number);
      this.names.push(name);
    }
    return number;
  }

  /** A new set. Only sets of the same directory can be compared. */
  set(names: Iterable<string> = []): TestSet {
    const set = new TestSet(this);
    for (const name of names) set.add(name);
    return set;
  }
}

function countBits(word: number): number {
  let n = word - ((word >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return Math.imul((n + (n >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

export class TestSet {
  private words = new Uint32Array(4);
  private count = 0;

  constructor(readonly directory: TestDirectory) {}

  get size(): number {
    return this.count;
  }

  add(name: string): void {
    const number = this.directory.numberOf(name);
    this.reserve((number >>> 5) + 1);
    const bit = 1 << (number & 31);
    if (this.words[number >>> 5] & bit) return;
    this.words[number >>> 5] |= bit;
    this.count++;
  }

  addAll(other: TestSet): void {
    this.reserve(other.words.length);
    for (let i = 0; i < other.words.length; i++) this.words[i] |= other.words[i];
    this.count = this.words.reduce((sum, word) => sum + countBits(word), 0);
  }

  countShared(other: TestSet): number {
    const length = Math.min(this.words.length, other.words.length);
    let shared = 0;
    for (let i = 0; i < length; i++) shared += countBits(this.words[i] & other.words[i]);
    return shared;
  }

  /** The first name by alphabet. `''` for an empty set. */
  first(): string {
    let first = '';
    for (let i = 0; i < this.words.length * 32; i++) {
      if (!(this.words[i >>> 5] & (1 << (i & 31)))) continue;
      const name = this.directory.names[i];
      if (first === '' || name < first) first = name;
    }
    return first;
  }

  private reserve(words: number): void {
    if (words <= this.words.length) return;
    const grown = new Uint32Array(Math.max(words, this.words.length * 2));
    grown.set(this.words);
    this.words = grown;
  }
}
