/** 1 minus the edit distance between two sequences, relative to the longer one. */
export function similarity<T extends string | number>(a: T[], b: T[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return 1 - d[a.length][b.length] / Math.max(a.length, b.length);
}

/** For every measure of `b` the matching measure of `a`, or -1 when `a` misses it. */
export function align(a: string[][], b: string[][]): number[] {
  const best = Array.from({ length: a.length + 1 }, () => Array<number>(b.length + 1).fill(0));
  const same = (i: number, j: number) => 0.01 + similarity(a[i], b[j]);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1], best[i - 1][j - 1] + same(i - 1, j - 1));
    }
  }
  const match = Array<number>(b.length).fill(-1);
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    if (best[i][j] === best[i - 1][j - 1] + same(i - 1, j - 1)) match[--j] = --i;
    else if (best[i][j] === best[i - 1][j]) i--;
    else j--;
  }
  return match;
}
