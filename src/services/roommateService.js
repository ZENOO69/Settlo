const { queryAll, queryOne } = require('../db/connection');

/**
 * Transparent weighted roommate compatibility scoring across real opted-in profiles.
 */
function calculateCompatibility(me, candidate) {
  const breakdown = [];
  let score = 0;

  // 1. Budget parity (max 25 pts)
  const budgetDiff = Math.abs((me.budget_paise || 0) - (candidate.budget_paise || 0));
  const maxBudget = Math.max(me.budget_paise || 1, candidate.budget_paise || 1);
  const budgetRatio = Math.max(0, 1 - budgetDiff / maxBudget);
  const budgetPts = Math.round(budgetRatio * 25);
  score += budgetPts;
  breakdown.push({ axis: 'Budget alignment', points: budgetPts, maxPoints: 25, reason: budgetPts >= 20 ? 'Closely aligned monthly budget' : 'Different target budgets' });

  // 2. Sleep schedule (max 20 pts)
  let sleepPts = 0;
  if (me.sleep_schedule === candidate.sleep_schedule) sleepPts = 20;
  else if (me.sleep_schedule === 'flexible' || candidate.sleep_schedule === 'flexible') sleepPts = 13;
  else sleepPts = 4;
  score += sleepPts;
  breakdown.push({ axis: 'Sleep schedule', points: sleepPts, maxPoints: 20, reason: `${me.sleep_schedule} vs ${candidate.sleep_schedule}` });

  // 3. Cleanliness level (max 20 pts)
  const cleanDiff = Math.abs((me.cleanliness_level || 3) - (candidate.cleanliness_level || 3));
  const cleanPts = Math.max(0, 20 - cleanDiff * 5);
  score += cleanPts;
  breakdown.push({ axis: 'Cleanliness standard', points: cleanPts, maxPoints: 20, reason: `Levels ${me.cleanliness_level}/5 & ${candidate.cleanliness_level}/5` });

  // 4. Study habit (max 15 pts)
  const studyPts = me.study_habit === candidate.study_habit ? 15 : 8;
  score += studyPts;
  breakdown.push({ axis: 'Study routine', points: studyPts, maxPoints: 15, reason: `${me.study_habit} vs ${candidate.study_habit}` });

  // 5. Food & Lifestyle (max 10 pts)
  let foodPts = 5;
  if (me.food_preference === 'any' || candidate.food_preference === 'any' || me.food_preference === candidate.food_preference) {
    foodPts = 10;
  }
  score += foodPts;
  breakdown.push({ axis: 'Food preference', points: foodPts, maxPoints: 10, reason: `${me.food_preference} vs ${candidate.food_preference}` });

  // 6. Smoking/alcohol & guest boundaries (max 10 pts)
  let habitPts = 0;
  if (me.smoking_alcohol === candidate.smoking_alcohol) habitPts += 5;
  if (me.guest_policy === candidate.guest_policy) habitPts += 5;
  else if (me.guest_policy === 'daytime_only' || candidate.guest_policy === 'daytime_only') habitPts += 2;
  score += habitPts;
  breakdown.push({ axis: 'Habits & guest rules', points: habitPts, maxPoints: 10, reason: `Habits: ${candidate.smoking_alcohol}, Guests: ${candidate.guest_policy}` });

  return {
    score: Math.min(100, Math.max(0, score)),
    breakdown,
  };
}

function findRoommateMatches(userId, cityIdFilter = null) {
  const myProfile = queryOne('SELECT * FROM roommate_profiles WHERE user_id = ?', [userId]);
  if (!myProfile) return { myProfile: null, matches: [] };

  const targetCityId = cityIdFilter || myProfile.city_id;
  const candidates = queryAll(
    `SELECT rp.*, u.full_name, c.name as city_name, col.short_name as college_name, loc.name as locality_name
     FROM roommate_profiles rp
     JOIN users u ON u.id = rp.user_id
     JOIN cities c ON c.id = rp.city_id
     LEFT JOIN colleges col ON col.id = rp.college_id
     LEFT JOIN localities loc ON loc.id = rp.locality_id
     WHERE rp.user_id != ? AND rp.is_discoverable = 1 AND rp.city_id = ? AND u.status = 'active' AND u.deleted_at IS NULL`,
    [userId, targetCityId]
  );

  const existingInteractions = queryAll(
    `SELECT * FROM roommate_matches WHERE requester_id = ? OR target_user_id = ?`,
    [userId, userId]
  );

  const blockedSet = new Set();
  const interactionMap = new Map();
  for (const row of existingInteractions) {
    const otherId = row.requester_id === userId ? row.target_user_id : row.requester_id;
    if (row.status === 'blocked') blockedSet.add(otherId);
    interactionMap.set(otherId, row);
  }

  const matches = candidates
    .filter((c) => !blockedSet.has(c.user_id))
    .map((c) => {
      const calc = calculateCompatibility(myProfile, c);
      const interaction = interactionMap.get(c.user_id) || null;
      return {
        userId: c.user_id,
        fullName: c.full_name,
        cityName: c.city_name,
        collegeName: c.college_name,
        localityName: c.locality_name,
        budgetPaise: c.budget_paise,
        sleepSchedule: c.sleep_schedule,
        cleanlinessLevel: c.cleanliness_level,
        studyHabit: c.study_habit,
        foodPreference: c.food_preference,
        smokingAlcohol: c.smoking_alcohol,
        guestPolicy: c.guest_policy,
        bio: c.bio,
        compatibilityScore: calc.score,
        breakdown: calc.breakdown,
        connectionStatus: interaction ? interaction.status : null,
        connectionId: interaction ? interaction.id : null,
        isIncomingRequest: interaction ? interaction.target_user_id === userId && interaction.status === 'pending' : false,
      };
    })
    .sort((a, b) => b.compatibilityScore - a.compatibilityScore);

  return { myProfile, matches };
}

module.exports = { calculateCompatibility, findRoommateMatches };
