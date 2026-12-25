const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { io } = require('socket.io-client');
const { createTestEnv, TestClient } = require('./helpers');

const tmpDir = createTestEnv('realtime');

const { startServer } = require('../src/server');
const { closeDb, runSql, queryOne } = require('../src/db/connection');
const { stopScheduler, releaseExpiredBedHolds } = require('../src/services/schedulerService');

let serverHandle = null;
let baseUrl = '';

function connectSocketWithClient(testClient) {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, {
      extraHeaders: { Cookie: testClient.getCookieHeader() },
      transports: ['websocket'],
      reconnection: false,
    });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

test('Real-time Multi-User Scenarios 1 through 6 & Restart Persistence', async () => {
  try {
    const started = await startServer();
    serverHandle = started.httpServer;
    baseUrl = `http://127.0.0.1:${serverHandle.address().port}`;

    const admin = new TestClient(baseUrl);
    await admin.ensureCsrf();
    await admin.request('POST', '/api/auth/login', {
      email: 'admin-test@settlo.local',
      password: 'InitialAdminPass!2026',
    });
    await admin.request('POST', '/api/auth/change-password', {
      currentPassword: 'InitialAdminPass!2026',
      newPassword: 'StrongAdminPass!2026',
    });

    const prov = new TestClient(baseUrl);
    await prov.ensureCsrf();
    await prov.request('POST', '/api/auth/register', {
      fullName: 'Live Owner',
      email: 'live-owner@example.com',
      phone: '9822005566',
      address: 'Nagpur',
      password: 'OwnerPass!123',
    });

    const boot = await prov.request('GET', '/api/public/bootstrap');
    const nagpur = boot.data.cities.find((c) => c.slug === 'nagpur');

    const appRes = await prov.request('POST', '/api/providers/apply', {
      category: 'pg_owner',
      businessName: 'Realtime Homes',
      ownerName: 'Live Owner',
      phone: '9822005566',
      cityId: nagpur.id,
      businessAddress: 'Nagpur',
    });
    await admin.request('POST', `/api/admin/providers/${appRes.data.provider.id}/review`, { status: 'approved' });

    const propRes = await prov.request('POST', '/api/providers/properties', {
      name: 'Realtime Residency',
      category: 'pg',
      allowedOccupancy: 'coed',
      description: 'Live sync PG',
      addressLine: 'Bajaj Nagar, Nagpur',
      cityId: nagpur.id,
      pincode: '440010',
      latitude: 21.1277,
      longitude: 79.0528,
      monthlyRentPaise: 550000,
      securityDepositPaise: 550000,
    });
    const propId = propRes.data.property.id;
    const propSlug = propRes.data.property.slug;

    // Add 1 room with 1 single bed so Scenario 2 tests concurrent race on the exact same bed
    await prov.request('POST', `/api/providers/properties/${propId}/rooms`, {
      roomTypeName: 'Single Studio',
      sharingCapacity: 1,
      roomNumber: 'S1',
      totalBeds: 1,
    });
    await admin.request('POST', `/api/admin/properties/${propId}/moderate`, { status: 'approved' });

    const messRes = await prov.request('POST', '/api/providers/messes', {
      name: 'Live Kitchen',
      dietaryType: 'pure_veg',
      cityId: nagpur.id,
      latitude: 21.128,
      longitude: 79.053,
      addressLine: 'Bajaj Nagar',
      description: 'Live menu kitchen',
    });
    const messId = messRes.data.mess.id;
    await admin.request('POST', `/api/admin/messes/${messId}/moderate`, { status: 'approved' });

    const custA = new TestClient(baseUrl);
    await custA.ensureCsrf();
    await custA.request('POST', '/api/auth/register', {
      fullName: 'Customer A',
      email: 'custa@example.com',
      phone: '9822007788',
      address: 'Nagpur',
      password: 'CustPass!123',
    });

    const custB = new TestClient(baseUrl);
    await custB.ensureCsrf();
    await custB.request('POST', '/api/auth/register', {
      fullName: 'Customer B',
      email: 'custb@example.com',
      phone: '9822008899',
      address: 'Nagpur',
      password: 'CustPass!123',
    });

    const socketA = await connectSocketWithClient(custA);
    socketA.emit('subscribe:listing', { type: 'property', id: propId });
    socketA.emit('subscribe:listing', { type: 'mess', id: messId });
    await new Promise((r) => setTimeout(r, 80));

    // SCENARIO 1: Live rent update pushed without refresh
    const priceEvtPromise = new Promise((resolve) => {
      socketA.once('property:price_changed', (env) => resolve(env));
    });
    await prov.request('PATCH', `/api/providers/properties/${propId}`, { monthlyRentPaise: 620000 });
    const priceEvt = await priceEvtPromise;
    assert.equal(priceEvt.data.monthlyRentPaise, 620000);
    const lastEventIdBeforeDisconnect = priceEvt.eventId;

    // SCENARIO 3: Mess owner updates today's menu -> Customer A receives menu:updated
    const menuEvtPromise = new Promise((resolve) => {
      socketA.once('menu:updated', (env) => resolve(env));
    });
    await prov.request('POST', `/api/providers/messes/${messId}/daily-menu`, {
      mealSlot: 'dinner',
      title: 'Evening Dal Khichdi',
      itemsSummary: 'Ghee Khichdi, Kadhi, Papad',
      pricePaise: 8000,
      totalQuantity: 15,
    });
    const menuEvt = await menuEvtPromise;
    assert.equal(menuEvt.data.messProviderId, messId);

    // SCENARIO 2: Simultaneous booking race on the same single bed -> exactly 1 wins!
    const detail = await custA.request('GET', `/api/properties/${propSlug}`);
    const singleBedId = detail.data.beds[0].id;

    const [resA, resB] = await Promise.all([
      custA.request('POST', `/api/properties/${propId}/book`, { bedId: singleBedId, moveInDate: '2026-12-30' }),
      custB.request('POST', `/api/properties/${propId}/book`, { bedId: singleBedId, moveInDate: '2026-12-30' }),
    ]);
    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [201, 409], 'Exactly one simultaneous booking must succeed and the other fail with 409');

    // Verify expired hold releases automatically
    runSql("UPDATE beds SET hold_expires_at = datetime('now', '-2 minutes') WHERE id = ?", [singleBedId]);
    const released = releaseExpiredBedHolds();
    assert.equal(released, 1);
    assert.equal(queryOne('SELECT status FROM beds WHERE id = ?', [singleBedId]).status, 'available');

    // SCENARIO 6: Disconnect Socket A, update rent while offline, reconnect & sync:missed
    socketA.disconnect();
    await prov.request('PATCH', `/api/providers/properties/${propId}`, { monthlyRentPaise: 640000 });

    const socketA2 = await connectSocketWithClient(custA);
    socketA2.emit('subscribe:listing', { type: 'property', id: propId });
    await new Promise((r) => setTimeout(r, 80));

    const missedRes = await new Promise((resolve) => {
      socketA2.emit('sync:missed', { lastEventId: lastEventIdBeforeDisconnect }, resolve);
    });
    assert.ok(
      missedRes.events.some((e) => e.event === 'property:price_changed' && e.data.monthlyRentPaise === 640000),
      'Reconnected client must receive missed property price update'
    );
    // Verify private admin room events are NOT leaked to customer A
    assert.equal(missedRes.events.some((e) => e.room === 'admin'), false);

    // SCENARIO 4: Admin rejects approved property -> Customer A receives property:removed & discovery hides it
    const removedPromise = new Promise((resolve) => {
      socketA2.once('property:removed', (env) => resolve(env));
    });
    await admin.request('POST', `/api/admin/properties/${propId}/moderate`, { status: 'rejected', reason: 'Audit check' });
    const removedEvt = await removedPromise;
    assert.equal(removedEvt.data.propertyId, propId);

    const discAfterReject = await custA.request('GET', `/api/properties?cityId=${nagpur.id}`);
    assert.equal(discAfterReject.data.properties.length, 0);

    socketA2.disconnect();

    // SCENARIO 5: Restart backend -> verify all SQLite records persist intact
    stopScheduler();
    await new Promise((resolve) => serverHandle.close(resolve));
    closeDb();

    const restarted = await startServer();
    serverHandle = restarted.httpServer;
    const newUrl = `http://127.0.0.1:${serverHandle.address().port}`;
    const checkClient = new TestClient(newUrl);
    await checkClient.ensureCsrf();
    const reLogin = await checkClient.request('POST', '/api/auth/login', {
      email: 'custa@example.com',
      password: 'CustPass!123',
    });
    assert.equal(reLogin.status, 200, 'Customer account persisted across full backend restart');
    const persistedProp = queryOne('SELECT monthly_rent_paise, verification_status FROM properties WHERE id = ?', [propId]);
    assert.equal(persistedProp.monthly_rent_paise, 640000);
    assert.equal(persistedProp.verification_status, 'rejected');
  } finally {
    stopScheduler();
    if (serverHandle) await new Promise((resolve) => serverHandle.close(resolve));
    closeDb();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
