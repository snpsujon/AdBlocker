import { assertDefaultBudget, DEFAULT_SET_LIMIT } from '../../scripts/rule-counts';

test('returns the default total when it fits', () => {
  expect(assertDefaultBudget({ 2: 100, 3: 200, 4: 999_999 }, [2, 3])).toBe(300);
});

test('fails when the default set exceeds 300,000 rules', () => {
  expect(DEFAULT_SET_LIMIT).toBe(300_000);
  expect(() => assertDefaultBudget({ 2: 200_000, 3: 100_001 }, [2, 3])).toThrow(/300001 static rules, over the 300000/);
  expect(assertDefaultBudget({ 2: 200_000, 3: 100_000 }, [2, 3])).toBe(300_000);
});

test('fails when a default list has no count', () => {
  expect(() => assertDefaultBudget({ 2: 1 }, [2, 3])).toThrow(/No rule count for default list\(s\): 3/);
});
