import { addedRules } from '../../scripts/feed/diff';

test('returns lines present in current but not in snapshot', () => {
  expect(addedRules('! v2\n||a^\n||b^\n', '! v1\n||a^\n')).toEqual(['||b^']);
});

test('a changed rule counts as added', () => {
  expect(addedRules('||a^$third-party\n', '||a^\n')).toEqual(['||a^$third-party']);
});

test('empty snapshot yields all non-comment lines, ignoring headers and blanks', () => {
  expect(addedRules('[Adblock Plus 2.0]\n! c\n\n||a^\r\n||b^\n', '')).toEqual(['||a^', '||b^']);
});

test('keeps current order and drops duplicates', () => {
  expect(addedRules('||z^\n||a^\n||z^\n', '')).toEqual(['||z^', '||a^']);
});
