import { button, el, reconcileChildren } from './dom.ts';
import { type Destination, type Space, SPACE_TITLES } from './view.ts';

/** The sidebar sits beside the conversation from this width, and is a drawer below it. */
const SIDEBAR_DOCKED_QUERY = '(min-width: 960px)';
/** A saved space sits beside the conversation from this width, and covers it below. */
const PANE_DOCKED_QUERY = '(min-width: 1200px)';
/** Skip-link target, also named in `index.html`. */
export const MAIN_CONTENT_ID = 'main-content';

interface ShellParts {
  banner: HTMLElement;
  header: HTMLElement;
  sidebarToggle: HTMLButtonElement;
  demoBar: HTMLElement;
  status: HTMLElement;
  sidebar: { element: HTMLElement; closeButton: HTMLButtonElement };
  /** Modal dialogs, which sit outside the layout. */
  dialogs: HTMLElement;
  onChange(): void;
  onLeaveSpace(space: Space): void;
}

/** The parts of the page that are rebuilt when the profile on screen changes. */
export interface ShellContent {
  safetySlot: HTMLElement;
  briefing: HTMLElement;
  stream: HTMLElement;
  composer: HTMLElement;
  spaces: Record<Space, HTMLElement>;
}

export interface Shell {
  element: HTMLElement;
  readonly destination: Destination;
  readonly sidebarExpanded: boolean;
  mount(content: ShellContent): void;
  /** Opens a saved space, or returns to the conversation. */
  goTo(destination: Destination, opener?: HTMLElement): void;
  /** Returns to the conversation only if a saved space is covering it. */
  ensureChatVisible(): void;
  toggleSidebar(): void;
  closeDrawer(): void;
  /** Focuses the workspace, for when the screen that had focus has gone. */
  focusMain(): void;
  dispose(): void;
}

/**
 * The viewport-high layout and where the user is in it. Only panes scroll, never the page, and
 * moving between them never touches the conversation or the unsent message.
 */
export function createShell(parts: ShellParts): Shell {
  const sidebarDocked = window.matchMedia(SIDEBAR_DOCKED_QUERY);
  const paneDocked = window.matchMedia(PANE_DOCKED_QUERY);
  let destination: Destination = 'chat';
  let collapsed = false;
  let drawerOpen = false;
  let spaces: ShellContent['spaces'] | null = null;
  let spaceOpener: HTMLElement | null = null;

  const scrim = el('div', { class: 'sidebar-scrim', hidden: true });
  const chat = el('section', { class: 'chat', 'aria-label': 'Chat with Stablekeeper' });
  const spaceBack = button('', () => goTo('chat'), { class: 'button button-quiet space-back' });
  const spaceTitle = el('h2', { id: 'space-title', tabindex: -1 });
  const spaceBody = el('div', { class: 'space-body' });
  const spacePane = el(
    'section',
    { class: 'space-pane', 'aria-labelledby': spaceTitle.id, hidden: true },
    el('div', { class: 'space-header' }, spaceBack, spaceTitle),
    spaceBody,
  );
  const main = el(
    'main',
    { id: MAIN_CONTENT_ID, class: 'workspace', tabindex: -1 },
    chat,
    spacePane,
  );
  const element = el(
    'div',
    { class: 'app-shell' },
    parts.banner,
    parts.header,
    parts.demoBar,
    parts.status,
    el('div', { class: 'app-body' }, parts.sidebar.element, scrim, main),
    parts.dialogs,
  );

  const sidebarExpanded = () => (sidebarDocked.matches ? !collapsed : drawerOpen);

  /** Puts the current place and widths onto the page. */
  function apply(): void {
    const docked = sidebarDocked.matches;
    element.dataset.sidebar = docked ? 'docked' : 'drawer';
    element.dataset.sidebarExpanded = String(sidebarExpanded());
    parts.sidebar.element.inert = !sidebarExpanded();
    parts.sidebar.closeButton.hidden = docked;
    scrim.hidden = !drawerOpen;
    // The drawer is modal: nothing behind it can be reached until it closes.
    parts.header.inert = drawerOpen;
    parts.demoBar.inert = drawerOpen;
    main.inert = drawerOpen;

    main.dataset.destination = destination;
    spacePane.hidden = destination === 'chat';
    chat.inert = destination !== 'chat' && !paneDocked.matches;
    spaceBack.textContent = paneDocked.matches ? 'Close ×' : '← Back to chat';
    if (destination !== 'chat' && spaces) {
      spaceTitle.textContent = SPACE_TITLES[destination];
      reconcileChildren(spaceBody, [spaces[destination]]);
    }
  }

  function update(): void {
    apply();
    parts.onChange();
  }

  function closeDrawer(): void {
    if (drawerOpen) {
      drawerOpen = false;
      update();
      parts.sidebarToggle.focus();
    }
  }

  /** Whether the button that opened a space can still take focus. */
  function canReturnTo(opener: HTMLElement | null): opener is HTMLElement {
    return (
      opener?.isConnected === true && (sidebarExpanded() || !parts.sidebar.element.contains(opener))
    );
  }

  function goTo(next: Destination, opener?: HTMLElement): void {
    closeDrawer();
    const previous = destination;
    if (next !== previous) {
      const leavingFocus = spacePane.contains(document.activeElement);
      destination = next;
      if (previous !== 'chat') {
        parts.onLeaveSpace(previous);
      }
      if (next !== 'chat') {
        spaceOpener = opener ?? spaceOpener;
      }
      update();
      if (next === 'chat') {
        if (leavingFocus) {
          (canReturnTo(spaceOpener) ? spaceOpener : parts.sidebarToggle).focus();
        }
        spaceOpener = null;
        return;
      }
    }
    if (next !== 'chat') {
      spaceTitle.focus({ preventScroll: true });
    }
  }

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && drawerOpen) {
      event.preventDefault();
      closeDrawer();
    }
  };
  const followWidth = () => {
    if (sidebarDocked.matches) {
      drawerOpen = false;
    }
    update();
  };
  scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', closeOnEscape);
  sidebarDocked.addEventListener('change', followWidth);
  paneDocked.addEventListener('change', followWidth);
  apply();

  return {
    element,
    get destination() {
      return destination;
    },
    get sidebarExpanded() {
      return sidebarExpanded();
    },
    mount(content) {
      spaces = content.spaces;
      chat.replaceChildren(content.safetySlot, content.briefing, content.stream, content.composer);
      spaceBody.replaceChildren();
      apply();
    },
    goTo,
    ensureChatVisible() {
      closeDrawer();
      if (destination !== 'chat' && !paneDocked.matches) {
        goTo('chat');
      }
    },
    toggleSidebar() {
      if (sidebarDocked.matches) {
        collapsed = !collapsed;
        update();
      } else if (drawerOpen) {
        closeDrawer();
      } else {
        drawerOpen = true;
        update();
        parts.sidebar.closeButton.focus();
      }
    },
    closeDrawer,
    focusMain() {
      main.focus({ preventScroll: true });
    },
    dispose() {
      document.removeEventListener('keydown', closeOnEscape);
      sidebarDocked.removeEventListener('change', followWidth);
      paneDocked.removeEventListener('change', followWidth);
    },
  };
}
