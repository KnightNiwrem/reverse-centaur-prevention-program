import type { BedtimeContentResult, ExaCitation, ExaResearchResult } from '../../domain/types.ts';
import { api } from '../api.ts';
import { renderMarePortraitSvg } from '../avatars.ts';
import { button, el, externalLink, field, runOnce, setTrustedSvg, statusLine } from '../dom.ts';
import { allowsMareCameo } from '../display-rules.ts';
import { SOURCE_MODE_LABELS } from '../format.ts';
import type { View, ViewModel } from '../view.ts';

const OBSTACLE_SUGGESTIONS = [
  'winding down after coding',
  'waking up at 3 a.m.',
  'racing thoughts at bedtime',
  'irregular sleep schedule',
];

type BedtimeKind = BedtimeContentResult['kind'] | 'any';

const BEDTIME_KINDS: ReadonlyArray<{ value: BedtimeKind; label: string }> = [
  { value: 'any', label: 'Any' },
  { value: 'fact', label: 'Calming Fact' },
  { value: 'poem', label: 'Poem' },
  { value: 'story', label: 'Soothing Story' },
];

function sourceBadge(result: { sourceMode: ExaResearchResult['sourceMode']; cached: boolean }) {
  return el(
    'p',
    {},
    el(
      'span',
      { class: 'badge', 'data-mode': result.sourceMode },
      `${SOURCE_MODE_LABELS[result.sourceMode]}${result.cached ? ' · cached' : ''}`,
    ),
  );
}

function citationEntry(citation: ExaCitation): HTMLElement {
  const provenance = [
    citation.domain,
    citation.publishedDate,
    citation.isReputableSource ? 'recognised health source' : 'unverified source',
  ];
  return el(
    'li',
    { class: 'entry' },
    externalLink(citation.url, citation.title),
    el('p', { class: 'hint' }, provenance.filter(Boolean).join(' · ')),
    el('p', {}, citation.snippet),
  );
}

interface TabDefinition {
  id: string;
  label: string;
  panel: HTMLElement;
}

/** A keyboard-navigable tab set: arrow keys move between tabs. */
function tabs(definitions: TabDefinition[]): HTMLElement {
  const tabButtons = definitions.map(({ id, label }) =>
    button(label, () => select(id), {
      class: 'tab',
      role: 'tab',
      id: `tab-${id}`,
      'aria-controls': `panel-${id}`,
    }),
  );

  function select(selectedId: string): void {
    definitions.forEach(({ id, panel }, index) => {
      const selected = id === selectedId;
      tabButtons[index].setAttribute('aria-selected', String(selected));
      tabButtons[index].tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    });
  }

  const tabList = el('div', { class: 'tab-list', role: 'tablist' }, ...tabButtons);
  tabButtons.forEach((tab, current) => {
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return;
      }
      const step = event.key === 'ArrowRight' ? 1 : -1;
      const next = (current + step + definitions.length) % definitions.length;
      select(definitions[next].id);
      tabButtons[next].focus();
    });
  });

  for (const { id, panel } of definitions) {
    panel.id = `panel-${id}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `tab-${id}`);
  }
  select(definitions[0].id);
  return el('div', {}, tabList, ...definitions.map(({ panel }) => panel));
}

/** Exa-backed sleep research and calm bedtime reading. */
export function createCompanion(): View {
  let model: ViewModel | null = null;
  const mareSlot = el('div', {});

  function mareIsAllowed(): boolean {
    return (
      model !== null &&
      allowsMareCameo({
        distressed: model.distressed,
        playfulMode: model.dashboard.profile.playfulMode,
        nightMode: model.nightMode,
      })
    );
  }

  function showMare(cameo: ExaResearchResult['cameo']): void {
    if (!cameo || !mareIsAllowed()) {
      mareSlot.replaceChildren();
      return;
    }
    const portrait = el('div', { class: 'mare-portrait' });
    setTrustedSvg(portrait, renderMarePortraitSvg());
    mareSlot.replaceChildren(
      el(
        'aside',
        { class: 'mare-cameo', 'aria-label': 'Chief Safety Mare interruption' },
        portrait,
        el(
          'div',
          {},
          el('p', { class: 'eyebrow' }, `Chief Safety Mare · ${cameo.dossierLabel}`),
          el('p', { class: 'mare-line' }, `“${cameo.mareLine}”`),
          el(
            'p',
            { class: 'stablekeeper' },
            el('strong', {}, 'Stablekeeper: '),
            cameo.stablekeeperOverrule,
          ),
          button('Back to your pasture', () => mareSlot.replaceChildren(), {
            class: 'button button-quiet',
          }),
        ),
      ),
    );
  }

  // Sleep research
  const obstacle = el('input', { type: 'text', maxlength: 200, autocomplete: 'off' });
  const obstacleField = field(
    'What is getting in the way?',
    obstacle,
    'Sent to Exa as a short topic search. Leave out names and private details.',
  );
  const researchSubmit = el('button', { type: 'submit', class: 'button button-primary' }, 'Search');
  const researchStatus = statusLine();
  const researchResults = el('div', { class: 'results', 'aria-live': 'polite' });
  const researchForm = el(
    'form',
    { novalidate: true },
    obstacleField.element,
    el(
      'div',
      { class: 'chip-group' },
      ...OBSTACLE_SUGGESTIONS.map((suggestion) =>
        button(
          suggestion,
          () => {
            obstacle.value = suggestion;
            obstacle.focus();
          },
          { class: 'chip-button' },
        ),
      ),
    ),
    el('div', { class: 'actions' }, researchSubmit),
    researchStatus.element,
  );

  function showResearch(result: ExaResearchResult): void {
    showMare(result.cameo);
    researchResults.replaceChildren(
      sourceBadge(result),
      ...(result.fallbackNotice ? [el('p', { class: 'notice' }, result.fallbackNotice)] : []),
      el('h3', {}, 'What the sources say'),
      el('p', {}, result.evidenceSummary),
      el('p', { class: 'hint' }, el('strong', {}, 'Uncertainty: '), result.uncertaintyNote),
      ...(result.professionalHelpNote
        ? [el('p', { class: 'support-note' }, result.professionalHelpNote)]
        : []),
      el('ul', { class: 'entry-list' }, ...result.citations.map(citationEntry)),
    );
  }

  researchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = obstacle.value.trim();
    obstacleField.setError(query ? null : 'Describe the obstacle, or pick a suggestion.');
    if (!query) {
      return;
    }
    void runOnce(researchSubmit, researchStatus, async () => {
      researchStatus.show('Fetching sources…');
      mareSlot.replaceChildren();
      showResearch(await api.research(query, model?.distressed ?? false));
      researchStatus.clear();
    });
  });

  // Bedtime companion
  const interest = el('input', { type: 'text', maxlength: 100, autocomplete: 'off' });
  const kind = el(
    'select',
    {},
    ...BEDTIME_KINDS.map(({ value, label }) => el('option', { value }, label)),
  );
  const bedtimeSubmit = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Read me something',
  );
  const bedtimeStatus = statusLine();
  const reading = el('div', { class: 'results', 'aria-live': 'polite' });
  const bedtimeForm = el(
    'form',
    { novalidate: true },
    field('Something you like (optional)', interest, 'For example: tide pools, old maps, moss.')
      .element,
    field('Kind', kind).element,
    el('div', { class: 'actions' }, bedtimeSubmit),
    bedtimeStatus.element,
  );

  function showReading(result: BedtimeContentResult): void {
    reading.replaceChildren(
      el(
        'article',
        { class: 'reading', 'data-kind': result.kind },
        el('h3', {}, result.title),
        ...result.body.split(/\n{2,}/).map((paragraph) => el('p', {}, paragraph)),
        result.citation &&
          el(
            'p',
            { class: 'hint' },
            'Source: ',
            externalLink(result.citation.url, result.citation.title),
          ),
        el('p', { class: 'hint' }, result.rightsNote),
        result.fallbackNotice && el('p', { class: 'notice' }, result.fallbackNotice),
        sourceBadge(result),
      ),
    );
  }

  bedtimeForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const selected = BEDTIME_KINDS.find(({ value }) => value === kind.value);
    void runOnce(bedtimeSubmit, bedtimeStatus, async () => {
      bedtimeStatus.show('Fetching something quiet…');
      showReading(await api.findBedtimeContent(interest.value.trim(), selected?.value ?? 'any'));
      bedtimeStatus.clear();
    });
  });

  const element = el(
    'section',
    { class: 'card companion-card' },
    el('h2', {}, 'Research & bedtime companion'),
    tabs([
      {
        id: 'research',
        label: 'Sleep Research',
        panel: el('div', {}, researchForm, mareSlot, researchResults),
      },
      {
        id: 'bedtime',
        label: 'Bedtime Companion',
        panel: el('div', {}, bedtimeForm, reading),
      },
    ]),
  );

  return {
    element,
    render(next) {
      model = next;
      // A cameo already on screen leaves as soon as the mood no longer allows it.
      if (!mareIsAllowed()) {
        mareSlot.replaceChildren();
      }
    },
  };
}
