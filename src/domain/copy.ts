import { isInvoluntary, stageLabel } from './progression';
import type {
  SleepReport,
  UserProfile,
  CheckInFeedback,
  AvatarState,
  CapturedIdea,
  SupportTone,
} from './types';

function duration(minutes: number) {
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function factualSummary(report: SleepReport) {
  const delta = (report.scoreAfterHundredths - report.scoreBeforeHundredths) / 100;
  const stage =
    report.stageAfter === report.stageBefore
      ? `${stageLabel(report.stageAfter)} held`
      : `${stageLabel(report.stageBefore)} → ${stageLabel(report.stageAfter)}`;
  return `${duration(report.durationMinutes)} vs ${duration(report.goalMinutesSnapshot)} goal · quality ${report.quality}/5 · score ${(report.scoreAfterHundredths / 100).toFixed(2)} (${delta > 0 ? '+' : ''}${delta.toFixed(2)}) · ${stage}.`;
}

function supportMessage(
  report: SleepReport,
  tone: SupportTone,
  recommendProfessionalSupport: boolean,
) {
  const poor = report.deltaPoints < 0;
  let stablekeeperMessage: string;
  let tonightNextStep: string;
  if (tone === 'compassionate') {
    stablekeeperMessage = poor
      ? 'That sounds hard. You did nothing wrong, and it’s okay to take things gently today.'
      : 'I’m glad you checked in. Give yourself room to rest today.';
    tonightNextStep = recommendProfessionalSupport
      ? 'Since this keeps happening, consider talking with a doctor or sleep specialist for support.'
      : 'If you can, set aside a quiet moment for yourself tonight.';
  } else if (tone === 'gentle') {
    stablekeeperMessage = 'Thanks for checking in. There’s room to start fresh tonight.';
    tonightNextStep = 'Choose one quiet activity before bed.';
  } else if (report.deltaPoints > 0) {
    stablekeeperMessage = 'The stable approves. Even the little robot has tucked itself in.';
    tonightNextStep = 'Repeat one thing that helped you settle last night.';
  } else if (report.causeCategory === 'ai_rabbit_hole') {
    stablekeeperMessage = 'I’m an AI asking you to use less AI. The irony keeps me up too.';
    tonightNextStep = 'Save one next step, shut the lid and let the agents chew hay until morning.';
  } else {
    stablekeeperMessage = 'I’ve put the bots out to pasture. They can wait their turn.';
    tonightNextStep = 'Leave tomorrow’s list on paper and give yourself a quiet evening.';
  }
  return { stablekeeperMessage, tonightNextStep };
}

export function buildCheckInFeedback(
  report: SleepReport,
  avatar: AvatarState,
  profile: UserProfile,
  recurringInsomnia = false,
): CheckInFeedback {
  const compassionate = isInvoluntary(report.causeCategory);
  const tone = compassionate ? 'compassionate' : profile.playfulMode ? 'playful' : 'gentle';
  const recommendProfessionalSupport =
    compassionate &&
    (avatar.recentPoorInvoluntaryCount >= 2 ||
      (recurringInsomnia && report.causeCategory === 'insomnia' && report.quality <= 2));
  const poor = report.deltaPoints < 0;
  const noNotes = !report.interruptionNote && !report.aiUsageNote && !report.helpfulNote;
  return {
    tone,
    factualSummary: factualSummary(report),
    ...supportMessage(report, tone, recommendProfessionalSupport),
    clarificationPrompt:
      poor && report.causeCategory === 'other' && noNotes
        ? 'Was there anything in particular that kept you awake?'
        : null,
    recommendProfessionalSupport,
    stageChanged: report.stageBefore !== report.stageAfter,
  };
}

export function buildIdeaClosureMessage(
  idea: CapturedIdea,
  profile: UserProfile,
  isNight: boolean,
) {
  const saved = `“${idea.title.slice(0, 60)}” is safe in your Morning Inbox.`;
  if (!isNight) return `${saved} Your first step is saved for later.`;
  return (
    saved +
    (profile.playfulMode
      ? ' Gate latched, agents asleep. Goodnight.'
      : ' It can wait until morning. Goodnight.')
  );
}
