const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const crypto = require('crypto');
const { createTestEnv, TestClient, TINY_PNG_BUFFER, TINY_PDF_BUFFER } = require('./helpers');

const tmpDir = createTestEnv('api');

const { startServer } = require('../src/server');
const { closeDb, queryOne } = require('../src/db/connection');
const { stopScheduler, releaseExpiredBedHolds } = require('../src/services/schedulerService');

let serverHandle = null;
let baseUrl = '';

test.before(async () => {
  const { httpServer } = await startServer();
  serverHandle = httpServer;
  const addr = httpServer.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  stopScheduler();
  await new Promise((resolve) => serverHandle.close(resolve));
  closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('1. Healthcheck, SEO routes, 5 published blogs, robots.txt, and sitemap.xml', async () => {
  const client = new TestClient(baseUrl);

  const health = await client.request('GET', '/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.data.database, 'connected');

  const robots = await client.request('GET', '/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.data, /User-agent:\s*\*/);
  assert.match(robots.data, /Allow:\s*\//);

  const sitemap = await client.request('GET', '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(sitemap.data, /<urlset/);

  const blogs = await client.request('GET', '/api/public/blogs');
  assert.equal(blogs.status, 200);
  assert.ok(blogs.data.blogs.length >= 5, 'Must have at least 5 published blogs');

  // Verify private dashboard carries noindex
  const adminHtml = await client.request('GET', '/admin');
  assert.equal(adminHtml.status, 200);
  assert.match(adminHtml.data, /noindex,\s*nofollow/i);
});

test('2. Auth Argon2id, CSRF enforcement, forced admin password change, and provider flow', async () => {
  const admin = new TestClient(baseUrl);
  await admin.ensureCsrf();

  // CSRF check rejects missing header
  const missingCsrf = await admin.request('POST', '/api/auth/login', {
    email: 'admin-test@settlo.local',
    password: 'InitialAdminPass!2026',
  }, { 'X-CSRF-Token': '' });
  assert.equal(missingCsrf.status, 403);

  // Admin login requires password change before accessing admin endpoints
  const loginRes = await admin.request('POST', '/api/auth/login', {
    email: 'admin-test@settlo.local',
    password: 'InitialAdminPass!2026',
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.data.requiresPasswordChange, true);

  // Verify Argon2id hash (NOT SHA-1!)
  const adminRow = queryOne('SELECT password_hash FROM users WHERE email = ?', ['admin-test@settlo.local']);
  assert.match(adminRow.password_hash, /^\$argon2id\$/);

  const blockedOv = await admin.request('GET', '/api/admin/overview');
  assert.equal(blockedOv.status, 403);
  assert.equal(blockedOv.data.code, 'PASSWORD_CHANGE_REQUIRED');

  const pwChange = await admin.request('POST', '/api/auth/change-password', {
    currentPassword: 'InitialAdminPass!2026',
    newPassword: 'StrongAdminPass!2026',
  });
  assert.equal(pwChange.status, 200);

  const okOv = await admin.request('GET', '/api/admin/overview');
  assert.equal(okOv.status, 200);
  assert.equal(okOv.data.metrics.totalProperties, 0, 'Production bootstrap has zero fake properties');

  // Register Customer A and Provider User
  const custA = new TestClient(baseUrl);
  await custA.ensureCsrf();
  const regA = await custA.request('POST', '/api/auth/register', {
    fullName: 'Aarav Sharma',
    email: 'aarav@example.com',
    phone: '9822001122',
    address: 'Nagpur',
    password: 'StudentPass!123',
  });
  assert.equal(regA.status, 201);

  const provClient = new TestClient(baseUrl);
  await provClient.ensureCsrf();
  const regP = await provClient.request('POST', '/api/auth/register', {
    fullName: 'Ramesh Deshmukh',
    email: 'ramesh.pg@example.com',
    phone: '9822003344',
    address: 'Yerla, Nagpur',
    password: 'OwnerPass!123',
  });
  assert.equal(regP.status, 201);

  const boot = await provClient.request('GET', '/api/public/bootstrap');
  const nagpur = boot.data.cities.find((c) => c.slug === 'nagpur');
  assert.ok(nagpur);

  // Provider applies & uploads private PDF doc
  const applyRes = await provClient.request('POST', '/api/providers/apply', {
    category: 'pg_owner',
    businessName: 'Deshmukh Student Residency',
    ownerName: 'Ramesh Deshmukh',
    phone: '9822003344',
    cityId: nagpur.id,
    businessAddress: 'Plot 7, Kalmeshwar Road, Yerla, Nagpur',
  });
  assert.equal(applyRes.status, 201);

  // Reject fake PDF disguised file upload with HTTP 400
  const fakeImgForm = new FormData();
  fakeImgForm.append('docType', 'identity_proof');
  fakeImgForm.append('document', new Blob([Buffer.from('not really a pdf')], { type: 'application/pdf' }), 'evil.pdf');
  const badUpload = await provClient.request('POST', '/api/providers/documents', fakeImgForm);
  assert.equal(badUpload.status, 400);

  // Valid PDF private doc upload
  const docForm = new FormData();
  docForm.append('docType', 'identity_proof');
  docForm.append('document', new Blob([TINY_PDF_BUFFER], { type: 'application/pdf' }), 'kyc.pdf');
  const docUpload = await provClient.request('POST', '/api/providers/documents', docForm);
  assert.equal(docUpload.status, 201);
  const docId = docUpload.data.document.id;

  // Customer A must be blocked (403) from viewing private provider doc
  const unauthDoc = await custA.request('GET', `/api/providers/documents/${docId}/download`);
  assert.equal(unauthDoc.status, 403);

  // Admin can inspect private doc (200) and approve provider
  const adminDoc = await admin.request('GET', `/api/providers/documents/${docId}/download`);
  assert.equal(adminDoc.status, 200);

  const approveProv = await admin.request('POST', `/api/admin/providers/${applyRes.data.provider.id}/review`, {
    status: 'approved',
    notes: 'KYC verified',
  });
  assert.equal(approveProv.status, 200);

  // Create property + add room + upload real PNG
  const propRes = await provClient.request('POST', '/api/providers/properties', {
    name: 'Deshmukh Twin Sharing PG',
    category: 'pg',
    allowedOccupancy: 'boys',
    description: 'Verified quiet PG near SB Jain College gate.',
    addressLine: 'Plot 7, Yerla, Nagpur',
    cityId: nagpur.id,
    pincode: '441501',
    latitude: 21.2015,
    longitude: 78.9658,
    monthlyRentPaise: 450000,
    securityDepositPaise: 450000,
    maintenancePaise: 20000,
    electricityChargeType: 'metered',
  });
  assert.equal(propRes.status, 201);
  const propId = propRes.data.property.id;

  const imgForm = new FormData();
  imgForm.append('images', new Blob([TINY_PNG_BUFFER], { type: 'image/png' }), 'room.png');
  const imgUp = await provClient.request('POST', `/api/providers/properties/${propId}/images`, imgForm);
  assert.equal(imgUp.status, 201);

  const roomRes = await provClient.request('POST', `/api/providers/properties/${propId}/rooms`, {
    roomTypeName: 'Double Sharing',
    sharingCapacity: 2,
    monthlyRentPaise: 450000,
    securityDepositPaise: 450000,
    roomNumber: '101',
    totalBeds: 2,
  });
  assert.equal(roomRes.status, 201);

  // Before admin approval, public discovery must NOT expose property
  const beforeApprove = await custA.request('GET', `/api/properties?cityId=${nagpur.id}`);
  assert.equal(beforeApprove.data.properties.length, 0);

  // Admin approves property
  const modRes = await admin.request('POST', `/api/admin/properties/${propId}/moderate`, { status: 'approved' });
  assert.equal(modRes.status, 200);

  const afterApprove = await custA.request('GET', `/api/properties?cityId=${nagpur.id}`);
  assert.equal(afterApprove.data.properties.length, 1);

  // Create mess + approve + daily menu + meal plan + stock check + subscription skip/pause
  const messRes = await provClient.request('POST', '/api/providers/messes', {
    name: 'Satvik Kitchen Yerla',
    dietaryType: 'pure_veg',
    cityId: nagpur.id,
    latitude: 21.2019,
    longitude: 78.9659,
    addressLine: 'Near SB Jain Gate, Nagpur',
    description: 'Homestyle tiffins and lunch thalis.',
  });
  assert.equal(messRes.status, 201);
  const messId = messRes.data.mess.id;
  await admin.request('POST', `/api/admin/messes/${messId}/moderate`, { status: 'approved' });

  const dmRes = await provClient.request('POST', `/api/providers/messes/${messId}/daily-menu`, {
    mealSlot: 'lunch',
    title: 'Student Veg Thali',
    itemsSummary: '4 Roti, Dal, Rice, Paneer Sabzi',
    pricePaise: 8500,
    totalQuantity: 2,
    availableQuantity: 2,
  });
  assert.equal(dmRes.status, 201);

  const mpRes = await provClient.request('POST', `/api/providers/messes/${messId}/meal-plans`, {
    name: '2-Time Veg Plan',
    description: 'Lunch and Dinner 30 days',
    mealsPerDay: 2,
    durationDays: 30,
    pricePaise: 300000,
  });
  assert.equal(mpRes.status, 201);

  // Order exceeds stock -> 409; order within stock -> succeeds and decrements
  const overOrder = await custA.request('POST', '/api/food/orders', {
    messProviderId: messId,
    dailyMenuId: dmRes.data.menu.id,
    quantity: 3,
  });
  assert.equal(overOrder.status, 409);

  const okOrder = await custA.request('POST', '/api/food/orders', {
    messProviderId: messId,
    dailyMenuId: dmRes.data.menu.id,
    quantity: 2,
    isTrial: true,
  });
  assert.equal(okOrder.status, 201);

  // Second order must fail because quantity hit 0 (sold out)
  const soldOutOrder = await custA.request('POST', '/api/food/orders', {
    messProviderId: messId,
    dailyMenuId: dmRes.data.menu.id,
    quantity: 1,
  });
  assert.equal(soldOutOrder.status, 409);

  // Build My Life budget recommendation with unknown utilities explicitly flagged
  const bmlRes = await custA.request('POST', '/api/marketplace/budget/recommend', {
    cityId: nagpur.id,
    monthlyBudgetPaise: 1000000,
    transportPaise: 80000,
    laundryPaise: 40000,
  });
  assert.equal(bmlRes.status, 200);
  assert.ok(bmlRes.data.combinations.length >= 1);
  const combo = bmlRes.data.combinations[0];
  assert.equal(combo.summary.hasUnknownCharges, true, 'Metered electricity without user override must be marked unknown');
  assert.equal(combo.summary.refundableDepositPaise, 450000);

  // Checkout + Webhook Payment Verification + Duplicate Webhook Idempotency + Refund
  const subRes = await custA.request('POST', '/api/food/subscriptions', {
    mealPlanId: mpRes.data.mealPlan.id,
  });
  assert.equal(subRes.status, 201);

  const checkoutRes = await custA.request('POST', '/api/payments/checkout', {
    items: [{ itemType: 'meal_subscription', itemId: subRes.data.subscription.id }],
  });
  assert.equal(checkoutRes.status, 201);
  assert.equal(checkoutRes.data.order.total_paise, 300000);

  // Simulate Razorpay payment row linking for webhook verification test
  const dbConn = require('../src/db/connection');
  const payIns = dbConn.runSql(
    `INSERT INTO payments (order_id, user_id, gateway, razorpay_order_id, amount_paise, status) VALUES (?, ?, 'razorpay', 'order_rzp_test_001', ?, 'created')`,
    [checkoutRes.data.order.id, regA.data.user.id, checkoutRes.data.order.total_paise]
  );

  const webhookPayload = JSON.stringify({
    event: 'order.paid',
    created_at: 1766640000,
    payload: {
      order: { entity: { id: 'order_rzp_test_001' } },
      payment: { entity: { id: 'pay_rzp_test_001', order_id: 'order_rzp_test_001' } },
    },
  });
  const sig = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET).update(webhookPayload).digest('hex');

  const wh1 = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig },
    body: webhookPayload,
  });
  assert.equal(wh1.status, 200);
  const wh1Json = await wh1.json();
  assert.equal(wh1Json.duplicate, false);

  // Duplicate webhook must be ignored idempotently
  const wh2 = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-razorpay-signature': sig },
    body: webhookPayload,
  });
  const wh2Json = await wh2.json();
  assert.equal(wh2Json.duplicate, true);

  // Active subscription now supports pause, resume, and meal skip for credit
  const skipRes = await custA.request('POST', `/api/food/subscriptions/${subRes.data.subscription.id}/skip`, {
    skipDate: '2026-12-30',
    mealSlot: 'lunch',
  });
  assert.equal(skipRes.status, 200);
  assert.ok(skipRes.data.creditAwardedPaise > 0);

  // Admin refund & CSV report
  const refundRes = await admin.request('POST', `/api/admin/payments/${Number(payIns.lastInsertRowid)}/refund`, {
    amountPaise: 50000,
    reason: 'Partial test refund',
  });
  assert.equal(refundRes.status, 201);

  const csvRes = await admin.request('GET', '/api/admin/analytics?granularity=daily&format=csv');
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.data, /period,new_users,total_bookings/);

  // Roommate matching + Reverse Marketplace privacy & offer acceptance
  const custB = new TestClient(baseUrl);
  await custB.ensureCsrf();
  await custB.request('POST', '/api/auth/register', {
    fullName: 'Rohan Kulkarni',
    email: 'rohan@example.com',
    phone: '9822009911',
    address: 'Nagpur',
    password: 'StudentPass!123',
  });

  await custA.request('PUT', '/api/marketplace/roommates/profile', {
    cityId: nagpur.id,
    budgetPaise: 500000,
    sleepSchedule: 'early_bird',
    cleanlinessLevel: 5,
    studyHabit: 'quiet_focus',
    foodPreference: 'veg',
    smokingAlcohol: 'strictly_no',
    guestPolicy: 'daytime_only',
    bio: 'CS undergrad near SB Jain',
    isDiscoverable: true,
  });
  await custB.request('PUT', '/api/marketplace/roommates/profile', {
    cityId: nagpur.id,
    budgetPaise: 500000,
    sleepSchedule: 'early_bird',
    cleanlinessLevel: 4,
    studyHabit: 'quiet_focus',
    foodPreference: 'veg',
    smokingAlcohol: 'strictly_no',
    guestPolicy: 'daytime_only',
    bio: 'Engineering student',
    isDiscoverable: true,
  });

  const rmRes = await custA.request('GET', '/api/marketplace/roommates');
  assert.equal(rmRes.status, 200);
  assert.equal(rmRes.data.matches.length, 1);
  assert.ok(rmRes.data.matches[0].compatibilityScore >= 90);

  // Reverse marketplace hides personal email/phone in public feed
  const reqCreate = await custA.request('POST', '/api/marketplace/requests', {
    cityId: nagpur.id,
    maxBudgetPaise: 600000,
    moveInDate: '2026-12-30',
    roomSharingPref: 'double',
    foodPref: 'veg',
  });
  assert.equal(reqCreate.status, 201);

  const provFeed = await provClient.request('GET', `/api/marketplace/requests?cityId=${nagpur.id}`);
  assert.equal(provFeed.status, 200);
  assert.equal(provFeed.data.requests[0].email, undefined);
  assert.equal(provFeed.data.requests[0].phone, undefined);

  const offerRes = await provClient.request('POST', '/api/providers/offers', {
    requestId: reqCreate.data.request.id,
    propertyId: propId,
    offeredRentPaise: 440000,
    depositPaise: 440000,
  });
  assert.equal(offerRes.status, 201);

  const acceptRes = await custA.request('POST', `/api/marketplace/offers/${offerRes.data.offer.id}/respond`, {
    action: 'accept',
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.status, 'accepted');
});
