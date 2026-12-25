const crypto = require('crypto');
const { queryAll, queryOne, withTransaction } = require('../db/connection');
const { haversineKm } = require('../middleware/validate');

/**
 * Dynamically builds personalized living packages from real approved properties and meal plans.
 * Explicitly labels verified prices, estimated expenses, user-entered values, and unknown charges.
 */
function generateLivingRecommendations({
  cityId,
  collegeId = null,
  monthlyBudgetPaise,
  maxDistanceKm = null,
  roomSharingPref = 'any',
  foodPref = 'any',
  requiredAmenities = [],
  transportPaise = null,
  laundryPaise = null,
  utilitiesOverridePaise = null,
  otherPaise = null,
}) {
  const college = collegeId ? queryOne('SELECT * FROM colleges WHERE id = ? AND is_active = 1', [collegeId]) : null;
  const city = queryOne('SELECT * FROM cities WHERE id = ?', [cityId]);
  if (!city) {
    throw Object.assign(new Error('Selected city was not found.'), { status: 404 });
  }

  const refLat = college ? Number(college.latitude) : Number(city.latitude);
  const refLng = college ? Number(college.longitude) : Number(city.longitude);
  const effectiveMaxDistKm = maxDistanceKm !== null ? maxDistanceKm : (college ? 12 : null);

  // Fetch live approved properties with available beds
  const properties = queryAll(
    `SELECT p.*, l.name as locality_name,
            (SELECT url FROM property_images pi WHERE pi.property_id = p.id ORDER BY pi.is_primary DESC, pi.sort_order ASC LIMIT 1) as primary_image
     FROM properties p
     LEFT JOIN localities l ON l.id = p.locality_id
     WHERE p.city_id = ? AND p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL
     ORDER BY p.monthly_rent_paise ASC`,
    [cityId]
  );

  // Filter properties by room sharing preference, amenities, and distance
  const matchedProperties = [];
  for (const p of properties) {
    const distanceKm = haversineKm(refLat, refLng, Number(p.latitude), Number(p.longitude));
    if (effectiveMaxDistKm && distanceKm !== null && distanceKm > effectiveMaxDistKm) continue;

    const roomTypes = queryAll(
      `SELECT rt.*, COALESCE(ra.available_beds, 0) as available_beds
       FROM room_types rt
       LEFT JOIN room_availability ra ON ra.room_type_id = rt.id
       WHERE rt.property_id = ?
       ORDER BY rt.monthly_rent_paise ASC`,
      [p.id]
    );

    const amenities = queryAll('SELECT amenity_code, amenity_label FROM property_amenities WHERE property_id = ?', [p.id]);
    const amenityCodes = new Set(amenities.map((a) => a.amenity_code));
    if (requiredAmenities.length > 0 && !requiredAmenities.every((reqCode) => amenityCodes.has(reqCode))) {
      continue;
    }

    let chosenRoomType = roomTypes[0] || null;
    if (roomSharingPref !== 'any' && roomTypes.length > 0) {
      const capMap = { single: 1, double: 2, triple: 3, quad: 4 };
      const targetCap = capMap[roomSharingPref];
      const exact = roomTypes.find((rt) => rt.sharing_capacity === targetCap);
      if (!exact) continue;
      chosenRoomType = exact;
    }

    const monthlyRentPaise = chosenRoomType ? chosenRoomType.monthly_rent_paise : p.monthly_rent_paise;
    const depositPaise = chosenRoomType ? chosenRoomType.security_deposit_paise : p.security_deposit_paise;

    matchedProperties.push({
      property: p,
      chosenRoomType,
      amenities,
      distanceKm,
      monthlyRentPaise,
      depositPaise,
    });
  }

  // Fetch approved meal plans in same city
  const mealPlans = queryAll(
    `SELECT mp.*, m.name as mess_name, m.slug as mess_slug, m.latitude, m.longitude, m.dietary_type as mess_dietary_type
     FROM meal_plans mp
     JOIN mess_providers m ON m.id = mp.mess_provider_id
     WHERE m.city_id = ? AND m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL AND mp.is_active = 1
     ORDER BY mp.price_paise ASC`,
    [cityId]
  ).filter((mp) => {
    if (foodPref === 'veg') return mp.dietary_type === 'veg' || mp.dietary_type === 'jain';
    if (foodPref === 'jain') return mp.dietary_type === 'jain';
    if (foodPref === 'non_veg') return true;
    return true;
  }).map((mp) => ({
    ...mp,
    distanceKm: haversineKm(refLat, refLng, Number(mp.latitude), Number(mp.longitude)),
  }));

  const combinations = [];
  for (const propEntry of matchedProperties.slice(0, 8)) {
    const p = propEntry.property;

    // Determine food candidates: if property includes food, allow "Included in PG" option plus external plans
    const foodChoices = p.food_included
      ? [{ id: null, name: 'Included in Stay', mess_name: p.name, price_paise: 0, isIncluded: true }, ...mealPlans.slice(0, 2)]
      : (mealPlans.length > 0 ? mealPlans.slice(0, 3) : [{ id: null, name: 'No verified meal plan selected (unknown food cost)', price_paise: null, isUnknown: true }]);

    for (const food of foodChoices) {
      const lineItems = [];

      lineItems.push({
        kind: 'rent',
        label: `Monthly Rent (${p.name}${propEntry.chosenRoomType ? ' · ' + propEntry.chosenRoomType.name : ''})`,
        monthlyPaise: propEntry.monthlyRentPaise,
        oneTimePaise: 0,
        pricingConfidence: 'verified',
      });

      if (p.maintenance_paise > 0) {
        lineItems.push({
          kind: 'maintenance',
          label: 'Monthly Maintenance',
          monthlyPaise: p.maintenance_paise,
          oneTimePaise: 0,
          pricingConfidence: 'verified',
        });
      }

      // Never silently treat unknown electricity/utilities as zero
      if (p.electricity_charge_type === 'included') {
        lineItems.push({
          kind: 'electricity',
          label: 'Electricity (Included in rent)',
          monthlyPaise: 0,
          oneTimePaise: 0,
          pricingConfidence: 'verified',
        });
      } else if (p.electricity_charge_type === 'fixed' && p.electricity_rate_paise !== null) {
        lineItems.push({
          kind: 'electricity',
          label: 'Electricity (Fixed monthly charge)',
          monthlyPaise: p.electricity_rate_paise,
          oneTimePaise: 0,
          pricingConfidence: 'verified',
        });
      } else if (utilitiesOverridePaise !== null && utilitiesOverridePaise >= 0) {
        lineItems.push({
          kind: 'utilities',
          label: 'Electricity & Water (User entered)',
          monthlyPaise: utilitiesOverridePaise,
          oneTimePaise: 0,
          pricingConfidence: 'user_entered',
        });
      } else {
        lineItems.push({
          kind: 'electricity',
          label: p.electricity_rate_paise
            ? `Electricity (Metered @ ₹${(p.electricity_rate_paise / 100).toFixed(2)}/unit — enter your estimate)`
            : 'Electricity & Utilities (Variable / unknown — not included in total)',
          monthlyPaise: 0,
          oneTimePaise: 0,
          pricingConfidence: 'unknown',
        });
      }

      if (p.water_charge_paise && p.water_charge_paise > 0) {
        lineItems.push({
          kind: 'water',
          label: 'Water Charges',
          monthlyPaise: p.water_charge_paise,
          oneTimePaise: 0,
          pricingConfidence: 'verified',
        });
      }

      if (food.isUnknown) {
        lineItems.push({
          kind: 'meals',
          label: food.name,
          monthlyPaise: 0,
          oneTimePaise: 0,
          pricingConfidence: 'unknown',
        });
      } else {
        lineItems.push({
          kind: 'meals',
          label: food.isIncluded ? 'Meals (Included in PG rent)' : `Meal Plan: ${food.name} (${food.mess_name})`,
          monthlyPaise: food.price_paise,
          oneTimePaise: 0,
          pricingConfidence: 'verified',
        });
      }

      if (transportPaise !== null && transportPaise >= 0) {
        lineItems.push({
          kind: 'transport',
          label: 'Daily Commute (User entered)',
          monthlyPaise: transportPaise,
          oneTimePaise: 0,
          pricingConfidence: 'user_entered',
        });
      } else {
        lineItems.push({
          kind: 'transport',
          label: `Commute (${propEntry.distanceKm !== null ? propEntry.distanceKm + ' km from target' : 'Distance N/A'} — cost not entered)`,
          monthlyPaise: 0,
          oneTimePaise: 0,
          pricingConfidence: 'unknown',
        });
      }

      if (laundryPaise !== null && laundryPaise >= 0) {
        lineItems.push({
          kind: 'laundry',
          label: 'Laundry (User entered)',
          monthlyPaise: laundryPaise,
          oneTimePaise: 0,
          pricingConfidence: 'user_entered',
        });
      }

      if (otherPaise !== null && otherPaise > 0) {
        lineItems.push({
          kind: 'other',
          label: 'Other Monthly Expenses (User entered)',
          monthlyPaise: otherPaise,
          oneTimePaise: 0,
          pricingConfidence: 'user_entered',
        });
      }

      const depositItem = {
        kind: 'deposit',
        label: 'Refundable Security Deposit (One-time move-in)',
        monthlyPaise: 0,
        oneTimePaise: propEntry.depositPaise,
        pricingConfidence: 'verified',
      };

      const totalMonthlyKnownPaise = lineItems.reduce((sum, li) => sum + li.monthlyPaise, 0);
      const unknownItemsCount = lineItems.filter((li) => li.pricingConfidence === 'unknown').length;
      const initialMoveInPaise = propEntry.monthlyRentPaise + p.maintenance_paise + propEntry.depositPaise + (food.price_paise || 0);
      const remainingBudgetPaise = monthlyBudgetPaise - totalMonthlyKnownPaise;

      combinations.push({
        property: {
          id: p.id,
          name: p.name,
          slug: p.slug,
          category: p.category,
          localityName: p.locality_name,
          primaryImage: p.primary_image,
          availableBeds: p.available_beds_cached,
          distanceKm: propEntry.distanceKm,
        },
        roomType: propEntry.chosenRoomType,
        mealPlan: food.id ? food : null,
        lineItems,
        oneTimeItems: [depositItem],
        summary: {
          monthlyBudgetPaise,
          totalMonthlyKnownPaise,
          remainingBudgetPaise,
          isWithinBudget: remainingBudgetPaise >= 0,
          initialMoveInPaise,
          refundableDepositPaise: propEntry.depositPaise,
          unknownItemsCount,
          hasUnknownCharges: unknownItemsCount > 0,
        },
      });
    }
  }

  combinations.sort((a, b) => {
    if (a.summary.isWithinBudget !== b.summary.isWithinBudget) {
      return a.summary.isWithinBudget ? -1 : 1;
    }
    return a.summary.totalMonthlyKnownPaise - b.summary.totalMonthlyKnownPaise;
  });

  return {
    city,
    college,
    combinations,
    alternativePropertiesCount: matchedProperties.length,
    availableMealPlansCount: mealPlans.length,
  };
}

function saveLivingPackage(userId, payload) {
  const shareToken = crypto.randomBytes(10).toString('hex');

  const packageId = withTransaction((db) => {
    const res = db.prepare(
      `INSERT INTO living_packages (
        user_id, share_token, title, city_id, college_id, monthly_budget_paise,
        property_id, room_type_id, mess_provider_id, meal_plan_id,
        transport_paise, laundry_paise, utilities_paise, other_paise,
        total_monthly_paise, initial_movein_paise, notes, is_shared
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      userId || null,
      shareToken,
      payload.title,
      payload.cityId,
      payload.collegeId || null,
      payload.monthlyBudgetPaise,
      payload.propertyId || null,
      payload.roomTypeId || null,
      payload.messProviderId || null,
      payload.mealPlanId || null,
      payload.transportPaise ?? null,
      payload.laundryPaise ?? null,
      payload.utilitiesPaise ?? null,
      payload.otherPaise ?? null,
      payload.totalMonthlyPaise,
      payload.initialMoveInPaise,
      payload.notes || null,
      payload.isShared ? 1 : 0
    );

    const id = Number(res.lastInsertRowid);
    if (Array.isArray(payload.items)) {
      const ins = db.prepare(
        `INSERT INTO package_items (package_id, item_kind, item_id, label, monthly_paise, one_time_paise, pricing_confidence)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of payload.items) {
        ins.run(
          id,
          item.kind,
          item.itemId || null,
          item.label,
          item.monthlyPaise || 0,
          item.oneTimePaise || 0,
          item.pricingConfidence || 'unknown'
        );
      }
    }
    return id;
  });

  return queryOne('SELECT * FROM living_packages WHERE id = ?', [packageId]);
}

module.exports = { generateLivingRecommendations, saveLivingPackage };
