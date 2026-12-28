import { ApiError } from './api.ts';
import { isSafeHttpUrl } from './format.ts';

type Child = Node | string | null | false;

type Attributes = Record<string, string | number | boolean | undefined>;

/** Builds an element. Strings become text nodes, so untrusted text is never parsed as HTML. */
export function el<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  attributes: Attributes = {},
  ...children: Child[]
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== undefined && value !== false) {
      element.setAttribute(name, value === true ? '' : String(value));
    }
  }
  element.append(...children.filter((child) => child !== null && child !== false));
  return element;
}

export function button(
  label: string,
  onClick: (trigger: HTMLButtonElement) => void,
  attributes: Attributes = {},
): HTMLButtonElement {
  const element = el('button', { type: 'button', class: 'button', ...attributes }, label);
  element.addEventListener('click', () => onClick(element));
  return element;
}

export function externalLink(url: string, label: string): HTMLElement {
  if (!isSafeHttpUrl(url)) {
    return el('span', {}, label);
  }
  return el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);
}

/** Inserts SVG markup written in this app, such as an icon. Never pass user or network text. */
export function setTrustedSvg(container: Element, svgMarkup: string): void {
  if (container.getAttribute('data-svg') === svgMarkup) {
    return;
  }
  container.innerHTML = svgMarkup;
  container.setAttribute('data-svg', svgMarkup);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function scrollToElement(element: Element, block: ScrollLogicalPosition = 'nearest'): void {
  element.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block });
}

/** Brings `target`, which must be focusable, into view and moves focus to it. */
export function revealAndFocus(target: HTMLElement, block: ScrollLogicalPosition = 'start'): void {
  scrollToElement(target, block);
  target.focus({ preventScroll: true });
}

/**
 * Makes `wanted` the container's children. Elements already in place are not touched, so focus and
 * typing survive, and a live region announces only what is new.
 */
export function reconcileChildren(container: Element, wanted: Element[]): void {
  for (const child of [...container.children]) {
    if (!wanted.includes(child)) {
      child.remove();
    }
  }
  wanted.forEach((child, index) => {
    const current = container.children[index];
    if (current !== child) {
      container.insertBefore(child, current ?? null);
    }
  });
}

export interface Fold {
  element: HTMLDetailsElement;
  /**
   * Folds or unfolds when `folded` changes; otherwise the reader's own choice stands.
   * `keepOpen` leaves content that is in use on screen when it starts to fold.
   */
  follow(folded: boolean, keepOpen?: boolean): void;
  open(): void;
}

/** Content that goes behind a one-line summary at night or on narrow screens. */
export function createFold(summaryText: string, className: string, ...content: Node[]): Fold {
  const summary = el('summary', { hidden: true }, summaryText);
  const element = el('details', { class: `fold ${className}`, open: true }, summary, ...content);
  let folded: boolean | null = null;
  return {
    element,
    follow(nextFolded, keepOpen = false) {
      if (folded === nextFolded) {
        return;
      }
      folded = nextFolded;
      summary.hidden = !nextFolded;
      element.open = !nextFolded || keepOpen;
    },
    open() {
      element.open = true;
    },
  };
}

export interface StatusLine {
  element: HTMLElement;
  show(message: string, tone?: 'info' | 'error'): void;
  clear(): void;
}

export function statusLine(): StatusLine {
  const element = el('p', { class: 'status-line', role: 'status' });
  return {
    element,
    show(message, tone = 'info') {
      element.dataset.tone = tone;
      element.textContent = message;
    },
    clear() {
      element.textContent = '';
    },
  };
}

export interface Field {
  element: HTMLElement;
  setError(message: string | null): void;
}

let nextFieldId = 0;

/** A labelled control with an optional hint and an inline error message. */
export function field(
  label: string,
  control: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  hint?: string,
): Field {
  nextFieldId += 1;
  control.id ||= `field-${nextFieldId}`;
  const error = el('p', { class: 'field-error', id: `${control.id}-error`, hidden: true });
  const hintElement = hint ? el('p', { class: 'hint', id: `${control.id}-hint` }, hint) : null;
  control.setAttribute(
    'aria-describedby',
    [hintElement?.id, error.id].filter((id) => id !== undefined).join(' '),
  );
  return {
    element: el(
      'div',
      { class: 'field' },
      el('label', { for: control.id }, label),
      control,
      hintElement,
      error,
    ),
    setError(message) {
      error.textContent = message ?? '';
      error.hidden = message === null;
      control.setAttribute('aria-invalid', String(message !== null));
    },
  };
}

const busyTriggers = new WeakSet<HTMLButtonElement>();

/**
 * Runs a server action once per trigger at a time, so double clicks cannot send it twice.
 * Server errors are shown in `status`, except an out-of-date profile, which the page-wide banner
 * reports. Returns whether the action succeeded.
 */
export async function runOnce(
  trigger: HTMLButtonElement,
  status: StatusLine,
  action: () => Promise<void>,
): Promise<boolean> {
  if (busyTriggers.has(trigger)) {
    return false;
  }
  busyTriggers.add(trigger);
  trigger.disabled = true;
  trigger.setAttribute('aria-busy', 'true');
  status.clear();
  try {
    await action();
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) {
      status.show('Something went wrong. Reload the page and try again.', 'error');
      throw error;
    }
    if (error.code === 'profile_changed') {
      status.clear();
      return false;
    }
    const details = Object.values(error.fieldErrors).join(' ');
    status.show(details ? `${error.message} ${details}` : error.message, 'error');
    return false;
  } finally {
    busyTriggers.delete(trigger);
    trigger.disabled = false;
    trigger.removeAttribute('aria-busy');
  }
}
