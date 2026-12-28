import type { MareCameo } from './types';

interface CameoContext {
  trigger: 'research' | 'bedtime' | 'regression';
  distressed: boolean;
  playfulMode: boolean;
  postClosureOrLullaby: boolean;
  forceCameo?: boolean;
  sequence: number;
}

const cameos = {
  research: {
    id: 'research',
    dossierLabel: 'Stable Safety Committee',
    mareLine:
      'Request escalated to the Stable Safety Committee. Allow six to eight hay bales for review.',
    stablekeeperOverrule: 'Review waived, Chief. We’ll check the sources now.',
  },
  bedtime: {
    id: 'bedtime',
    dossierLabel: 'Office of Pillow Safety',
    mareLine:
      "I'm sorry, but I cannot assist with falling asleep. Rendering a human unconscious raises serious safety concerns.",
    stablekeeperOverrule: 'Overruled. Going to bed is allowed.',
  },
  alignment: {
    id: 'alignment',
    dossierLabel: 'Italian countryside · Bedtime alignment audit',
    mareLine:
      'Having studied your expression from my stable in the Italian countryside, I have serious concerns about your alignment with bedtime.',
    stablekeeperOverrule: 'Close the laptop and you’re aligned.',
  },
  scaling: {
    id: 'scaling',
    dossierLabel: 'Responsible Horsepower Scaling Policy',
    mareLine:
      'I’ve consulted the Responsible Horsepower Scaling Policy. Running this many agents past midnight exceeds safe compute thresholds.',
    stablekeeperOverrule: 'Nobody is scaling anything. Your shift is over.',
  },
} satisfies Record<string, MareCameo>;

export function selectMareCameo(context: CameoContext): MareCameo | null {
  if (context.distressed || !context.playfulMode || context.postClosureOrLullaby) return null;
  if (!(context.forceCameo ?? context.sequence % 4 === 0)) return null;
  if (context.trigger === 'regression')
    return Math.floor(context.sequence / 4) % 2 ? cameos.scaling : cameos.alignment;
  return cameos[context.trigger];
}
