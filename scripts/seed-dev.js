/**
 * STRICTLY SEPARATED LOCAL DEVELOPMENT SEED SCRIPT (`npm run seed:dev`)
 * Never run automatically in production (`npm start` / `migrate.js`).
 * Creates sample verified provider, Nagpur PG near SB Jain College, and Mess Kitchen
 * solely for manual local UI previewing when explicitly invoked by developer.
 */
const { env } = require('../src/config/env');
if (env.isProd) {
  console.error('REFUSED: scripts/seed-dev.js cannot run when NODE_ENV=production.');
  process.exit(1);
}

const { runMigrations } = require('../src/db/migrate');
const { hashPassword } = require('../src/services/authService');
const { withTransaction, queryOne, closeDb } = require('../src/db/connection');

async function seedDev() {
  await runMigrations();

  const existing = queryOne('SELECT id FROM users WHERE email = ?', ['dev-provider@settlo.local']);
  if (existing) {
    console.log('Dev sample data already present.');
    closeDb();
    return;
  }

  const passHash = await hashPassword('DevSeedPass!2026');
  const nagpur = queryOne("SELECT id FROM cities WHERE slug = 'nagpur'");
  const yerla = queryOne("SELECT id FROM localities WHERE slug = 'yerla-nagpur'");
  const admin = queryOne("SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id WHERE r.name = 'admin' LIMIT 1");

  withTransaction((db) => {
    const pUserRes = db.prepare(
      `INSERT INTO users (full_name, email, phone, address, password_hash, email_verified_at, status, onboarding_completed)
       VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'active', 1)`
    ).run('Dev Provider (Local Sample)', 'dev-provider@settlo.local', '9876543210', 'Yerla, Kalmeshwar Road, Nagpur', passHash);
    const pUserId = Number(pUserRes.lastInsertRowid);

    const provRole = db.prepare("SELECT id FROM roles WHERE name = 'provider'").get();
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(pUserId, provRole.id);

    const provRes = db.prepare(
      `INSERT INTO providers (user_id, category, business_name, owner_name, phone, email, city_id, verification_status, verified_at, verified_by)
       VALUES (?, 'pg_owner', 'Sample Student Residency (Dev)', 'Dev Provider', '9876543210', 'dev-provider@settlo.local', ?, 'approved', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?)`
    ).run(pUserId, nagpur.id, admin?.id || null);
    const providerId = Number(provRes.lastInsertRowid);

    const propRes = db.prepare(
      `INSERT INTO properties (
        provider_id, name, slug, category, allowed_occupancy, description, address_line, city_id, locality_id, pincode,
        latitude, longitude, monthly_rent_paise, security_deposit_paise, maintenance_paise, electricity_charge_type,
        food_included, curfew_time, cancellation_policy, verification_status, total_rooms_cached, available_beds_cached
      ) VALUES (?, 'Yerla Campus View PG (Dev Sample)', 'yerla-campus-view-pg-dev', 'pg', 'coed',
        'Sample development listing 600m from SB Jain College gate. Furnished twin-sharing rooms with high-speed Wi-Fi and RO drinking water.',
        'Plot 12, Yerla Kalmeshwar Road, Nagpur', ?, ?, '441501', 21.2010, 78.9665, 500000, 500000, 20000, 'metered', 0, '10:30 PM',
        'Full refund if cancelled 7 days before move-in.', 'approved', 1, 2)`
    ).run(providerId, nagpur.id, yerla?.id || null);
    const propId = Number(propRes.lastInsertRowid);

    const rtRes = db.prepare(
      `INSERT INTO room_types (property_id, name, sharing_capacity, monthly_rent_paise, security_deposit_paise, ac_available, attached_bath)
       VALUES (?, 'Double Sharing Furnished', 2, 500000, 500000, 0, 1)`
    ).run(propId);
    const rtId = Number(rtRes.lastInsertRowid);

    const rmRes = db.prepare(`INSERT INTO rooms (property_id, room_type_id, room_number, floor_label, total_beds) VALUES (?, ?, '101', '1st Floor', 2)`).run(propId, rtId);
    const rmId = Number(rmRes.lastInsertRowid);
    db.prepare(`INSERT INTO beds (room_id, property_id, bed_code, status) VALUES (?, ?, '101-B1', 'available')`).run(rmId, propId);
    db.prepare(`INSERT INTO beds (room_id, property_id, bed_code, status) VALUES (?, ?, '101-B2', 'available')`).run(rmId, propId);
    db.prepare(`INSERT INTO room_availability (property_id, room_type_id, available_beds, total_beds) VALUES (?, ?, 2, 2)`).run(propId, rtId);

    const messRes = db.prepare(
      `INSERT INTO mess_providers (provider_id, name, slug, description, address_line, city_id, locality_id, latitude, longitude, dietary_type, verification_status, cancellation_policy)
       VALUES (?, 'Annapurna Student Mess (Dev Sample)', 'annapurna-student-mess-dev',
        'Fresh homestyle Maharashtrian & North Indian veg thalis prepared daily.', 'Near SB Jain Gate, Yerla, Nagpur', ?, ?, 21.2018, 78.9660, 'pure_veg', 'approved', 'Skip meals 2 hours prior for credit.')`
    ).run(providerId, nagpur.id, yerla?.id || null);
    const messId = Number(messRes.lastInsertRowid);

    const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    db.prepare(
      `INSERT INTO daily_menus (mess_provider_id, serving_date, meal_slot, title, items_summary, dietary_type, price_paise, total_quantity, available_quantity, ordering_deadline, serving_time, status)
       VALUES (?, ?, 'lunch', 'Homestyle Veg Thali', '4 Phulka, Dal Tadka, Jeera Rice, Paneer Bhurji, Salad', 'veg', 9000, 30, 30, '11:30 AM', '12:30 PM - 2:30 PM', 'available')`
    ).run(messId, todayIst);

    db.prepare(
      `INSERT INTO meal_plans (mess_provider_id, name, slug, description, meals_per_day, includes_lunch, includes_dinner, dietary_type, duration_days, price_paise)
       VALUES (?, '2-Time Monthly Veg Tiffin', '2-time-veg-tiffin-dev', 'Daily Lunch + Dinner for 30 days with pause & skip credits.', 2, 1, 1, 'veg', 30, 300000)`
    ).run(messId);
  });

  console.log('Seeded strictly isolated local development sample data (dev-provider@settlo.local / DevSeedPass!2026).');
  closeDb();
}

seedDev().catch((e) => {
  console.error(e);
  closeDb();
  process.exit(1);
});
