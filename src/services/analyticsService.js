const { queryOne, queryAll, runSql } = require('../db/connection');

function logAdminAudit({ adminUserId, action, targetType, targetId = null, details = {}, ipAddress = null }) {
  runSql(
    `INSERT INTO admin_audit_logs (admin_user_id, action, target_type, target_id, details_json, ip_address)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [adminUserId, action, targetType, targetId, JSON.stringify(details), ipAddress]
  );
}

function getAdminOverviewMetrics() {
  const totalUsers = queryOne("SELECT COUNT(*) as c FROM users WHERE deleted_at IS NULL").c;
  const activeCustomers = queryOne(
    `SELECT COUNT(DISTINCT u.id) as c FROM users u
     JOIN user_roles ur ON ur.user_id = u.id
     JOIN roles r ON r.id = ur.role_id
     WHERE r.name = 'customer' AND u.status = 'active' AND u.deleted_at IS NULL`
  ).c;
  const totalProviders = queryOne("SELECT COUNT(*) as c FROM providers WHERE deleted_at IS NULL").c;
  const approvedProviders = queryOne("SELECT COUNT(*) as c FROM providers WHERE verification_status = 'approved' AND deleted_at IS NULL").c;
  const pendingVerifications =
    queryOne("SELECT COUNT(*) as c FROM providers WHERE verification_status IN ('pending', 'under_review') AND deleted_at IS NULL").c +
    queryOne("SELECT COUNT(*) as c FROM properties WHERE verification_status = 'pending' AND deleted_at IS NULL").c +
    queryOne("SELECT COUNT(*) as c FROM mess_providers WHERE verification_status = 'pending' AND deleted_at IS NULL").c;

  const totalProperties = queryOne("SELECT COUNT(*) as c FROM properties WHERE deleted_at IS NULL").c;
  const availableBeds = queryOne(
    `SELECT COALESCE(SUM(available_beds_cached), 0) as c FROM properties WHERE verification_status = 'approved' AND is_active = 1 AND deleted_at IS NULL`
  ).c;
  const activeMealSubscriptions = queryOne("SELECT COUNT(*) as c FROM meal_subscriptions WHERE status = 'active'").c;

  const todayBookings = queryOne(
    `SELECT COUNT(*) as c FROM property_bookings WHERE date(created_at, '+5 hours', '+30 minutes') = date('now', '+5 hours', '+30 minutes')`
  ).c;
  const todayFoodOrders = queryOne(
    `SELECT COUNT(*) as c FROM food_orders WHERE date(created_at, '+5 hours', '+30 minutes') = date('now', '+5 hours', '+30 minutes')`
  ).c;
  const grossBookingValuePaise = queryOne(
    `SELECT COALESCE(SUM(total_paise), 0) as s FROM orders WHERE status = 'paid'`
  ).s;
  const platformRevenuePaise = queryOne(
    `SELECT COALESCE(SUM(platform_fee_paise), 0) as s FROM settlements`
  ).s;
  const pendingRefunds = queryOne("SELECT COUNT(*) as c FROM refunds WHERE status IN ('requested', 'processing')").c;
  const openComplaints = queryOne("SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open', 'in_progress')").c;

  return {
    totalUsers,
    activeCustomers,
    totalProviders,
    approvedProviders,
    pendingVerifications,
    totalProperties,
    availableBeds,
    activeMealSubscriptions,
    todayBookings,
    todayFoodOrders,
    grossBookingValuePaise,
    platformRevenuePaise,
    pendingRefunds,
    openComplaints,
  };
}

function getAnalyticsReport({ granularity = 'daily', fromDate = null, toDate = null } = {}) {
  const formatMap = {
    daily: '%Y-%m-%d',
    weekly: '%Y-W%W',
    monthly: '%Y-%m',
  };
  const strftimeFmt = formatMap[granularity] || '%Y-%m-%d';

  const whereParts = [];
  const params = [];
  if (fromDate) {
    whereParts.push("date(created_at) >= date(?)");
    params.push(fromDate);
  }
  if (toDate) {
    whereParts.push("date(created_at) <= date(?)");
    params.push(toDate);
  }
  const whereClause = whereParts.length ? `WHERE ${whereParts.join(' AND ')}` : '';

  const ordersSeries = queryAll(
    `SELECT strftime('${strftimeFmt}', created_at) as period,
            COUNT(*) as total_orders,
            SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) as paid_orders,
            COALESCE(SUM(CASE WHEN status = 'paid' THEN total_paise ELSE 0 END), 0) as gmv_paise
     FROM orders
     ${whereClause}
     GROUP BY period
     ORDER BY period ASC`,
    params
  );

  const bookingsSeries = queryAll(
    `SELECT strftime('${strftimeFmt}', created_at) as period,
            COUNT(*) as total_bookings,
            SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) as confirmed_bookings
     FROM property_bookings
     ${whereClause}
     GROUP BY period
     ORDER BY period ASC`,
    params
  );

  const signupsSeries = queryAll(
    `SELECT strftime('${strftimeFmt}', created_at) as period,
            COUNT(*) as new_users
     FROM users
     ${whereClause}
     GROUP BY period
     ORDER BY period ASC`,
    params
  );

  return {
    granularity,
    fromDate,
    toDate,
    ordersSeries,
    bookingsSeries,
    signupsSeries,
  };
}

function buildReportCsv(report) {
  const periodSet = new Set([
    ...report.ordersSeries.map((r) => r.period),
    ...report.bookingsSeries.map((r) => r.period),
    ...report.signupsSeries.map((r) => r.period),
  ]);
  const periods = Array.from(periodSet).sort();
  const orderByP = new Map(report.ordersSeries.map((r) => [r.period, r]));
  const bookByP = new Map(report.bookingsSeries.map((r) => [r.period, r]));
  const userByP = new Map(report.signupsSeries.map((r) => [r.period, r]));

  const lines = ['period,new_users,total_bookings,confirmed_bookings,total_orders,paid_orders,gmv_inr'];
  for (const p of periods) {
    const o = orderByP.get(p) || {};
    const b = bookByP.get(p) || {};
    const u = userByP.get(p) || {};
    const gmvInr = ((o.gmv_paise || 0) / 100).toFixed(2);
    lines.push(`${p},${u.new_users || 0},${b.total_bookings || 0},${b.confirmed_bookings || 0},${o.total_orders || 0},${o.paid_orders || 0},${gmvInr}`);
  }
  return lines.join('\n');
}

module.exports = {
  logAdminAudit,
  getAdminOverviewMetrics,
  getAnalyticsReport,
  buildReportCsv,
};
