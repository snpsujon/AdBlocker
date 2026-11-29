import { userVisibleIssues, type EngineIssue } from '../../src/shared/types';

test('userVisibleIssues keeps user-facing kinds and drops list-internal ones', () => {
  const all: EngineIssue[] = [
    { kind: 'engine', message: 'a' },
    { kind: 'limit', message: 'b' },
    { kind: 'dynamicRules', message: 'c' },
    { kind: 'staticFilters', message: 'd' },
    { kind: 'cspRules', message: 'e' },
    { kind: 'sessionRules', message: 'f' },
  ];
  expect(userVisibleIssues(all).map((i) => i.message)).toEqual(['a', 'b', 'c', 'd']);
  expect(userVisibleIssues([])).toEqual([]);
});

test('userVisibleIssues keeps update issues', () => {
  expect(userVisibleIssues([{ kind: 'updates', message: 'm' }])).toEqual([{ kind: 'updates', message: 'm' }]);
});
