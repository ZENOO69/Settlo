const { withTransaction, queryAll, runSql } = require('../db/connection');
const { emitToRooms } = require('./socketService');
const { createNotification } = require('./notificationService');
const logger = require('../config/logger');

let timerHandle = null;

function releaseExpiredBedHolds() {
  const expiredBeds = queryAll(
    `SELECT id, property_id, held_by_user_id, current_booking_id
     FROM beds
     WHERE status = 'held' AND hold_expires_at IS NOT NULL AND hold_expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  );

  if (expiredBeds.length === 0) return 0;

  const touchedProperties = new Set();
  const touchedUsers = new Set();

  withTransaction((db) => {
    for (const bed of expiredBeds) {
      db.prepare(
        `UPDATE beds SET status = 'available', held_by_user_id = NULL, hold_expires_at = NULL, current_booking_id = NULL,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'held'`
      ).run(bed.id);

      db.prepare(
        `UPDATE property_bookings SET status = 'expired', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE bed_id = ? AND status = 'pending_payment' AND hold_expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
      ).run(bed.id);

      touchedProperties.add(bed.property_id);
      if (bed.held_by_user_id) touchedUsers.add(bed.held_by_user_id);
    }

    for (const propId of touchedProperties) {
      const avail = db.prepare(
        `SELECT COUNT(*) as c FROM beds b JOIN rooms r ON r.id = b.room_id
         WHERE b.property_id = ? AND r.is_active = 1 AND b.status = 'available'`
      ).get(propId).c;
      db.prepare(
        `UPDATE properties SET available_beds_cached = ?, last_availability_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).run(avail, propId);
    }
  });

  for (const propId of touchedProperties) {
    emitToRooms(['public', `property:${propId}`], 'bed:availability_changed', { propertyId: propId, reason: 'hold_expired' });
  }
  for (const userId of touchedUsers) {
    createNotification({
      userId,
      type: 'booking_expired',
      title: 'Temporary bed hold expired',
      body: 'Your pending stay reservation timed out and the bed was released.',
      link: '/stays',
    });
  }

  return expiredBeds.length;
}

function runScheduledReminders() {
  // Upcoming visits in next 24h (idempotent via dedupKey)
  const upcomingVisits = queryAll(
    `SELECT pv.id, pv.user_id, pv.scheduled_at, p.name as property_name, p.slug
     FROM property_visits pv
     JOIN properties p ON p.id = pv.property_id
     WHERE pv.status = 'confirmed'
       AND pv.scheduled_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       AND pv.scheduled_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+24 hours')`
  );

  for (const v of upcomingVisits) {
    createNotification({
      userId: v.user_id,
      type: 'visit_reminder',
      title: `Upcoming visit: ${v.property_name}`,
      body: `Reminder: Your property visit is scheduled for ${v.scheduled_at}.`,
      link: `/stays/${v.slug}`,
      dedupKey: `visit_reminder:${v.id}`,
    });
  }

  // Subscriptions expiring within 3 days
  const expiringSubs = queryAll(
    `SELECT ms.id, ms.user_id, ms.end_date, mp.name as plan_name
     FROM meal_subscriptions ms
     JOIN meal_plans mp ON mp.id = ms.meal_plan_id
     WHERE ms.status = 'active'
       AND date(ms.end_date) >= date('now')
       AND date(ms.end_date) <= date('now', '+3 days')`
  );

  for (const s of expiringSubs) {
    createNotification({
      userId: s.user_id,
      type: 'subscription_expiring',
      title: 'Meal subscription renewing soon',
      body: `Your ${s.plan_name} ends on ${s.end_date}. Renew anytime from your account.`,
      link: '/account',
      dedupKey: `sub_expiring:${s.id}:${s.end_date}`,
    });
  }

  // Expire outdated provider offers
  runSql(
    `UPDATE provider_offers SET status = 'expired', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE status = 'pending' AND expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  );
}

function runCycle() {
  try {
    releaseExpiredBedHolds();
    runScheduledReminders();
  } catch (err) {
    logger.error('Scheduler cycle failed', { error: err.message });
  }
}

function startScheduler(intervalMs = 30000) {
  if (timerHandle) return;
  timerHandle = setInterval(runCycle, intervalMs);
  timerHandle.unref();
  logger.info('Background scheduler started', { intervalMs });
}

function stopScheduler() {
  if (timerHandle) {
    clearInterval(timerHandle);
    timerHandle = null;
  }
}

module.exports = {
  releaseExpiredBedHolds,
  runScheduledReminders,
  runCycle,
  startScheduler,
  stopScheduler,
};
