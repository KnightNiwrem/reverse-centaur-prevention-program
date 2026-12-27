import { isInvoluntary, stageLabel } from './progression';
import type {
  AvatarStage,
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

const stageLines = {
  reverse_centaur: {
    entered: 'Full horse head achieved. AI has the reins. Time to close the lid.',
    held: 'The glasses are still crooked. The horse has agreed to a screen break.',
    improving: 'Still a horse head, but one ear has turned toward the pillow.',
  },
  horse_headed_apprentice: {
    entered: 'Your fourth subagent spawned a fifth. The pillow has requested a word.',
    held: 'The pillow is giving that “one more prompt” note a very long look.',
    improving: 'One sticky note left, and the pillow is winning.',
  },
  human: {
    entered: 'Back on two feet. The cardigan still fits.',
    held: 'Two feet, two slippers. Everything accounted for.',
    improving: 'Human again. Nice to have your hands back on the reins.',
  },
  centaur_in_training: {
    entered: 'A little wobble in the stride. Your hooves are still under you.',
    held: 'Those sneakers have officially requested a bigger size.',
    improving: 'Hooves outgrowing your sneakers. The stable approves.',
  },
  true_centaur: {
    entered: 'Four steady hooves and a napping robot. You’re back in command.',
    held: 'Four steady hooves. The little robot has tucked itself in.',
    improving: 'Four steady hooves and a napping robot. You’re back in command.',
  },
} satisfies Record<AvatarStage, Record<'entered' | 'held' | 'improving', string>>;

function stageMessage(report: SleepReport) {
  const lines = stageLines[report.stageAfter];
  if (report.stageAfter === report.stageBefore)
    return report.stageAfter === 'reverse_centaur' && report.deltaPoints > 0
      ? lines.improving
      : lines.held;
  return report.deltaPoints > 0 ? lines.improving : lines.entered;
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
      ? 'Keep tonight low-pressure. No targets, just a quiet room.'
      : 'If you can, set aside a quiet moment for yourself tonight.';
  } else if (tone === 'gentle') {
    stablekeeperMessage = 'Thanks for checking in. There’s room to start fresh tonight.';
    tonightNextStep = 'Choose one quiet activity before bed.';
  } else {
    stablekeeperMessage = stageMessage(report);
    tonightNextStep =
      report.deltaPoints > 0
        ? 'Repeat one thing that helped you settle last night.'
        : report.causeCategory === 'ai_rabbit_hole'
          ? 'Save one next step, shut the lid and let the agents chew hay until morning.'
          : 'Leave tomorrow’s list on paper and give yourself a quiet evening.';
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

export function concerningSleep(message: string) {
  return /(?:haven['’]?t slept|no sleep|(?:can['’]?t|cannot|unable to) sleep|barely slept|not slept).{0,30}(?:days|nights|weeks|months|again)|every night|night after night|(?:repeated|recurring|persistent) (?:sleep|difficulty|insomnia)|chronic|gasping|stop(?:ped|s)? breathing|choking|(?:insomnia|sleep).{0,30}(?:for weeks|for months|keeps happening|for .{1,12} nights|again)/i.test(
    message,
  );
}

export function distressSignal(message: string) {
  return (
    concerningSleep(message) ||
    /insomnia|illness|emergency|distress|poor sleep|slept (?:badly|poorly)|unable to sleep|cannot sleep|no sleep|barely slept|panic|grief|pain|depress|sick|terrified|desperate|involuntary|not by choice|couldn['’]?t sleep|can['’]?t sleep|haven['’]?t slept|anxiety|anxious|hospital|bereavement|\bill\b/i.test(
      message,
    )
  );
}
