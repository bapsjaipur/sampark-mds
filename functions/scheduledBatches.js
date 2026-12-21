/**
 * functions/scheduledBatches.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Consolidates all scheduled tasks into 3 Cloud Scheduler jobs (matching
 * Google Cloud's 3 free jobs/month allowance) to eliminate Cloud Scheduler
 * charges and reduce cold-start CPU invocations by ~85%:
 *
 *   1. scheduledMorningBatch (06:05 IST daily)
 *      - Birthday & anniversary summary + in-app bell
 *      - Santo volunteer-birthday report
 *      - Calendar ICS cache rebuild
 *      - Seen notification cleanup
 *      - Weekly Sabha Coverage Digest (Mondays)
 *      - Recurring Sabha generation (Sundays)
 *
 *   2. scheduledNightlyBatch (22:05 IST daily)
 *      - Daily calling report
 *
 *   3. scheduledSabhaTick (every 2 hours)
 *      - Post-sabha attendance reports
 *      - Per-karyakarta batch follow-up lists
 *      - Auto-clear call outcomes after sabha
 *
 * Each batch respects its pause toggle in `settings/app` (editable from
 * Admin Tools → Free Tier Usage).
 * ─────────────────────────────────────────────────────────────────────────────
 */

const { onSchedule } = require('firebase-functions/v2/scheduler');
const { getAppSettings } = require('./lib/appSettings');
const {
  runDailyReport, runPostSabhaReports, runSkBatchReports, runBirthdaySummary,
} = require('./emailJobs')._runners;
const { runSantoVolunteerBirthday } = require('./santoReports');
const { runSabhaDigest } = require('./sabhaDigest');
const { generateUpcomingSabhas } = require('./sabhaScheduler');
const { runOutcomeCleanup } = require('./outcomeCleanup');
const { runNotificationCleanup } = require('./notifications');
const calendarSync = require('./calendarSync');

const REGION = 'us-central1';
const TZ = 'Asia/Kolkata';
const OPTS = { region: REGION, timeZone: TZ, timeoutSeconds: 300, memory: '512MiB' };

async function safeRun(label, fn) {
  try {
    const res = await fn();
    console.log(`[${label}] ok:`, JSON.stringify(res || {}));
  } catch (err) {
    console.error(`[${label}] failed:`, err?.message || err);
  }
}

exports.scheduledMorningBatch = onSchedule({ ...OPTS, schedule: '5 6 * * *' }, async () => {
  const app = await getAppSettings();
  if (app.pauseMorningBatch) {
    console.log('[morningBatch] paused via settings/app.pauseMorningBatch');
    return;
  }

  const now = new Date();
  const istDay = new Date(now.getTime() + 5.5 * 3600000).getUTCDay(); // 0=Sun, 1=Mon

  await safeRun('birthday', () => runBirthdaySummary({ now }));
  await safeRun('santoBirthday', () => runSantoVolunteerBirthday({ now }));
  await safeRun('calendarRebuild', () => calendarSync._internal.rebuild(now));
  await safeRun('notificationCleanup', () => runNotificationCleanup());

  if (istDay === 1) {
    await safeRun('sabhaDigest', () => runSabhaDigest({ now }));
  }
  if (istDay === 0) {
    await safeRun('sabhaGeneration', () => generateUpcomingSabhas({ now }));
  }
});

exports.scheduledNightlyBatch = onSchedule({ ...OPTS, schedule: '5 22 * * *' }, async () => {
  const app = await getAppSettings();
  if (app.pauseNightlyBatch) {
    console.log('[nightlyBatch] paused via settings/app.pauseNightlyBatch');
    return;
  }

  await safeRun('dailyReport', () => runDailyReport({ now: new Date() }));
});

exports.scheduledSabhaTick = onSchedule({ ...OPTS, schedule: '0 */2 * * *' }, async () => {
  const app = await getAppSettings();
  if (app.pauseSabhaTick) {
    console.log('[sabhaTick] paused via settings/app.pauseSabhaTick');
    return;
  }

  const now = new Date();
  await safeRun('postSabha', () => runPostSabhaReports({ now }));
  await safeRun('skBatch', () => runSkBatchReports({ now }));
  await safeRun('outcomeCleanup', () => runOutcomeCleanup({ now }));
});
