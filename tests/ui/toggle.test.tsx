// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Toggle } from '../../src/ui/options/Toggle';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function mount(disabled: boolean, onChange: (v: boolean) => void) {
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  act(() => root.render(<Toggle label="Cookie banners" checked={false} disabled={disabled} onChange={onChange} />));
  return { el, root, button: el.querySelector('button')! };
}

test('a busy toggle stays focusable (aria-disabled) and ignores clicks', () => {
  const onChange = vi.fn();
  const { root, button } = mount(true, onChange);
  button.focus();
  act(() => button.click());
  expect(onChange).not.toHaveBeenCalled();
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button);
  act(() => root.unmount());
});

test('an idle toggle reports the next state', () => {
  const onChange = vi.fn();
  const { root, button } = mount(false, onChange);
  expect(button.hasAttribute('aria-disabled')).toBe(false);
  act(() => button.click());
  expect(onChange).toHaveBeenCalledWith(true);
  act(() => root.unmount());
});
