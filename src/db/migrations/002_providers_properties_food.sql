-- Migration 002: Service Providers, Accommodation & Mess/Food Services

CREATE TABLE IF NOT EXISTS providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('pg_owner', 'hostel_owner', 'property_owner', 'mess_owner', 'tiffin_provider')),
  business_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  gst_or_pan_last4 TEXT,
  city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'under_review', 'approved', 'rejected', 'suspended')),
  verified_at TEXT,
  verified_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS provider_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('identity_proof', 'ownership_or_lease', 'fssai_license', 'trade_license', 'other')),
  original_filename TEXT NOT NULL,
  storage_mode TEXT NOT NULL CHECK (storage_mode IN ('cloudinary_authenticated', 'local_private')),
  storage_path_or_public_id TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'approved', 'rejected')),
  review_note TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS provider_verifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  notes TEXT,
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS provider_businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL UNIQUE REFERENCES providers(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL,
  business_address TEXT NOT NULL,
  bank_account_masked TEXT,
  ifsc_code TEXT,
  upi_id TEXT,
  payout_enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('pg', 'hostel', 'flat', 'studio', 'coliving')),
  allowed_occupancy TEXT NOT NULL CHECK (allowed_occupancy IN ('boys', 'girls', 'coed', 'family')),
  description TEXT NOT NULL,
  address_line TEXT NOT NULL,
  city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  locality_id INTEGER REFERENCES localities(id) ON DELETE SET NULL,
  pincode TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  monthly_rent_paise INTEGER NOT NULL CHECK (monthly_rent_paise > 0),
  security_deposit_paise INTEGER NOT NULL CHECK (security_deposit_paise >= 0),
  maintenance_paise INTEGER NOT NULL DEFAULT 0 CHECK (maintenance_paise >= 0),
  electricity_charge_type TEXT NOT NULL DEFAULT 'metered' CHECK (electricity_charge_type IN ('included', 'metered', 'fixed', 'unknown')),
  electricity_rate_paise INTEGER,
  water_charge_paise INTEGER,
  food_included INTEGER NOT NULL DEFAULT 0,
  curfew_time TEXT,
  cancellation_policy TEXT NOT NULL,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'approved', 'rejected', 'suspended')),
  rejection_reason TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  available_beds_cached INTEGER NOT NULL DEFAULT 0,
  total_rooms_cached INTEGER NOT NULL DEFAULT 0,
  last_availability_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS property_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  public_id TEXT,
  alt_text TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS property_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  public_id TEXT,
  title TEXT NOT NULL,
  video_type TEXT NOT NULL DEFAULT 'walkthrough' CHECK (video_type IN ('walkthrough', 'virtual_tour')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS property_amenities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  amenity_code TEXT NOT NULL,
  amenity_label TEXT NOT NULL,
  UNIQUE(property_id, amenity_code)
);

CREATE TABLE IF NOT EXISTS property_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  rule_text TEXT NOT NULL,
  is_strict INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS room_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sharing_capacity INTEGER NOT NULL CHECK (sharing_capacity BETWEEN 1 AND 8),
  monthly_rent_paise INTEGER NOT NULL CHECK (monthly_rent_paise > 0),
  security_deposit_paise INTEGER NOT NULL CHECK (security_deposit_paise >= 0),
  ac_available INTEGER NOT NULL DEFAULT 0,
  attached_bath INTEGER NOT NULL DEFAULT 0,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  room_number TEXT NOT NULL,
  floor_label TEXT,
  total_beds INTEGER NOT NULL CHECK (total_beds >= 1),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(property_id, room_number)
);

CREATE TABLE IF NOT EXISTS beds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  bed_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'held', 'occupied', 'maintenance')),
  held_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  hold_expires_at TEXT,
  current_booking_id INTEGER,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(room_id, bed_code)
);

CREATE TABLE IF NOT EXISTS room_availability (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  available_beds INTEGER NOT NULL DEFAULT 0,
  total_beds INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(property_id, room_type_id)
);

CREATE TABLE IF NOT EXISTS rental_prices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id INTEGER REFERENCES room_types(id) ON DELETE CASCADE,
  monthly_rent_paise INTEGER NOT NULL,
  security_deposit_paise INTEGER NOT NULL,
  maintenance_paise INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS property_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scheduled_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'confirmed', 'completed', 'cancelled', 'rescheduled')),
  visitor_notes TEXT,
  provider_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS property_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_code TEXT NOT NULL UNIQUE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE RESTRICT,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE RESTRICT,
  bed_id INTEGER NOT NULL REFERENCES beds(id) ON DELETE RESTRICT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  move_in_date TEXT NOT NULL,
  months_planned INTEGER NOT NULL DEFAULT 1 CHECK (months_planned >= 1),
  is_trial_stay INTEGER NOT NULL DEFAULT 0,
  monthly_rent_paise INTEGER NOT NULL,
  security_deposit_paise INTEGER NOT NULL,
  maintenance_paise INTEGER NOT NULL DEFAULT 0,
  total_initial_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'pending_provider', 'confirmed', 'rejected', 'cancelled', 'expired', 'completed')),
  hold_expires_at TEXT,
  payment_order_id INTEGER,
  cancellation_reason TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS mess_providers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  address_line TEXT NOT NULL,
  city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  locality_id INTEGER REFERENCES localities(id) ON DELETE SET NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  dietary_type TEXT NOT NULL CHECK (dietary_type IN ('pure_veg', 'veg_and_nonveg', 'jain_friendly')),
  delivery_available INTEGER NOT NULL DEFAULT 1,
  pickup_available INTEGER NOT NULL DEFAULT 1,
  delivery_radius_km REAL NOT NULL DEFAULT 5.0,
  verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'approved', 'rejected', 'suspended')),
  rejection_reason TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  cancellation_policy TEXT NOT NULL,
  cover_image_url TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS food_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS food_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES food_categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  meal_slot TEXT NOT NULL CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  dietary_type TEXT NOT NULL CHECK (dietary_type IN ('veg', 'non_veg', 'eggetarian', 'jain')),
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  image_url TEXT,
  allergens TEXT,
  available_quantity INTEGER NOT NULL DEFAULT 0 CHECK (available_quantity >= 0),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS daily_menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE CASCADE,
  serving_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  title TEXT NOT NULL,
  items_summary TEXT NOT NULL,
  food_item_ids_json TEXT,
  dietary_type TEXT NOT NULL DEFAULT 'veg' CHECK (dietary_type IN ('veg', 'non_veg', 'eggetarian', 'jain')),
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  total_quantity INTEGER NOT NULL CHECK (total_quantity >= 0),
  available_quantity INTEGER NOT NULL CHECK (available_quantity >= 0),
  ordering_deadline TEXT NOT NULL,
  serving_time TEXT NOT NULL,
  image_url TEXT,
  allergens TEXT,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'sold_out', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(mess_provider_id, serving_date, meal_slot, title)
);

CREATE TABLE IF NOT EXISTS weekly_menus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  meal_slot TEXT NOT NULL CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  title TEXT NOT NULL,
  items_summary TEXT NOT NULL,
  dietary_type TEXT NOT NULL DEFAULT 'veg' CHECK (dietary_type IN ('veg', 'non_veg', 'eggetarian', 'jain')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(mess_provider_id, day_of_week, meal_slot)
);

CREATE TABLE IF NOT EXISTS meal_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  meals_per_day INTEGER NOT NULL CHECK (meals_per_day BETWEEN 1 AND 3),
  includes_breakfast INTEGER NOT NULL DEFAULT 0,
  includes_lunch INTEGER NOT NULL DEFAULT 1,
  includes_dinner INTEGER NOT NULL DEFAULT 1,
  dietary_type TEXT NOT NULL CHECK (dietary_type IN ('veg', 'non_veg', 'jain')),
  duration_days INTEGER NOT NULL DEFAULT 30 CHECK (duration_days >= 1),
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  trial_price_paise INTEGER,
  multi_mess_eligible INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS delivery_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  address_line TEXT NOT NULL,
  locality_id INTEGER REFERENCES localities(id) ON DELETE SET NULL,
  city_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  latitude REAL,
  longitude REAL,
  instructions TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS meal_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  meal_plan_id INTEGER NOT NULL REFERENCES meal_plans(id) ON DELETE RESTRICT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE RESTRICT,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'active', 'paused', 'cancelled', 'expired')),
  paused_from TEXT,
  paused_until TEXT,
  total_meals_included INTEGER NOT NULL,
  meals_remaining INTEGER NOT NULL,
  credit_paise INTEGER NOT NULL DEFAULT 0,
  delivery_mode TEXT NOT NULL DEFAULT 'delivery' CHECK (delivery_mode IN ('delivery', 'pickup')),
  delivery_address_id INTEGER REFERENCES delivery_locations(id) ON DELETE SET NULL,
  payment_order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS meal_schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES meal_subscriptions(id) ON DELETE CASCADE,
  scheduled_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'skipped', 'preparing', 'dispatched', 'delivered')),
  delivery_mode TEXT NOT NULL DEFAULT 'delivery',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(subscription_id, scheduled_date, meal_slot)
);

CREATE TABLE IF NOT EXISTS meal_skips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id INTEGER NOT NULL REFERENCES meal_subscriptions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skip_date TEXT NOT NULL,
  meal_slot TEXT NOT NULL CHECK (meal_slot IN ('breakfast', 'lunch', 'dinner', 'snacks')),
  credit_awarded_paise INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(subscription_id, skip_date, meal_slot)
);

CREATE TABLE IF NOT EXISTS meal_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscription_id INTEGER REFERENCES meal_subscriptions(id) ON DELETE SET NULL,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  expires_at TEXT,
  redeemed_order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS food_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  mess_provider_id INTEGER NOT NULL REFERENCES mess_providers(id) ON DELETE RESTRICT,
  daily_menu_id INTEGER REFERENCES daily_menus(id) ON DELETE SET NULL,
  food_item_id INTEGER REFERENCES food_items(id) ON DELETE SET NULL,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  is_trial INTEGER NOT NULL DEFAULT 0,
  customization_notes TEXT,
  delivery_mode TEXT NOT NULL DEFAULT 'delivery' CHECK (delivery_mode IN ('delivery', 'pickup')),
  delivery_location_id INTEGER REFERENCES delivery_locations(id) ON DELETE SET NULL,
  subtotal_paise INTEGER NOT NULL,
  delivery_fee_paise INTEGER NOT NULL DEFAULT 0,
  total_paise INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_payment' CHECK (status IN ('pending_payment', 'confirmed', 'preparing', 'dispatched', 'delivered', 'cancelled')),
  payment_order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
