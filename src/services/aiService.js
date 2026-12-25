const { env, getIntegrationStatus } = require('../config/env');
const { queryAll, queryOne } = require('../db/connection');
const { haversineKm } = require('../middleware/validate');
const { generateLivingRecommendations } = require('./budgetService');
const logger = require('../config/logger');

const NIM_ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions';

const AI_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_cities_and_colleges',
      description: 'Search available cities and colleges in the SETTLO database.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'City or college name search keyword, e.g. Nagpur, SB Jain, Pune' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_properties',
      description: 'Query approved SETTLO PGs, hostels, and rentals from the live database.',
      parameters: {
        type: 'object',
        properties: {
          cityNameOrSlug: { type: 'string', description: 'City name or slug, e.g. Nagpur' },
          collegeSlugOrName: { type: 'string', description: 'College name or slug to calculate distance from' },
          maxMonthlyRentInr: { type: 'number', description: 'Maximum monthly rent in INR' },
          sharingCapacity: { type: 'integer', description: 'Optional room sharing capacity (1=single, 2=double, 3=triple)' },
          foodIncluded: { type: 'boolean', description: 'Filter properties that bundle food in rent' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_mess_plans',
      description: 'Query approved mess providers and meal plans from the live database.',
      parameters: {
        type: 'object',
        properties: {
          cityNameOrSlug: { type: 'string', description: 'City name or slug' },
          dietaryPreference: { type: 'string', enum: ['veg', 'non_veg', 'jain', 'any'] },
          maxPriceInr: { type: 'number', description: 'Maximum monthly meal plan price in INR' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_living_package',
      description: 'Compute verified combined stay + meal monthly budget options near a city or college using SETTLO Build My Life engine.',
      parameters: {
        type: 'object',
        properties: {
          cityNameOrSlug: { type: 'string', description: 'City name or slug' },
          collegeQuery: { type: 'string', description: 'Optional college name' },
          monthlyBudgetInr: { type: 'number', description: 'Total monthly budget in INR' },
          roomSharingPref: { type: 'string', enum: ['any', 'single', 'double', 'triple', 'quad'] },
          foodPref: { type: 'string', enum: ['any', 'veg', 'non_veg', 'jain'] },
        },
        required: ['cityNameOrSlug', 'monthlyBudgetInr'],
      },
    },
  },
];

function executeTool(name, args = {}) {
  if (name === 'list_cities_and_colleges') {
    const q = `%${String(args.query || '').trim()}%`;
    const cities = queryAll('SELECT id, name, slug FROM cities WHERE is_active = 1 AND name LIKE ? LIMIT 10', [q]);
    const colleges = queryAll(
      `SELECT col.id, col.name, col.short_name, col.slug, ci.name as city_name
       FROM colleges col JOIN cities ci ON ci.id = col.city_id
       WHERE col.is_active = 1 AND (col.name LIKE ? OR col.short_name LIKE ? OR ci.name LIKE ?)
       LIMIT 10`,
      [q, q, q]
    );
    return { cities, colleges };
  }

  if (name === 'search_properties') {
    const cityFilter = String(args.cityNameOrSlug || '').trim().toLowerCase();
    const city = cityFilter
      ? queryOne('SELECT * FROM cities WHERE LOWER(slug) = ? OR LOWER(name) LIKE ? LIMIT 1', [cityFilter, `%${cityFilter}%`])
      : null;

    const collegeFilter = String(args.collegeSlugOrName || '').trim();
    const college = collegeFilter
      ? queryOne('SELECT * FROM colleges WHERE slug = ? OR name LIKE ? OR short_name LIKE ? LIMIT 1', [collegeFilter, `%${collegeFilter}%`, `%${collegeFilter}%`])
      : null;

    const maxRentPaise = args.maxMonthlyRentInr ? Math.round(Number(args.maxMonthlyRentInr) * 100) : null;
    const rows = queryAll(
      `SELECT p.id, p.name, p.slug, p.category, p.allowed_occupancy, p.address_line, p.latitude, p.longitude,
              p.monthly_rent_paise, p.security_deposit_paise, p.maintenance_paise, p.electricity_charge_type,
              p.food_included, p.available_beds_cached, ci.name as city_name, loc.name as locality_name
       FROM properties p
       JOIN cities ci ON ci.id = p.city_id
       LEFT JOIN localities loc ON loc.id = p.locality_id
       WHERE p.verification_status = 'approved' AND p.is_active = 1 AND p.deleted_at IS NULL
       ${city ? 'AND p.city_id = ?' : ''}
       ${maxRentPaise ? 'AND p.monthly_rent_paise <= ?' : ''}
       ${args.foodIncluded === true ? 'AND p.food_included = 1' : ''}
       ORDER BY p.monthly_rent_paise ASC LIMIT 12`,
      [...(city ? [city.id] : []), ...(maxRentPaise ? [maxRentPaise] : [])]
    );

    const results = rows.map((p) => {
      const roomTypes = queryAll(
        'SELECT id, name, sharing_capacity, monthly_rent_paise, security_deposit_paise FROM room_types WHERE property_id = ?',
        [p.id]
      );
      if (args.sharingCapacity && roomTypes.length > 0 && !roomTypes.some((rt) => rt.sharing_capacity === Number(args.sharingCapacity))) {
        return null;
      }
      const distKm = college ? haversineKm(Number(college.latitude), Number(college.longitude), Number(p.latitude), Number(p.longitude)) : null;
      return {
        id: p.id,
        name: p.name,
        url: `/stays/${p.slug}`,
        category: p.category,
        allowedOccupancy: p.allowed_occupancy,
        city: p.city_name,
        locality: p.locality_name,
        monthlyRentInr: Math.round(p.monthly_rent_paise / 100),
        securityDepositInr: Math.round(p.security_deposit_paise / 100),
        foodIncluded: Boolean(p.food_included),
        availableBeds: p.available_beds_cached,
        distanceFromCollegeKm: distKm,
        roomTypes: roomTypes.map((rt) => ({
          name: rt.name,
          sharingCapacity: rt.sharing_capacity,
          monthlyRentInr: Math.round(rt.monthly_rent_paise / 100),
        })),
      };
    }).filter(Boolean);

    return { count: results.length, properties: results };
  }

  if (name === 'search_mess_plans') {
    const cityFilter = String(args.cityNameOrSlug || '').trim().toLowerCase();
    const city = cityFilter
      ? queryOne('SELECT * FROM cities WHERE LOWER(slug) = ? OR LOWER(name) LIKE ? LIMIT 1', [cityFilter, `%${cityFilter}%`])
      : null;
    const maxPaise = args.maxPriceInr ? Math.round(Number(args.maxPriceInr) * 100) : null;
    const diet = args.dietaryPreference || 'any';

    const plans = queryAll(
      `SELECT mp.id, mp.name, mp.slug, mp.meals_per_day, mp.dietary_type, mp.duration_days, mp.price_paise, mp.trial_price_paise,
              m.id as mess_id, m.name as mess_name, m.slug as mess_slug, ci.name as city_name
       FROM meal_plans mp
       JOIN mess_providers m ON m.id = mp.mess_provider_id
       JOIN cities ci ON ci.id = m.city_id
       WHERE m.verification_status = 'approved' AND m.is_active = 1 AND m.deleted_at IS NULL AND mp.is_active = 1
       ${city ? 'AND m.city_id = ?' : ''}
       ${maxPaise ? 'AND mp.price_paise <= ?' : ''}
       ${diet === 'veg' ? "AND mp.dietary_type IN ('veg', 'jain')" : diet === 'jain' ? "AND mp.dietary_type = 'jain'" : ''}
       ORDER BY mp.price_paise ASC LIMIT 12`,
      [...(city ? [city.id] : []), ...(maxPaise ? [maxPaise] : [])]
    );

    return {
      count: plans.length,
      mealPlans: plans.map((mp) => ({
        id: mp.id,
        name: mp.name,
        messName: mp.mess_name,
        url: `/mess/${mp.mess_slug}`,
        city: mp.city_name,
        dietaryType: mp.dietary_type,
        mealsPerDay: mp.meals_per_day,
        durationDays: mp.duration_days,
        priceInr: Math.round(mp.price_paise / 100),
      })),
    };
  }

  if (name === 'build_living_package') {
    const cityFilter = String(args.cityNameOrSlug || '').trim().toLowerCase();
    const city = queryOne('SELECT * FROM cities WHERE LOWER(slug) = ? OR LOWER(name) LIKE ? LIMIT 1', [cityFilter, `%${cityFilter}%`]);
    if (!city) {
      return { error: `City "${args.cityNameOrSlug}" not found in SETTLO database.` };
    }
    const college = args.collegeQuery
      ? queryOne('SELECT * FROM colleges WHERE city_id = ? AND (name LIKE ? OR short_name LIKE ? OR slug = ?) LIMIT 1', [city.id, `%${args.collegeQuery}%`, `%${args.collegeQuery}%`, args.collegeQuery])
      : null;

    const result = generateLivingRecommendations({
      cityId: city.id,
      collegeId: college ? college.id : null,
      monthlyBudgetPaise: Math.round(Number(args.monthlyBudgetInr || 10000) * 100),
      roomSharingPref: args.roomSharingPref || 'any',
      foodPref: args.foodPref || 'any',
    });

    return {
      city: result.city.name,
      college: result.college ? result.college.name : null,
      combinationsCount: result.combinations.length,
      topCombinations: result.combinations.slice(0, 4).map((c) => ({
        propertyName: c.property.name,
        propertyUrl: `/stays/${c.property.slug}`,
        distanceKm: c.property.distanceKm,
        mealPlan: c.mealPlan ? `${c.mealPlan.name} (${c.mealPlan.mess_name})` : 'See property/meal breakdown',
        monthlyKnownCostInr: Math.round(c.summary.totalMonthlyKnownPaise / 100),
        remainingBudgetInr: Math.round(c.summary.remainingBudgetPaise / 100),
        initialMoveInInr: Math.round(c.summary.initialMoveInPaise / 100),
        refundableDepositInr: Math.round(c.summary.refundableDepositPaise / 100),
        hasUnknownCharges: c.summary.hasUnknownCharges,
      })),
    };
  }

  return { error: `Unknown tool: ${name}` };
}

async function askSettloAssistant({ message, history = [] }) {
  const status = getIntegrationStatus().nvidiaNim;
  if (!status.configured) {
    return {
      configured: false,
      reply: 'SETTLO AI Assistant requires NVIDIA_API_KEY in server configuration. Use the live search filters or Build My Life budget planner right now to query approved properties and meal plans directly.',
      toolCallsExecuted: [],
    };
  }

  const systemPrompt = `You are SETTLO's helpful Student Living Assistant in India.
STRICT RULES:
1. NEVER invent, guess, or fabricate property names, addresses, prices, bed counts, mess menus, or reviews.
2. ALWAYS invoke the provided database tools to retrieve live SETTLO records before recommending any stay or mess plan.
3. If the database returns 0 matching listings for a city, college, or budget, clearly inform the user that no matching verified listings exist yet and suggest posting a requirement in the Reverse Marketplace (/requests) or adjusting filters.
4. Always present verified prices in INR (₹), separate refundable deposits from recurring monthly rent, and include direct relative URLs like /stays/<slug> or /mess/<slug> returned by the tools.
5. Never ask for or output sensitive personal data.`;

  const sanitizedHistory = (Array.isArray(history) ? history : [])
    .slice(-6)
    .filter((m) => m && ['user', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1200) }));

  const messages = [
    { role: 'system', content: systemPrompt },
    ...sanitizedHistory,
    { role: 'user', content: String(message || '').slice(0, 1500) },
  ];

  const toolCallsExecuted = [];

  for (let round = 0; round < 4; round += 1) {
    const resp = await fetch(NIM_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.nvidia.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: env.nvidia.model,
        messages,
        tools: AI_TOOLS,
        tool_choice: 'auto',
        temperature: 0.2,
        max_tokens: 900,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      logger.error('NVIDIA NIM API request failed', { status: resp.status, body: errText.slice(0, 300) });
      throw Object.assign(new Error(`NVIDIA NIM API returned status ${resp.status}`), { status: 502 });
    }

    const data = await resp.json();
    const choice = data.choices?.[0]?.message;
    if (!choice) {
      throw Object.assign(new Error('Empty response from NVIDIA NIM API.'), { status: 502 });
    }

    if (Array.isArray(choice.tool_calls) && choice.tool_calls.length > 0) {
      messages.push({
        role: 'assistant',
        content: choice.content || null,
        tool_calls: choice.tool_calls,
      });

      for (const tc of choice.tool_calls) {
        const fnName = tc.function?.name;
        let parsedArgs = {};
        try {
          parsedArgs = tc.function?.arguments ? JSON.parse(tc.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolResult = executeTool(fnName, parsedArgs);
        toolCallsExecuted.push({ tool: fnName, args: parsedArgs });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(toolResult),
        });
      }
      continue;
    }

    return {
      configured: true,
      model: env.nvidia.model,
      reply: choice.content || 'No matching recommendations found.',
      toolCallsExecuted,
    };
  }

  return {
    configured: true,
    model: env.nvidia.model,
    reply: 'I completed querying the SETTLO database; please refine your city or budget and try again.',
    toolCallsExecuted,
  };
}

module.exports = { askSettloAssistant, executeTool };
