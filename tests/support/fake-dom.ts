/**
 * The small slice of the DOM the views use, so their behaviour can be tested without a browser.
 * Layout, styling and real media playback are out of its reach.
 */

type Listener = (event: FakeEvent) => void;

export interface FakeEvent {
  target: FakeElement;
  /** Set for keyboard events. */
  key?: string;
  preventDefault(): void;
  stopPropagation(): void;
}

/** Listeners registered on `document`, which every dispatched event reaches last. */
const documentListeners = new Map<string, Set<Listener>>();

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
  get inert(): boolean {
    return this.hasAttribute('inert');
  }
  set inert(on: boolean) {
    this.flag('inert', on);
  }
  get value(): string {
    // Like a browser, an untouched select shows its first option.
    const initial = this.tagName === 'SELECT' ? this.children[0]?.value : undefined;
    return this.ownValue ?? this.getAttribute('value') ?? initial ?? '';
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
    // Adopting first matters: moving a child of this element replaces the list being added to.
    const adopted = this.adopt(nodes);
    this.childNodes.push(...adopted);
  }
  prepend(...nodes: Array<FakeElement | string>): void {
    const adopted = this.adopt(nodes);
    this.childNodes.unshift(...adopted);
  }
  insertBefore(node: FakeElement, reference: FakeElement | null): void {
    node.remove();
    const index = reference ? this.childNodes.indexOf(reference) : -1;
    this.childNodes.splice(index < 0 ? this.childNodes.length : index, 0, node);
    node.parent = this;
  }
  /** Whether `node` is this element or inside it. */
  contains(node: unknown): boolean {
    for (let at = node instanceof FakeElement ? node : null; at; at = at.parent) {
      if (at === this) {
        return true;
      }
    }
    return false;
  }
  /** Whether the element is on the page, that is, under `document.body`. */
  get isConnected(): boolean {
    return fakeBody?.contains(this) ?? false;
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
  /** Runs the listeners here, on each ancestor and on `document`. */
  dispatch(type: string, detail: { key?: string } = {}): void {
    let stopped = false;
    const event: FakeEvent = {
      ...detail,
      target: this,
      preventDefault() {},
      stopPropagation() {
        stopped = true;
      },
    };
    for (let node: FakeElement | null = this; node && !stopped; node = node.parent) {
      for (const listener of node.listeners.get(type) ?? []) {
        listener(event);
      }
    }
    if (!stopped) {
      for (const listener of documentListeners.get(type) ?? []) {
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

  focus(): void {
    const document = (globalThis as Record<string, unknown>).document as {
      activeElement: FakeElement | null;
    };
    document.activeElement = this;
  }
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

let fakeBody: FakeElement | null = null;
let viewportWidth = 1440;
const mediaListeners = new Map<string, Set<() => void>>();

/** Supports `(min-width: Npx)`; every other query does not match. */
function mediaQueryList(query: string) {
  const minWidth = /^\(min-width: (\d+)px\)$/.exec(query)?.[1];
  const listeners = mediaListeners.get(query) ?? new Set<() => void>();
  mediaListeners.set(query, listeners);
  return {
    get matches() {
      return minWidth !== undefined && viewportWidth >= Number(minWidth);
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
}

/** Resizes the window, telling whoever watches a media query. */
export function setViewportWidth(width: number): void {
  viewportWidth = width;
  for (const listeners of mediaListeners.values()) {
    for (const listener of listeners) {
      listener();
    }
  }
}

/** Installs `document` and `window` stand-ins; returns a function that puts the old ones back. */
export function installFakeDom(): () => void {
  const globals = globalThis as Record<string, unknown>;
  const previous = {
    document: globals.document,
    window: globals.window,
    Node: globals.Node,
    HTMLButtonElement: globals.HTMLButtonElement,
  };
  fakeBody = new FakeElement('body');
  globals.document = {
    createElement: (tag: string) => new FakeElement(tag),
    activeElement: null,
    body: fakeBody,
    documentElement: new FakeElement('html'),
    visibilityState: 'visible',
    addEventListener(type: string, listener: Listener) {
      const listeners = documentListeners.get(type) ?? new Set<Listener>();
      documentListeners.set(type, listeners.add(listener));
    },
    removeEventListener(type: string, listener: Listener) {
      documentListeners.get(type)?.delete(listener);
    },
  };
  globals.Node = FakeElement;
  globals.HTMLButtonElement = FakeElement;
  globals.window = { matchMedia: mediaQueryList, confirm: () => true };
  return () => {
    Object.assign(globals, previous);
    fakeBody = null;
    viewportWidth = 1440;
    documentListeners.clear();
    mediaListeners.clear();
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
