let socket = null;
let lastEventId = 0;
const seenEventIds = new Set();
const listeners = new Map();
let activeListingRoom = null;

export function onRealtime(eventName, callback) {
  if (!listeners.has(eventName)) listeners.set(eventName, new Set());
  listeners.get(eventName).add(callback);
  return () => listeners.get(eventName)?.delete(callback);
}

function dispatchEnvelope(eventName, envelope) {
  if (envelope && envelope.eventId) {
    if (seenEventIds.has(envelope.eventId)) return;
    seenEventIds.add(envelope.eventId);
    if (envelope.eventId > lastEventId) lastEventId = envelope.eventId;
    if (seenEventIds.size > 1000) {
      const first = seenEventIds.values().next().value;
      seenEventIds.delete(first);
    }
  }
  const set = listeners.get(eventName);
  if (set) {
    for (const cb of set) {
      try {
        cb(envelope?.data ?? envelope, envelope);
      } catch (e) {
        console.error('Realtime listener error:', e);
      }
    }
  }
}

export function subscribeListing(type, id) {
  if (activeListingRoom && socket?.connected) {
    socket.emit('unsubscribe:listing', activeListingRoom);
  }
  activeListingRoom = type && id ? { type, id: Number(id) } : null;
  if (activeListingRoom && socket?.connected) {
    socket.emit('subscribe:listing', activeListingRoom);
  }
}

export function connectSocket() {
  if (typeof window.io !== 'function') return null;
  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socket = window.io({ withCredentials: true, reconnection: true, reconnectionDelay: 1000 });

  const trackedEvents = [
    'property:created',
    'property:updated',
    'property:removed',
    'property:approved',
    'room:availability_changed',
    'bed:availability_changed',
    'property:price_changed',
    'menu:updated',
    'meal:available',
    'meal:sold_out',
    'subscription:updated',
    'order:created',
    'order:confirmed',
    'order:preparing',
    'order:dispatched',
    'order:delivered',
    'order:cancelled',
    'booking:created',
    'booking:confirmed',
    'booking:rejected',
    'booking:cancelled',
    'visit:scheduled',
    'visit:updated',
    'payment:verified',
    'payment:failed',
    'refund:processed',
    'message:received',
    'notification:created',
    'notification:read',
    'offer:received',
    'support:updated',
    'provider:registered',
    'verification:requested',
    'listing:pending',
    'report:submitted',
    'analytics:updated',
    'request:created',
  ];

  for (const evt of trackedEvents) {
    socket.on(evt, (envelope) => dispatchEnvelope(evt, envelope));
  }

  socket.on('connect', () => {
    if (activeListingRoom) {
      socket.emit('subscribe:listing', activeListingRoom);
    }
    if (lastEventId > 0) {
      socket.emit('sync:missed', { lastEventId }, (res) => {
        if (res && Array.isArray(res.events)) {
          for (const env of res.events) {
            dispatchEnvelope(env.event, env);
          }
        }
      });
    }
    dispatchEnvelope('socket:reconnected', { connected: true });
  });

  return socket;
}
