const { Server } = require('socket.io');
const cookie = require('cookie');
const { loadSessionUser, SESSION_COOKIE } = require('../middleware/auth');
const { queryAll, runSql } = require('../db/connection');
const { env } = require('../config/env');
const logger = require('../config/logger');

let ioInstance = null;

function parseCookies(cookieHeader) {
  if (!cookieHeader) return {};
  try {
    // Simple zero-extra-dependency cookie parser compatible with cookie-parser format
    return cookieHeader.split(';').reduce((acc, part) => {
      const idx = part.indexOf('=');
      if (idx === -1) return acc;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) acc[k] = decodeURIComponent(v);
      return acc;
    }, {});
  } catch {
    return {};
  }
}

function getAuthorizedRoomsForUser(user) {
  const rooms = ['public'];
  if (!user) return rooms;
  rooms.push(`user:${user.id}`);
  if (user.provider && user.provider.id) {
    rooms.push(`provider:${user.provider.id}`);
  }
  if (user.roles && user.roles.includes('admin')) {
    rooms.push('admin');
  }
  return rooms;
}

function initSocketServer(httpServer) {
  ioInstance = new Server(httpServer, {
    cors: {
      origin: env.corsAllowedOrigins,
      credentials: true,
    },
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  ioInstance.use((socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie || '');
      const fakeReq = { cookies };
      const loaded = loadSessionUser(fakeReq);
      socket.data.user = loaded ? loaded.user : null;
      socket.data.session = loaded ? loaded.session : null;
      socket.data.authorizedRooms = new Set(getAuthorizedRoomsForUser(socket.data.user));
      return next();
    } catch (err) {
      logger.error('Socket auth handshake error', { error: err.message });
      socket.data.user = null;
      socket.data.authorizedRooms = new Set(['public']);
      return next();
    }
  });

  ioInstance.on('connection', (socket) => {
    for (const room of socket.data.authorizedRooms) {
      socket.join(room);
    }

    socket.on('subscribe:listing', ({ type, id } = {}) => {
      const numId = Number(id);
      if (!Number.isInteger(numId) || numId <= 0) return;
      if (type === 'property') {
        const room = `property:${numId}`;
        socket.join(room);
        socket.data.authorizedRooms.add(room);
      } else if (type === 'mess') {
        const room = `mess:${numId}`;
        socket.join(room);
        socket.data.authorizedRooms.add(room);
      }
    });

    socket.on('unsubscribe:listing', ({ type, id } = {}) => {
      const numId = Number(id);
      if (!Number.isInteger(numId) || numId <= 0) return;
      if (type === 'property' || type === 'mess') {
        const room = `${type}:${numId}`;
        socket.leave(room);
        socket.data.authorizedRooms.delete(room);
      }
    });

    // Synchronize missed events after reconnection without exposing unauthorized rooms
    socket.on('sync:missed', ({ lastEventId = 0 } = {}, ack) => {
      try {
        const sinceId = Math.max(0, Number(lastEventId) || 0);
        const allowed = Array.from(socket.data.authorizedRooms);
        if (allowed.length === 0) {
          if (typeof ack === 'function') ack({ events: [] });
          return;
        }
        const placeholders = allowed.map(() => '?').join(', ');
        const rows = queryAll(
          `SELECT id, event_name, room_key, payload_json, created_at
           FROM realtime_events
           WHERE id > ? AND room_key IN (${placeholders})
           ORDER BY id ASC
           LIMIT 200`,
          [sinceId, ...allowed]
        );
        const events = rows.map((r) => ({
          eventId: r.id,
          event: r.event_name,
          room: r.room_key,
          data: JSON.parse(r.payload_json),
          ts: r.created_at,
        }));
        if (typeof ack === 'function') ack({ events });
        else socket.emit('sync:batch', { events });
      } catch (err) {
        logger.error('Socket missed-sync error', { error: err.message });
        if (typeof ack === 'function') ack({ events: [], error: 'Sync failed' });
      }
    });
  });

  logger.info('Socket.IO real-time engine initialized');
  return ioInstance;
}

/**
 * Persist and emit an event strictly AFTER a database commit has succeeded.
 */
function emitEvent(roomKey, eventName, data = {}) {
  try {
    const ts = new Date().toISOString();
    const payloadJson = JSON.stringify(data);
    const res = runSql(
      `INSERT INTO realtime_events (event_name, room_key, payload_json, created_at) VALUES (?, ?, ?, ?)`,
      [eventName, roomKey, payloadJson, ts]
    );
    const envelope = {
      eventId: Number(res.lastInsertRowid),
      event: eventName,
      room: roomKey,
      data,
      ts,
    };

    if (ioInstance) {
      ioInstance.to(roomKey).emit(eventName, envelope);
    }
    return envelope;
  } catch (err) {
    logger.error('Failed to emit realtime event', { roomKey, eventName, error: err.message });
    return null;
  }
}

function emitToRooms(rooms, eventName, data = {}) {
  const uniqueRooms = Array.from(new Set(rooms.filter(Boolean)));
  for (const r of uniqueRooms) {
    emitEvent(r, eventName, data);
  }
}

function getIo() {
  return ioInstance;
}

module.exports = {
  initSocketServer,
  emitEvent,
  emitToRooms,
  getIo,
  getAuthorizedRoomsForUser,
};
