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
      ? `Still ${stageLabel(report.stageAfter)}`
      : `${stageLabel(report.stageBefore)} → ${stageLabel(report.stageAfter)}`;
  return `${duration(report.durationMinutes)} vs ${duration(report.goalMinutesSnapshot)} goal · quality ${report.quality}/5 · score ${(report.scoreAfterHundredths / 100).toFixed(2)} (${delta > 0 ? '+' : ''}${delta.toFixed(2)}) · ${stage}.`;
}

const stageLines = {
  reverse_centaur: {
    entered: 'Full horse head. Time to take back your nights.',
    held: 'Full horse head hangs on. Give yourself an earlier off-ramp tonight.',
    improving: 'Heading the right way — one solid night down.',
  },
  horse_headed_apprentice: {
    entered: 'A pair of horse ears just showed up. Sleep is starting to slip.',
    held: 'Ears still on. Tonight’s a good night to start losing them.',
    improving: 'Less horse. More you. Keep going.',
  },
  human: {
    entered: 'Back to plain Human. One rough night doesn’t define your progress.',
    held: 'No horse developments to report.',
    improving: 'Human again. Good to have your hands back on the reins.',
  },
  centaur_in_training: {
    entered: 'A slight dip. Still more centaur than not.',
    held: 'True Centaur is within reach.',
    improving: 'You’re starting to look like the one in charge.',
  },
  true_centaur: {
    entered: 'True Centaur unlocked. Well rested, clear-headed, and firmly in command.',
    held: 'Your AI works for you. You actually slept. Show-off.',
    improving: 'True Centaur unlocked. Well rested, clear-headed, and firmly in command.',
  },
} satisfies Record<AvatarStage, Record<'entered' | 'held' | 'improving', string>>;

function stageMessage(report: SleepReport) {
  const lines = stageLines[report.stageAfter];
  if (report.stageAfter === report.stageBefore) {
    if (report.stageAfter === 'reverse_centaur') {
      if (report.deltaPoints > 0) return lines.improving;
      if (report.causeCategory === 'ai_rabbit_hole')
        return 'Your agents can survive one night without you.';
    }
    return lines.held;
  }
  if (report.deltaPoints > 0) return lines.improving;
  if (report.stageAfter === 'horse_headed_apprentice' && report.causeCategory === 'ai_rabbit_hole')
    return 'Your eighth agent just spawned its ninth. You’ve earned a pair of horse ears.';
  return lines.entered;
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
    stablekeeperMessage =
      report.deltaPoints > 0
        ? 'Sounds like a better night. Thanks for checking in.'
        : 'Thanks for checking in. Tonight is a fresh start.';
    tonightNextStep =
      report.deltaPoints > 0
        ? 'Keep whatever helped you settle that night.'
        : 'Pick one quiet wind-down activity before bed.';
  } else {
    stablekeeperMessage = stageMessage(report);
    tonightNextStep =
      report.deltaPoints > 0
        ? 'Stick with whatever helped you wind down that night.'
        : report.causeCategory === 'ai_rabbit_hole'
          ? 'Write down one next step, close the laptop, and let your agents wait until morning.'
          : 'Write tomorrow’s list down early and give yourself a quiet evening.';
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
  if (!isNight) return `${saved} Your first step is ready when you are.`;
  return (
    saved +
    (profile.playfulMode
      ? ' Nothing else to do tonight. Goodnight.'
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
