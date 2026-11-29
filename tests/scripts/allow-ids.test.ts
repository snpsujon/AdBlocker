import { extractAllowIds } from '../../scripts/allow-ids';

test('keeps only allow and allowAllRequests rule ids', () => {
  expect(extractAllowIds([
    { id: 1, action: { type: 'block' } }, { id: 2, action: { type: 'allow' } },
    { id: 3, action: { type: 'allowAllRequests' } }, { id: 4, action: { type: 'redirect' } },
  ])).toEqual([2, 3]);
});
