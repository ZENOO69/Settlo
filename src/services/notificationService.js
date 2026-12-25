const { queryOne, queryAll, runSql } = require('../db/connection');
const { emitEvent } = require('./socketService');
const { sendEmail } = require('./emailService');
const { escapeHtml } = require('../middleware/validate');
const logger = require('../config/logger');

async function createNotification({
  userId,
  type,
  title,
  body,
  link = null,
  metadata = {},
  dedupKey = null,
  sendEmailToo = false,
}) {
  try {
    if (dedupKey) {
      const exists = queryOne('SELECT id FROM notifications WHERE dedup_key = ?', [dedupKey]);
      if (exists) return null;
    }

    const prefs = queryOne('SELECT notify_email, notify_in_app FROM user_preferences WHERE user_id = ?', [userId]);
    const allowInApp = !prefs || prefs.notify_in_app !== 0;

    let notification = null;
    if (allowInApp) {
      const res = runSql(
        `INSERT INTO notifications (user_id, type, title, body, link, metadata_json, dedup_key)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, type, title, body, link, JSON.stringify(metadata), dedupKey]
      );
      notification = queryOne('SELECT * FROM notifications WHERE id = ?', [Number(res.lastInsertRowid)]);
      emitEvent(`user:${userId}`, 'notification:created', { notification });
    }

    if (sendEmailToo && (!prefs || prefs.notify_email !== 0)) {
      const user = queryOne('SELECT email, full_name FROM users WHERE id = ?', [userId]);
      if (user && user.email) {
        await sendEmail({
          to: user.email,
          subject: `SETTLO: ${title}`,
          html: `<p>Hi ${escapeHtml(user.full_name)},</p><p><strong>${escapeHtml(title)}</strong></p><p>${escapeHtml(body)}</p>${link ? `<p><a href="${escapeHtml(link)}">View details on SETTLO</a></p>` : ''}`,
          text: `${title}\n\n${body}${link ? `\n\n${link}` : ''}`,
        });
      }
    }

    return notification;
  } catch (err) {
    logger.error('Failed to create notification', { userId, type, error: err.message });
    return null;
  }
}

function notifyAdmins(type, title, body, link = '/admin', metadata = {}) {
  const admins = queryAll(
    `SELECT u.id FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name = 'admin' AND u.status = 'active' AND u.deleted_at IS NULL`
  );
  for (const admin of admins) {
    createNotification({ userId: admin.id, type, title, body, link, metadata });
  }
}

module.exports = { createNotification, notifyAdmins };
