import type {
  AvatarStage,
  AvatarState,
  SleepReport,
  NightClassification,
  SleepCauseCategory,
} from './types';

const baseline = 5000;
const recentReportLimit = 7;

export function hasRecurringInsomnia(newestFirst: SleepReport[], report: SleepReport) {
  if (report.causeCategory !== 'insomnia') return false;
  const position = newestFirst.findIndex((row) => row.id === report.id);
  return (
    position >= 0 &&
    newestFirst
      .slice(position + 1, position + recentReportLimit)
      .some((row) => row.causeCategory === 'insomnia')
  );
}

const stages = {
  reverse_centaur: ['Reverse Centaur', 'AI Has the Reins'],
  horse_headed_apprentice: ['Horse-Headed Apprentice', 'Slipping the Bridle'],
  human: ['Human', 'Unbridled Human'],
  centaur_in_training: ['Centaur in Training', 'Finding Your Stride'],
  true_centaur: ['True Centaur', 'Human in Command'],
} satisfies Record<AvatarStage, [string, string]>;

export function stageLabel(stage: AvatarStage) {
  return stages[stage][0];
}
function stageTagline(stage: AvatarStage) {
  return stages[stage][1];
}

export function stageForScore(hundredths: number): AvatarStage {
  if (hundredths >= 8000) return 'true_centaur';
  if (hundredths >= 6000) return 'centaur_in_training';
  if (hundredths >= 4000) return 'human';
  if (hundredths >= 2000) return 'horse_headed_apprentice';
  return 'reverse_centaur';
}

export function isInvoluntary(cause: SleepCauseCategory): boolean {
  return cause === 'insomnia' || cause === 'illness' || cause === 'emergency';
}

export function classifyNight(minutes: number, goal: number, quality: number): NightClassification {
  if (minutes * 100 < 60 * goal || quality === 1) return 'very_poor';
  if (minutes * 100 < 85 * goal || quality === 2) return 'poor';
  if (minutes >= goal && quality >= 4) return 'excellent';
  if (minutes >= goal || (minutes * 100 >= 90 * goal && quality >= 4)) return 'good';
  return 'mixed';
}

const points = { very_poor: -20, poor: -15, mixed: 0, good: 15, excellent: 20 };

function nextScore(previous: number, deltaPoints: number) {
  if (deltaPoints === 0) return previous;
  const numerator = 50000 + 8 * (previous - baseline) + deltaPoints * 1000;
  // Negative results clamp to zero regardless of rounding direction.
  return Math.max(0, Math.min(10000, Math.floor((numerator + 5) / 10)));
}

export type SleepEntry = Omit<
  SleepReport,
  | 'classification'
  | 'deltaPoints'
  | 'scoreBeforeHundredths'
  | 'scoreAfterHundredths'
  | 'stageBefore'
  | 'stageAfter'
>;

export function replaySleepHistory(rows: readonly SleepEntry[]) {
  let score = baseline;
  const reports = rows
    .toSorted((a, b) => a.localDate.localeCompare(b.localDate))
    .map((row): SleepReport => {
      const classification = classifyNight(
        row.durationMinutes,
        row.goalMinutesSnapshot,
        row.quality,
      );
      const deltaPoints = points[classification];
      const before = score;
      score = nextScore(before, deltaPoints);
      return {
        ...row,
        classification,
        deltaPoints,
        scoreBeforeHundredths: before,
        scoreAfterHundredths: score,
        stageBefore: stageForScore(before),
        stageAfter: stageForScore(score),
      };
    });
  const last = reports.at(-1);
  const stage = stageForScore(score);
  const avatar: AvatarState = {
    scoreHundredths: score,
    score: score / 100,
    stage,
    stageLabel: stageLabel(stage),
    stageTagline: stageTagline(stage),
    previousStage: last?.stageBefore ?? null,
    lastDeltaHundredths: last ? score - last.scoreBeforeHundredths : 0,
    lastReportDate: last?.localDate ?? null,
    totalReports: reports.length,
    recentPoorInvoluntaryCount: reports
      .slice(-recentReportLimit)
      .filter((row) => row.deltaPoints < 0 && isInvoluntary(row.causeCategory)).length,
  };
  return { reports, avatar };
}
