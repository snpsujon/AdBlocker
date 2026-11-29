import path from 'node:path';
import { isRealDist } from '../../scripts/build-out';

test('isRealDist matches dist/ however BUILD_OUT spells it (I3)', () => {
  for (const out of ['dist', './dist', 'dist/', path.join('.', 'dist'), path.resolve('dist'), 'x/../dist']) {
    expect(isRealDist(out), out).toBe(true);
  }
});

test('isRealDist is false for other output dirs', () => {
  for (const out of ['dist-smoke', './dist-smoke', 'other/dist', 'distx']) expect(isRealDist(out), out).toBe(false);
});
