import path from 'node:path';

/** True when `out` (BUILD_OUT) is the real ./dist, however it is spelled (`./dist`, `dist/`, absolute...). */
export function isRealDist(out: string, cwd: string = process.cwd()): boolean {
  return path.resolve(cwd, out) === path.resolve(cwd, 'dist');
}
