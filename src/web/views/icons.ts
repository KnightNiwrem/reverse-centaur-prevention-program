/**
 * The app's line icons, drawn with one rounded stroke. They only ever accompany words or an
 * accessible name, so screen readers skip them.
 */
import { el, setTrustedSvg } from '../dom.ts';

/** Shapes on a 24 by 24 grid. */
const ICON_SHAPES = {
  menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
  close: '<path d="m6.5 6.5 11 11m0-11-11 11"/>',
  chat: '<path d="M12 4c4.7 0 8.5 3.1 8.5 7.2s-3.8 7.2-8.5 7.2c-.9 0-1.8-.1-2.6-.3L4.5 20l1.3-3.6c-1.4-1.3-2.3-3.1-2.3-5.2C3.5 7.1 7.3 4 12 4Z"/>',
  inbox:
    '<path d="M4 13.5 6.2 8h11.6l2.2 5.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M4 13.5h4.5a3.5 2.5 0 0 0 7 0H20M12 2.5v2.8M7.8 3.8l1.2 1.7m7.2-1.7L15 5.5"/>',
  history:
    '<rect x="3.5" y="5" width="17" height="15.5" rx="4"/><path d="M8 3v4m8-4v4M14.8 11.2a3.6 3.6 0 1 0 1 5.6 3 3 0 0 1-1-5.6Z"/>',
  goals:
    '<circle cx="12" cy="12" r="8.5"/><path d="M13.8 8a4.3 4.3 0 1 0 2.4 6.6 3.7 3.7 0 0 1-2.4-6.6Z"/>',
  privacy:
    '<path d="M12 3.5 19 6v5.2c0 4.3-2.8 7.6-7 9.3-4.2-1.7-7-5-7-9.3V6Z"/><path d="m9 11.8 2.1 2.1 3.9-4"/>',
  sweater:
    '<path d="M9 3.5 3.5 7v6.5H7V20h10v-6.5h3.5V7L15 3.5c-.6 1.4-1.6 2.1-3 2.1s-2.4-.7-3-2.1Z"/><path d="m7.5 12.5 1.5-1.5 1.5 1.5 1.5-1.5 1.5 1.5 1.5-1.5 1.5 1.5"/>',
  demo: '<path d="M10 7.5c.6 3.4 1.9 4.7 5.5 5.5-3.6.8-4.9 2.1-5.5 5.5-.6-3.4-1.9-4.7-5.5-5.5 3.6-.8 4.9-2.1 5.5-5.5ZM17.5 3.5c.3 1.7 1 2.4 2.8 2.8-1.8.4-2.5 1.1-2.8 2.8-.3-1.7-1-2.4-2.8-2.8 1.8-.4 2.5-1.1 2.8-2.8Z"/>',
  help: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.5"/><path d="m6 6 3.5 3.5m5 5L18 18m0-12-3.5 3.5m-5 5L6 18"/>',
  auto: '<path d="M3.5 17h17M7 17a5 5 0 0 1 10 0M12 5v3.5m-7 2 2 2m12-2-2 2M8.5 20.5h7"/>',
  day: '<circle cx="12" cy="12" r="4"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4m0-12.8L17 7M7 17l-1.4 1.4"/>',
  night: '<path d="M19.5 14.8A8 8 0 0 1 9.2 4.5a8 8 0 1 0 10.3 10.3Z"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  send: '<path d="M20 4 3.5 10.8l6.6 2.6 2.6 6.6Z"/><path d="M10.1 13.4 20 4"/>',
  log: '<path d="M18.5 15.2A7.5 7.5 0 0 1 8.8 5.5a7.5 7.5 0 1 0 9.7 9.7Z"/><path d="M16.5 3.5v5M14 6h5"/>',
  park: '<path d="M9.5 17.5h5m-4.5 3h4M12 3.5a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2h5c0-.8.4-1.5 1-2A6 6 0 0 0 12 3.5Z"/>',
  schedule: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.7M4 6l3-2.5M20 6l-3-2.5"/>',
  research:
    '<path d="M12 6.5C10 5 7.2 4.6 3.5 5v13.5c3.7-.4 6.5 0 8.5 1.5 2-1.5 4.8-1.9 8.5-1.5V5c-3.7-.4-6.5 0-8.5 1.5Zm0 0V20"/>',
  reading:
    '<path d="M19.5 4.5c-7.5.3-12 4.5-12.5 12.5 8-.4 12.3-4.8 12.5-12.5ZM4.5 19.5 14 10m-5.5 1.5.3 4.2 4.2.3"/>',
  lullaby:
    '<path d="M9.5 17.5V5.5l10-2v11.5"/><circle cx="7" cy="17.5" r="2.5"/><circle cx="17" cy="15" r="2.5"/>',
  lock: '<rect x="5" y="11" width="14" height="9.5" rx="2.5"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>',
} as const;

export type IconName = keyof typeof ICON_SHAPES;

export function icon(name: IconName): HTMLSpanElement {
  const element = el('span', { class: 'icon', 'data-icon': name, 'aria-hidden': 'true' });
  setTrustedSvg(
    element,
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      `${ICON_SHAPES[name]}</svg>`,
  );
  return element;
}
