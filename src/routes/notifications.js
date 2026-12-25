const express = require('express');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');
const { queryAll, queryOne, withTransaction, runSql } = require('../db/connection');
const { cleanStr, toPosInt } = require('../middleware/validate');
const { emitEvent, emitToRooms } = require('../services/socketService');
const { notifyAdmins } = require('../services/notificationService');

const router = express.Router();

// ---------- NOTIFICATIONS ----------
router.get('/notifications', requireAuth, (req, res) => {
  const rows = queryAll(
    'SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50',
    [req.user.id]
  );
  const unreadCount = rows.filter((r) => !r.is_read).length;
  return res.json({ notifications: rows, unreadCount });
});

router.post('/notifications/:id/read', requireAuth, (req, res) => {
  runSql(
    `UPDATE notifications SET is_read = 1, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ? AND user_id = ?`,
    [req.params.id, req.user.id]
  );
  emitEvent(`user:${req.user.id}`, 'notification:read', { notificationId: Number(req.params.id) });
  return res.json({ read: true });
});

router.post('/notifications/read-all', requireAuth, (req, res) => {
  runSql(
    `UPDATE notifications SET is_read = 1, read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE user_id = ? AND is_read = 0`,
    [req.user.id]
  );
  emitEvent(`user:${req.user.id}`, 'notification:read', { all: true });
  return res.json({ readAll: true });
});

router.put('/notification-preferences', requireAuth, (req, res) => {
  runSql(
    `UPDATE user_preferences SET notify_email = ?, notify_in_app = ?, notify_push = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE user_id = ?`,
    [req.body.notifyEmail === false ? 0 : 1, req.body.notifyInApp === false ? 0 : 1, req.body.notifyPush ? 1 : 0, req.user.id]
  );
  return res.json({ saved: true });
});

// ---------- CONVERSATIONS & PRIVATE MESSAGING ----------
router.get('/conversations', requireAuth, (req, res) => {
  const convs = queryAll(
    `SELECT c.*, (SELECT body FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_message,
            (SELECT created_at FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_message_at
     FROM conversations c
     JOIN conversation_members cm ON cm.conversation_id = c.id
     WHERE cm.user_id = ?
     ORDER BY COALESCE(last_message_at, c.created_at) DESC`,
    [req.user.id]
  ).map((c) => ({
    ...c,
    members: queryAll(
      `SELECT u.id, u.full_name FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id = ?`,
      [c.id]
    ),
  }));
  return res.json({ conversations: convs });
});

router.get('/conversations/:id/messages', requireAuth, (req, res) => {
  const convId = toPosInt(req.params.id, null);
  const member = queryOne('SELECT 1 as ok FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [convId, req.user.id]);
  if (!member) return res.status(403).json({ error: 'Not a participant in this conversation.' });
  const messages = queryAll(
    `SELECT m.*, u.full_name as sender_name FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? ORDER BY m.id ASC LIMIT 200`,
    [convId]
  );
  return res.json({ messages });
});

router.post('/conversations/:id/messages', requireAuth, (req, res) => {
  const convId = toPosInt(req.params.id, null);
  const body = cleanStr(req.body.body, 1500);
  if (!convId || !body) return res.status(400).json({ error: 'Message text is required.' });

  const member = queryOne('SELECT 1 as ok FROM conversation_members WHERE conversation_id = ? AND user_id = ?', [convId, req.user.id]);
  if (!member) return res.status(403).json({ error: 'Not a participant in this conversation.' });

  const resIns = runSql('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)', [convId, req.user.id, body]);
  const msg = queryOne(
    `SELECT m.*, u.full_name as sender_name FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?`,
    [Number(resIns.lastInsertRowid)]
  );

  const otherMembers = queryAll('SELECT user_id FROM conversation_members WHERE conversation_id = ?', [convId]).map((m) => `user:${m.user_id}`);
  emitToRooms(otherMembers, 'message:received', { conversationId: convId, message: msg });
  return res.status(201).json({ message: msg });
});

// ---------- SUPPORT TICKETS ----------
router.get('/support', requireAuth, (req, res) => {
  const tickets = queryAll(
    `SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC`,
    [req.user.id]
  ).map((t) => ({
    ...t,
    messages: queryAll(
      `SELECT sm.*, u.full_name as sender_name FROM support_messages sm JOIN users u ON u.id = sm.sender_id WHERE sm.ticket_id = ? ORDER BY sm.id ASC`,
      [t.id]
    ),
  }));
  return res.json({ tickets });
});

router.post('/support', requireAuth, (req, res) => {
  const category = ['booking', 'payment', 'food', 'provider', 'account', 'safety', 'other'].includes(req.body.category)
    ? req.body.category
    : 'other';
  const subject = cleanStr(req.body.subject, 160);
  const body = cleanStr(req.body.body, 2000);
  if (!subject || !body) return res.status(400).json({ error: 'Subject and description are required.' });

  const ticketCode = `SUP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const ticketId = withTransaction((db) => {
    const resIns = db.prepare(
      `INSERT INTO support_tickets (ticket_code, user_id, category, subject, status, priority, related_order_id)
       VALUES (?, ?, ?, ?, 'open', ?, ?)`
    ).run(ticketCode, req.user.id, category, subject, req.body.priority === 'urgent' ? 'urgent' : 'normal', toPosInt(req.body.relatedOrderId, null));
    const id = Number(resIns.lastInsertRowid);
    db.prepare(`INSERT INTO support_messages (ticket_id, sender_id, is_staff, body) VALUES (?, ?, 0, ?)`).run(id, req.user.id, body);
    return id;
  });

  const ticket = queryOne('SELECT * FROM support_tickets WHERE id = ?', [ticketId]);
  emitEvent('admin', 'report:submitted', { ticket });
  notifyAdmins('support_ticket', `New support ticket ${ticketCode}`, subject, '/admin');

  return res.status(201).json({ ticket });
});

router.post('/support/:ticketId/reply', requireAuth, (req, res) => {
  const ticketId = toPosInt(req.params.ticketId, null);
  const body = cleanStr(req.body.body, 2000);
  if (!ticketId || !body) return res.status(400).json({ error: 'Reply text is required.' });

  const isAdmin = req.user.roles.includes('admin');
  const ticket = queryOne('SELECT * FROM support_tickets WHERE id = ?', [ticketId]);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
  if (!isAdmin && ticket.user_id !== req.user.id) return res.status(403).json({ error: 'Forbidden.' });

  runSql(`INSERT INTO support_messages (ticket_id, sender_id, is_staff, body) VALUES (?, ?, ?, ?)`, [ticketId, req.user.id, isAdmin ? 1 : 0, body]);
  runSql(`UPDATE support_tickets SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`, [ticketId]);

  emitToRooms([`user:${ticket.user_id}`, 'admin'], 'support:updated', { ticketId });
  return res.status(201).json({ replied: true });
});

module.exports = router;
