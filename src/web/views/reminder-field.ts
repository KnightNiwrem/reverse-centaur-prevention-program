import {
  type ReminderPermission,
  reminderPermission,
  requestReminderPermission,
} from '../bedtime-reminder.ts';
import { el, field } from '../dom.ts';

const LEAD_OPTIONS: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 0, label: 'Off' },
  { minutes: 30, label: '30 min before bed' },
  { minutes: 45, label: '45 min before bed' },
  { minutes: 60, label: '60 min before bed' },
];

const PERMISSION_WARNINGS: Partial<Record<ReminderPermission, string>> = {
  denied: 'Your browser is blocking notifications, so only the in-app check-in will appear.',
  unsupported: 'This browser can’t show notifications, so only the in-app check-in will appear.',
};

export interface ReminderField {
  element: HTMLElement;
  /** Shows the saved lead time, unless the user has changed it here. */
  show(savedLeadMinutes: number): void;
  leadMinutes(): number;
  discardEdits(): void;
}

/** Chooses how long before bed to be notified, asking the browser's permission when it matters. */
export function createReminderField(label: string): ReminderField {
  const select = el(
    'select',
    {},
    ...LEAD_OPTIONS.map((option) => el('option', { value: option.minutes }, option.label)),
  );
  const warning = el('p', { class: 'hint', role: 'status' });
  const control = field(
    label,
    select,
    'Sends a browser notification while this tab is open. In-app wind-down check-ins always appear automatically.',
  );
  control.element.append(warning);
  let edited = false;

  function warnIfBlocked(permission: ReminderPermission): void {
    const message = select.value === '0' ? '' : (PERMISSION_WARNINGS[permission] ?? '');
    if (warning.textContent !== message) {
      warning.textContent = message;
    }
  }

  select.addEventListener('change', () => {
    edited = true;
    warnIfBlocked(reminderPermission());
    if (select.value !== '0') {
      void requestReminderPermission().then(warnIfBlocked);
    }
  });

  return {
    element: control.element,
    show(savedLeadMinutes) {
      if (!edited) {
        select.value = String(savedLeadMinutes);
        // A reminder saved earlier, or in another browser, may not be able to fire in this one.
        warnIfBlocked(reminderPermission());
      }
    },
    leadMinutes: () => Number(select.value),
    discardEdits() {
      edited = false;
      warning.textContent = '';
    },
  };
}
