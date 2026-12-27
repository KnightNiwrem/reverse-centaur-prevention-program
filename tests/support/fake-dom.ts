/**
 * The small slice of the DOM the views use, so their behaviour can be tested without a browser.
 * Layout, styling and real media playback are out of its reach.
 */

type Listener = (event: FakeEvent) => void;

export interface FakeEvent {
  target: FakeElement;
  preventDefault(): void;
}

export class FakeElement {
  readonly tagName: string;
  childNodes: Array<FakeElement | string> = [];
  parent: FakeElement | null = null;
  readonly style: Record<string, string> = {};
  checked = false;
  /** Media state, meaningful for `<audio>` only. */
  volume = 1;
  duration = Number.NaN;
  currentTime = 0;
  paused = true;
  /** What the next `play()` does; set to a rejection to imitate an autoplay block. */
  static playResult: () => Promise<void> = () => Promise.resolve();

  private readonly attributes = new Map<string, string>();
  private readonly listeners = new Map<string, Listener[]>();
  private ownValue: string | null = null;

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  private flag(name: string, on: boolean): void {
    if (on) {
      this.attributes.set(name, '');
    } else {
      this.attributes.delete(name);
    }
  }
  get hidden(): boolean {
    return this.hasAttribute('hidden');
  }
  set hidden(on: boolean) {
    this.flag('hidden', on);
  }
  get disabled(): boolean {
    return this.hasAttribute('disabled');
  }
  set disabled(on: boolean) {
    this.flag('disabled', on);
  }
  get open(): boolean {
    return this.hasAttribute('open');
  }
  set open(on: boolean) {
    this.flag('open', on);
  }
  get id(): string {
    return this.getAttribute('id') ?? '';
  }
  set id(value: string) {
    this.setAttribute('id', value);
  }
  get title(): string {
    return this.getAttribute('title') ?? '';
  }
  set title(value: string) {
    this.setAttribute('title', value);
  }
  get value(): string {
    return this.ownValue ?? this.getAttribute('value') ?? '';
  }
  set value(value: string) {
    this.ownValue = value;
  }

  get dataset(): Record<string, string> {
    const attributeName = (key: string) =>
      `data-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
    return new Proxy({} as Record<string, string>, {
      get: (_, key: string) => this.attributes.get(attributeName(key)),
      set: (_, key: string, value: string) => {
        this.attributes.set(attributeName(key), value);
        return true;
      },
    });
  }

  get classList() {
    return {
      toggle: (name: string, on: boolean) => {
        const names = new Set((this.getAttribute('class') ?? '').split(' ').filter(Boolean));
        if (on) {
          names.add(name);
        } else {
          names.delete(name);
        }
        this.setAttribute('class', [...names].join(' '));
      },
    };
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((node) => node instanceof FakeElement);
  }

  private adopt(nodes: Array<FakeElement | string>): Array<FakeElement | string> {
    for (const node of nodes) {
      if (node instanceof FakeElement) {
        node.remove();
        node.parent = this;
      }
    }
    return nodes;
  }
  append(...nodes: Array<FakeElement | string>): void {
    this.childNodes.push(...this.adopt(nodes));
  }
  prepend(...nodes: Array<FakeElement | string>): void {
    this.childNodes.unshift(...this.adopt(nodes));
  }
  replaceChildren(...nodes: Array<FakeElement | string>): void {
    for (const child of this.children) {
      child.parent = null;
    }
    this.childNodes = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parent) {
      this.parent.childNodes = this.parent.childNodes.filter((node) => node !== this);
      this.parent = null;
    }
  }

  get textContent(): string {
    return this.childNodes
      .map((node) => (node instanceof FakeElement ? node.textContent : node))
      .join('');
  }
  set textContent(value: string) {
    this.replaceChildren(value);
  }
  set innerHTML(markup: string) {
    this.childNodes = [];
    this.setAttribute('data-markup', markup);
  }

  /** Every descendant element, in document order. */
  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  /** Supports the `[attribute]` selectors the views use. */
  querySelectorAll(selector: string): FakeElement[] {
    const name = selector.slice(1, -1);
    return this.descendants().filter((element) => element.hasAttribute(name));
  }

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  /** Runs the listeners here and on each ancestor. */
  dispatch(type: string): void {
    const event: FakeEvent = { target: this, preventDefault() {} };
    for (let node: FakeElement | null = this; node; node = node.parent) {
      for (const listener of node.listeners.get(type) ?? []) {
        listener(event);
      }
    }
  }
  click(): void {
    if (!this.disabled) {
      this.dispatch('click');
    }
  }

  /** Returns every control of a form to its initial state. */
  reset(): void {
    for (const control of this.descendants()) {
      control.ownValue = null;
      control.checked = false;
    }
  }

  focus(): void {}
  scrollIntoView(): void {}
  showModal(): void {
    this.open = true;
  }
  close(): void {
    this.open = false;
    this.dispatch('close');
  }
  play(): Promise<void> {
    this.paused = false;
    return FakeElement.playResult();
  }
  pause(): void {
    this.paused = true;
  }
}

/** Installs `document` and `window` stand-ins; returns a function that puts the old ones back. */
export function installFakeDom(): () => void {
  const globals = globalThis as Record<string, unknown>;
  const previous = {
    document: globals.document,
    window: globals.window,
    HTMLButtonElement: globals.HTMLButtonElement,
  };
  globals.document = {
    createElement: (tag: string) => new FakeElement(tag),
    activeElement: null,
  };
  globals.HTMLButtonElement = FakeElement;
  globals.window = { matchMedia: () => ({ matches: false }), confirm: () => true };
  return () => {
    Object.assign(globals, previous);
    FakeElement.playResult = () => Promise.resolve();
  };
}

export const fake = (element: unknown) => element as FakeElement;

export function findAll(root: unknown, tag: string): FakeElement[] {
  return fake(root)
    .descendants()
    .filter((element) => element.tagName === tag.toUpperCase());
}

export function findButton(root: unknown, label: string): FakeElement {
  const found = findAll(root, 'button').find((element) => element.textContent === label);
  if (!found) {
    throw new Error(`No button labelled "${label}"`);
  }
  return found;
}

export function findByClass(root: unknown, className: string): FakeElement[] {
  return fake(root)
    .descendants()
    .filter((element) => element.getAttribute('class')?.split(' ').includes(className));
}

/** Types into a control, as a user would. */
export function type(control: FakeElement, value: string): void {
  control.value = value;
  control.dispatch('input');
}

/** Lets pending request handlers finish. */
export const settled = () => Bun.sleep(5);
