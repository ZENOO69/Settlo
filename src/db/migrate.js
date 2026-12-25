const fs = require('fs');
const path = require('path');
const argon2 = require('argon2');
const { env } = require('../config/env');
const { getDb, closeDb, withTransaction, queryOne, runSql } = require('./connection');
const logger = require('../config/logger');

const MIGRATIONS_DIR = path.resolve(__dirname, 'migrations');

const INITIAL_BLOGS = [
  {
    categorySlug: 'student-housing',
    title: 'How to Calculate Your True Monthly Cost Before Booking a Student PG in India',
    slug: 'true-monthly-cost-student-pg-india',
    excerpt: 'Headline rent rarely tells the full story. Learn how to factor in electricity meters, refundable deposits, tiffin expenses, laundry, and daily commute.',
    coverImageAlt: 'Student desk setup with budget notebook and room keys',
    authorName: 'SETTLO Editorial Team',
    metaTitle: 'How to Calculate True Monthly PG Cost in India | SETTLO',
    metaDescription: 'A complete breakdown of hidden PG charges, electricity tariffs, security deposit terms, and realistic student monthly living budgets across Indian cities.',
    metaKeywords: 'student PG rent India, hidden PG charges, security deposit guide, student living budget India, SETTLO',
    readingMinutes: 6,
    contentMarkdown: `Moving to a new city for college or an internship often comes with an unpleasant financial surprise: a room advertised at ₹5,500 ends up costing ₹9,200 once electricity, food, water, laundry, and auto fares are added.

## 1. Separate Fixed Rent from Variable Utilities
Before paying a token amount, ask the property owner for written clarity on:
- **Electricity billing:** Is power included up to a unit cap, billed per sub-meter unit (and at what ₹/unit rate), or charged at a flat monthly rate?
- **Water & Wi-Fi charges:** Confirm whether drinking water (RO) and broadband are bundled in maintenance or billed separately.
- **Notice period & lock-in:** Most student PGs enforce a 1-month notice period. Verify how deposit deductions for painting or cleaning are calculated.

## 2. Treat Refundable Deposits Separately from Monthly Cashflow
Your **Initial Move-in Cost** includes first month rent + refundable security deposit + one-time onboarding charges. Your **Recurring Monthly Living Cost** only includes rent, recurring utilities, meals, laundry, and commute. Mixing these two makes affordable options look expensive—and expensive options look cheap.

## 3. Use Live Package Comparisons
With SETTLO's **Build My Life** planner, you can pair verified accommodation listings with live mess subscriptions near your campus and immediately inspect unknown vs. verified charges before booking a bed.`
  },
  {
    categorySlug: 'food-and-tiffin',
    title: 'Mess vs. Daily Tiffin Subscription vs. Self-Cooking: What Actually Saves Students Money?',
    slug: 'mess-vs-tiffin-vs-self-cooking-students',
    excerpt: 'Comparing nutrition, food waste, meal skipping flexibility, and real monthly spending for hostelers and PG residents.',
    coverImageAlt: 'Fresh Indian homestyle thali served in steel compartments',
    authorName: 'SETTLO Editorial Team',
    metaTitle: 'Mess vs Tiffin Subscription vs Cooking for Students | SETTLO',
    metaDescription: 'Compare hostel mess plans, flexible homemade tiffin subscriptions with meal credits, and self-cooking expenses for students in India.',
    metaKeywords: 'student tiffin service, mess subscription India, hostel food cost, flexible meal plan students, SETTLO',
    readingMinutes: 5,
    contentMarkdown: `Food accounts for 30% to 45% of a student's monthly budget. Yet rigid mess plans often penalize students who go home on weekends or stay late in labs.

## Why Meal Skipping & Credits Matter
When evaluating a mess or tiffin service, check three practical levers:
1. **Pause & Resume Rules:** If you travel home for 5 days during semester breaks, can you pause deliveries without forfeiting paid meals?
2. **Meal Skip Deadlines:** Skipping a meal before the kitchen cutoff should convert unused meals into meal credits rather than wasted food.
3. **Trial Meals First:** Never lock into a 30-day plan blindly. Always book a 1-day trial lunch or dinner to check spice levels, hygiene, portion size, and delivery punctuality.

## Flexible Multi-Meal Planning
By combining verified nearby mess kitchens with transparent daily menus and allergen notes, students avoid food fatigue while staying within a predictable monthly budget.`
  },
  {
    categorySlug: 'relocation-guides',
    title: 'First-Week Relocation Checklist for College Freshers Moving to Nagpur, Pune, or Bengaluru',
    slug: 'first-week-relocation-checklist-indian-students',
    excerpt: 'From verified rental agreements and local transit passes to emergency medical kits—everything to lock down during week one.',
    coverImageAlt: 'Student unpacking essentials in a bright sunlit hostel room',
    authorName: 'SETTLO Editorial Team',
    metaTitle: 'College Relocation Checklist for Indian Students | SETTLO',
    metaDescription: 'Essential first-week moving checklist covering PG verification, college commute mapping, mess trials, and safety steps for students relocating in India.',
    metaKeywords: 'student relocation checklist India, moving to new city college, Nagpur Pune Bengaluru PG guide, SETTLO',
    readingMinutes: 7,
    contentMarkdown: `Landing in a new city with two suitcases and an admission letter is exciting—and overwhelming if you haven't structured your first 72 hours.

## Before You Pay Any Booking Amount
- **Verify identity & ownership:** Only transact with verified property owners who upload legitimate ownership/lease documentation and provide transparent cancellation policies.
- **Inspect commute routes at peak hour:** A 3 km distance on a map can take 10 minutes in one locality and 35 minutes on a congested junction. Check actual route travel durations to your college gate.
- **Check water pressure & mobile signal inside the room:** Test both in person or during a scheduled visit before locking a bed.

## Setting Up Daily Rhythm
Once your bed is confirmed, schedule two trial tiffins nearby, save your emergency contacts, and review curfew or guest policies so there are zero misunderstandings with house management.`
  },
  {
    categorySlug: 'roommates',
    title: 'The Science of Roommate Compatibility: Why Sleep Schedules Beat Common Hobbies',
    slug: 'roommate-compatibility-sleep-cleanliness-guide',
    excerpt: 'Sharing a twin-sharing room works smoothly when habits align. Here are the 6 practical axes to evaluate before choosing a roommate.',
    coverImageAlt: 'Two university students collaborating peacefully at a shared study desk',
    authorName: 'SETTLO Editorial Team',
    metaTitle: 'How to Choose a Compatible College Roommate | SETTLO',
    metaDescription: 'Learn why sleep timings, cleanliness expectations, study habits, and guest rules matter most when picking a student roommate in India.',
    metaKeywords: 'find college roommate India, twin sharing PG roommate, roommate compatibility checklist, SETTLO',
    readingMinutes: 5,
    contentMarkdown: `Students often pick roommates because they like the same music or come from the same hometown. Two weeks into exams, they discover that one studies with bright lights at 2:00 AM while the other sleeps at 10:30 PM.

## The Six Axes That Actually Matter
1. **Sleep & Lights-Out Schedule:** Early birds and night owls can share a room only with clear desk-lamp rules.
2. **Cleanliness Baseline:** Agree early on wet bathroom floors, unwashed tiffin boxes, and shared desk clutter.
3. **Study Environment:** Silent solo study vs. background calls or group prep.
4. **Budget Parity:** Align on AC usage hours and shared Wi-Fi or water splits.
5. **Dietary & Kitchen Boundaries:** Respect vegetarian/Jain utensils or non-veg storage expectations.
6. **Guest Policy:** Decide in advance how often friends can visit or stay overnight.

SETTLO's opt-in Roommate Matching calculates transparent compatibility scores across these exact dimensions so you can connect safely before moving in.`
  },
  {
    categorySlug: 'parent-guide',
    title: 'How Parents and Students Can Align on Safe Accommodation and Monthly Budgets Remotely',
    slug: 'parents-students-safe-pg-budget-guide',
    excerpt: 'How transparent fee breakdowns, verified owner documents, and shareable living budget links take the anxiety out of relocating.',
    coverImageAlt: 'Parents reviewing student living budget and verified property details',
    authorName: 'SETTLO Editorial Team',
    metaTitle: 'Parent Guide to Safe Student PGs & Monthly Budgets | SETTLO',
    metaDescription: 'Help parents verify PG safety, curfew rules, deposit terms, and monthly meal plans remotely through transparent student living breakdowns.',
    metaKeywords: 'safe PG for students India, parent guide hostel booking, verified PG owner, student budget sharing, SETTLO',
    readingMinutes: 5,
    contentMarkdown: `When students move away from home for the first time, parents naturally worry about three things: physical safety, wholesome food, and unexpected expenses.

## What Builds Genuine Trust
- **Documented Verification:** Every service provider on SETTLO undergoes identity and property/kitchen verification reviewed by platform administrators before listings go live.
- **Zero Hidden Charges:** Security deposits, electricity policies, curfew timings, and cancellation rules are displayed upfront before checkout.
- **Shareable Living Packages:** Students can assemble their stay + meal plan + local commute estimate inside **Build My Life** and send a live read-only summary link directly to parents for feedback and peace of mind.

Transparency replaces guesswork with clarity for both students and families.`
  }
];

const INITIAL_LEGAL_PAGES = [
  {
    slug: 'terms-and-conditions',
    title: 'Terms and Conditions',
    metaTitle: 'Terms and Conditions | SETTLO',
    metaDescription: 'Terms governing use of the SETTLO student accommodation, mess, tiffin subscription, and roommate marketplace.',
    version: '1.0',
    contentMarkdown: `# SETTLO Terms and Conditions

**Effective Date:** December 2026 | **Platform:** SETTLO Student Living Marketplace (India)

## 1. Scope of Platform
SETTLO provides a digital marketplace connecting students, interns, and young professionals ("Customers") with verified PG owners, hostel operators, property owners, and mess/tiffin providers ("Service Providers"). SETTLO facilitates discovery, transparent pricing breakdowns, visit scheduling, booking reservations, meal subscriptions, and payment processing.

## 2. Account Integrity & Eligibility
- Users must be at least 17 years of age (or have verified guardian consent where required by applicable law) and provide accurate registration details.
- Providers must submit authentic identity and business/property verification records. Misrepresentation results in immediate suspension.

## 3. Pricing, Deposits & Payments
- All platform prices are displayed in Indian Rupees (INR). Refundable security deposits, maintenance fees, and recurring monthly charges are disclosed separately prior to checkout.
- Online payments are processed via authorized payment gateways (Razorpay). Booking confirmation occurs only after server-side payment verification and availability locking.

## 4. Cancellations, Meal Skips & Refunds
- Property booking cancellations and deposit refunds follow the specific cancellation policy published on the listing prior to checkout.
- Eligible meal skips must be submitted prior to the kitchen's published cutoff time to qualify for meal credits.

## 5. Acceptable Conduct & Safety
Users may not scrape platform data, bypass bed reservation locks, post fabricated reviews, or harass other community members in roommate matching or messaging.`
  },
  {
    slug: 'privacy-policy',
    title: 'Privacy Policy',
    metaTitle: 'Privacy Policy | SETTLO',
    metaDescription: 'How SETTLO collects, hashes, stores, protects, and deletes personal data for students and service providers.',
    version: '1.0',
    contentMarkdown: `# SETTLO Privacy Policy

## 1. Data We Collect
- **Account Data:** Name, email address, contact number, postal address, and Argon2id-hashed credentials.
- **Preferences & Discovery:** Selected city, college/workplace, budget targets, and optional roommate matching preferences (only when explicitly enabled).
- **Transaction & Support Records:** Booking receipts, meal subscription schedules, payment transaction references (card/UPI secrets are never stored on SETTLO servers), and support tickets.
- **Provider Verification Records:** Private KYC/ownership documents stored in access-restricted private storage and accessible only to authorized administrators.

## 2. Purpose Limitation & Third-Party Processors
We share only strictly necessary metadata with authorized service providers (e.g., Razorpay for payments, Google Maps for location routing, Resend for transactional emails, Cloudinary for property media, and NVIDIA NIM AI queries stripped of personal identifiers).

## 3. Security Controls
All passwords are hashed using **Argon2id**. Sessions use HTTP-only cookies, CSRF protection, parameterised SQL queries, and role-based access controls.

## 4. Your Rights
You may inspect, export, update, or request deletion of your personal profile and opt-out of roommate discovery at any time from your account settings or by contacting privacy@settlo.in.`
  },
  {
    slug: 'cookie-policy',
    title: 'Cookie Policy',
    metaTitle: 'Cookie Policy | SETTLO',
    metaDescription: 'Details on essential session cookies and optional analytics or functional preferences used on SETTLO.',
    version: '1.0',
    contentMarkdown: `# SETTLO Cookie Policy

## 1. Strictly Necessary (Essential) Cookies
These cookies are required for secure login sessions, CSRF token validation, cart integrity, and remembering your cookie consent choice. They cannot be switched off.

## 2. Functional Preferences
Optional functional storage remembers your last selected city, preferred college filter, and search view preferences across visits.

## 3. Analytics & Performance
Enabled only with your explicit consent. Helps us measure page load performance and aggregate discovery trends without selling personal browsing histories.

## 4. Managing Consent
You can update or withdraw optional cookie preferences at any time via the Cookie Settings trigger in the site footer.`
  },
  {
    slug: 'gdpr-compliance',
    title: 'GDPR Compliance & Data Protection',
    metaTitle: 'GDPR & Data Protection Compliance | SETTLO',
    metaDescription: 'SETTLO commitment to data minimization, explicit consent, access portability, and erasure rights under GDPR and Indian DPDP principles.',
    version: '1.0',
    contentMarkdown: `# SETTLO GDPR & Data Protection Compliance

Although SETTLO primarily serves residents in India, we apply high international standards aligned with the **EU GDPR** and **India's Digital Personal Data Protection (DPDP) Act**:

## 1. Lawful Basis & Explicit Consent
- Optional cookies, marketing emails, and roommate profile visibility require explicit affirmative opt-in.
- Essential processing is limited to fulfilling bookings, meal subscriptions, and legal accounting records.

## 2. Data Minimization & AI Safeguards
- Personal contact details (phone numbers, email addresses, verification IDs) are never sent to external AI models when answering accommodation or budget queries.
- Providers only see necessary booking/offer information—never unrelated customer browsing histories.

## 3. Data Subject Rights
- **Right of Access & Portability:** View and download your active bookings, invoices, and profile records.
- **Right to Rectification & Erasure:** Update profile information or request account closure and soft-deletion/anonymization of personal identifiers.
- **Breach Notification & Audit Trail:** Sensitive administrative data access is logged immutably in audit trails.`
  }
];

const INITIAL_FAQS = [
  {
    category: 'Bookings & Deposits',
    question: 'How does SETTLO prevent double booking of the same bed?',
    answer: 'When you initiate a booking, SETTLO places a transactional database lock and temporary reservation on that specific bed. Two users cannot book or pay for the same bed simultaneously, and expired holds release automatically.'
  },
  {
    category: 'Bookings & Deposits',
    question: 'Are security deposits included in the monthly rent shown?',
    answer: 'No. SETTLO clearly separates recurring monthly expenses (rent, meal plans, utilities) from one-time move-in costs (refundable security deposit and setup charges) so you never confuse refundable deposits with monthly rent.'
  },
  {
    category: 'Food & Mess Plans',
    question: 'Can I pause my mess subscription or skip a meal when travelling?',
    answer: 'Yes. Active subscribers can skip individual meals before the kitchen cutoff deadline or pause eligible plans for travel dates. Eligible skips generate meal credits tracked transparently in your account.'
  },
  {
    category: 'Providers & Verification',
    question: 'How are PG owners and mess kitchens verified?',
    answer: 'Service providers must register, submit business details, and upload identity/ownership or FSSAI documents into private verification storage. Listings become discoverable only after an administrator reviews and approves both the provider and the listing.'
  },
  {
    category: 'Build My Life',
    question: 'What is "Build My Life" and how are living costs calculated?',
    answer: 'Build My Life queries live approved properties and mess plans in your selected city/college, then distinguishes verified prices from estimated or user-entered commute/laundry costs—never silently assuming unknown charges are zero.'
  }
];

const INITIAL_SECTIONS = [
  { sectionKey: 'hero', title: 'New city. Already feels like home.', subtitle: 'Find verified student rooms, homemade meals, and honest monthly budgets.', sortOrder: 1 },
  { sectionKey: 'explore_colleges', title: 'Explore by College', subtitle: 'Discover stays and tiffins mapped directly to your campus gate.', sortOrder: 2 },
  { sectionKey: 'trending_neighbourhoods', title: 'Trending Student Neighbourhoods', subtitle: 'Active hubs backed by real views, shortlists, and confirmed stays.', sortOrder: 3 },
  { sectionKey: 'recommended_stays', title: 'Approved PGs, Hostels & Rentals', subtitle: 'Live bed availability with upfront deposits and zero hidden charges.', sortOrder: 4 },
  { sectionKey: 'affordable_meals', title: 'Fresh Mess & Tiffin Subscriptions', subtitle: 'Today’s kitchen menus, weekly calendars, and trial meals.', sortOrder: 5 },
  { sectionKey: 'build_package', title: 'Build My Life', subtitle: 'Combine stay, meals, and commute into one transparent monthly budget.', sortOrder: 6 },
  { sectionKey: 'find_roommate', title: 'Find Your Roommate', subtitle: 'Opt-in compatibility matching by sleep schedule, cleanliness, and budget.', sortOrder: 7 },
  { sectionKey: 'blogs', title: 'Student Living Playbooks', subtitle: 'Guides on PG contracts, mess trials, budgets, and settling into a new city.', sortOrder: 8 },
  { sectionKey: 'faqs', title: 'Frequently Asked Questions', subtitle: 'Straight answers on deposits, meal credits, and verification.', sortOrder: 9 }
];

const INITIAL_SEO = [
  {
    routePath: '/',
    metaTitle: 'SETTLO — Student PGs, Hostels, Mess & Tiffin Marketplace | New City. Feels Like Home.',
    metaDescription: 'Find verified student PGs, hostels, rental flats, homemade mess & tiffin subscriptions, compatible roommates, and honest monthly living budgets across Indian college cities.',
    metaKeywords: 'student PG India, hostels near college, monthly tiffin service, mess subscription, student accommodation marketplace, roommate finder India, SETTLO',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/stays',
    metaTitle: 'Find Verified PGs, Hostels & Student Flats | SETTLO',
    metaDescription: 'Compare verified student accommodation with live bed availability, transparent security deposits, curfew timings, and real college distances.',
    metaKeywords: 'verified PG, student hostel, boys PG, girls PG, rental room near college, SETTLO stays',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/food',
    metaTitle: 'Daily Mess Menus & Monthly Tiffin Subscriptions | SETTLO',
    metaDescription: 'Browse today’s live mess menus, book trial tiffins, and manage flexible monthly meal subscriptions with pause and meal skip credits.',
    metaKeywords: 'student mess service, tiffin subscription India, homemade meals for students, veg tiffin near me, SETTLO food',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/build-my-life',
    metaTitle: 'Build My Life — Student Monthly Living Budget Planner | SETTLO',
    metaDescription: 'Plan your exact monthly college living expenses across verified PGs, mess subscriptions, transport, and move-in deposits.',
    metaKeywords: 'student living cost calculator India, PG and food budget planner, Build My Life SETTLO',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/roommates',
    metaTitle: 'Student Roommate Matching by Lifestyle & Budget | SETTLO',
    metaDescription: 'Find compatible student roommates matched on sleep schedule, cleanliness, study habits, food preference, and budget.',
    metaKeywords: 'college roommate finder India, twin sharing PG partner, student roommate matching, SETTLO',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/requests',
    metaTitle: 'Post Accommodation Requirements & Get Verified Offers | SETTLO',
    metaDescription: 'Publish your room budget and college location to receive transparent rental offers directly from verified PG and hostel owners.',
    metaKeywords: 'post PG requirement, reverse accommodation marketplace, student room offers, SETTLO',
    robotsDirective: 'index, follow'
  },
  {
    routePath: '/blog',
    metaTitle: 'Student Living, Budgeting & Relocation Blogs | SETTLO',
    metaDescription: 'Practical articles on calculating true PG rent, picking mess vs tiffin plans, roommate rules, and relocating for college in India.',
    metaKeywords: 'student living blog India, PG checklist, tiffin guide, college relocation tips, SETTLO',
    robotsDirective: 'index, follow'
  }
];

function bootstrapLocationsAndCatalog(db) {
  // Roles
  const roleStmt = db.prepare('INSERT OR IGNORE INTO roles (name, description) VALUES (?, ?)');
  roleStmt.run('customer', 'Student, intern, or young professional browsing and booking stays or meals');
  roleStmt.run('provider', 'Verified PG, hostel, property, mess, or tiffin service provider');
  roleStmt.run('admin', 'Platform administrator with full moderation, CMS, and operational control');

  // States & Cities (Real Indian higher-education hubs)
  const existingCities = db.prepare('SELECT COUNT(*) as c FROM cities').get().c;
  if (existingCities === 0) {
    const insState = db.prepare('INSERT OR IGNORE INTO states (name, code) VALUES (?, ?)');
    insState.run('Maharashtra', 'MH');
    insState.run('Karnataka', 'KA');
    insState.run('Telangana', 'TG');
    insState.run('Delhi NCR', 'DL');
    insState.run('Tamil Nadu', 'TN');
    insState.run('Rajasthan', 'RJ');

    const getStateId = (code) => db.prepare('SELECT id FROM states WHERE code = ?').get(code).id;
    const insCity = db.prepare('INSERT INTO cities (state_id, name, slug, latitude, longitude) VALUES (?, ?, ?, ?, ?)');
    insCity.run(getStateId('MH'), 'Nagpur', 'nagpur', 21.1458, 79.0882);
    insCity.run(getStateId('MH'), 'Pune', 'pune', 18.5204, 73.8567);
    insCity.run(getStateId('KA'), 'Bengaluru', 'bengaluru', 12.9716, 77.5946);
    insCity.run(getStateId('TG'), 'Hyderabad', 'hyderabad', 17.3850, 78.4867);
    insCity.run(getStateId('DL'), 'Delhi', 'delhi', 28.6139, 77.2090);
    insCity.run(getStateId('TN'), 'Chennai', 'chennai', 13.0827, 80.2707);
    insCity.run(getStateId('RJ'), 'Kota', 'kota', 25.2138, 75.8648);

    const getCityId = (slug) => db.prepare('SELECT id FROM cities WHERE slug = ?').get(slug).id;
    const insLoc = db.prepare('INSERT INTO localities (city_id, name, slug, pincode, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?)');

    // Localities
    insLoc.run(getCityId('nagpur'), 'Kalmeshwar Road / Yerla', 'yerla-nagpur', '441501', 21.1984, 78.9690);
    insLoc.run(getCityId('nagpur'), 'Dharampeth', 'dharampeth-nagpur', '440010', 21.1404, 79.0590);
    insLoc.run(getCityId('nagpur'), 'Bajaj Nagar', 'bajaj-nagar-nagpur', '440010', 21.1277, 79.0528);
    insLoc.run(getCityId('pune'), 'Shivajinagar', 'shivajinagar-pune', '411005', 18.5308, 73.8475);
    insLoc.run(getCityId('pune'), 'Kothrud', 'kothrud-pune', '411038', 18.5074, 73.8077);
    insLoc.run(getCityId('bengaluru'), 'Koramangala', 'koramangala-bengaluru', '560034', 12.9352, 77.6245);
    insLoc.run(getCityId('bengaluru'), 'Malleswaram', 'malleswaram-bengaluru', '560003', 13.0055, 77.5692);
    insLoc.run(getCityId('hyderabad'), 'Madhapur', 'madhapur-hyderabad', '500081', 17.4483, 78.3915);
    insLoc.run(getCityId('delhi'), 'North Campus / Mukherjee Nagar', 'north-campus-delhi', '110009', 28.6989, 77.2116);
    insLoc.run(getCityId('chennai'), 'Adyar', 'adyar-chennai', '600020', 13.0012, 80.2565);
    insLoc.run(getCityId('kota'), 'Talwandi', 'talwandi-kota', '324005', 25.1462, 75.8447);

    const getLocId = (slug) => {
      const row = db.prepare('SELECT id FROM localities WHERE slug = ?').get(slug);
      return row ? row.id : null;
    };

    const insCollege = db.prepare(
      'INSERT INTO colleges (city_id, locality_id, name, slug, short_name, address, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    insCollege.run(getCityId('nagpur'), getLocId('yerla-nagpur'), 'S. B. Jain Institute of Technology, Management and Research', 'sb-jain-college-nagpur', 'SB Jain College', 'Behind Asoli, Near Yerla Village, Kalmeshwar Road, Nagpur 441501', 21.2022, 78.9652);
    insCollege.run(getCityId('nagpur'), getLocId('bajaj-nagar-nagpur'), 'Visvesvaraya National Institute of Technology', 'vnit-nagpur', 'VNIT Nagpur', 'South Ambazari Road, Nagpur 440010', 21.1232, 79.0515);
    insCollege.run(getCityId('pune'), getLocId('shivajinagar-pune'), 'COEP Technological University', 'coep-pune', 'COEP Pune', 'Wellesley Road, Shivajinagar, Pune 411005', 18.5293, 73.8565);
    insCollege.run(getCityId('pune'), getLocId('kothrud-pune'), 'MIT World Peace University', 'mit-wpu-pune', 'MIT-WPU Pune', 'Paud Road, Kothrud, Pune 411038', 18.5180, 73.8152);
    insCollege.run(getCityId('bengaluru'), getLocId('malleswaram-bengaluru'), 'Indian Institute of Science', 'iisc-bengaluru', 'IISc Bengaluru', 'CV Raman Road, Bengaluru 560012', 13.0219, 77.5671);
    insCollege.run(getCityId('delhi'), getLocId('north-campus-delhi'), 'University of Delhi North Campus', 'du-north-campus-delhi', 'DU North Campus', 'University Enclave, Delhi 110007', 28.6889, 77.2098);
    insCollege.run(getCityId('chennai'), getLocId('adyar-chennai'), 'IIT Madras', 'iit-madras-chennai', 'IIT Madras', 'Sardar Patel Road, Adyar, Chennai 600036', 12.9915, 80.2337);
    insCollege.run(getCityId('hyderabad'), getLocId('madhapur-hyderabad'), 'IIIT Hyderabad', 'iiit-hyderabad', 'IIIT Hyderabad', 'Prof. CR Rao Road, Gachibowli, Hyderabad 500032', 17.4455, 78.3489);

    const insWork = db.prepare(
      'INSERT INTO workplaces (city_id, locality_id, name, slug, address, latitude, longitude) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    insWork.run(getCityId('nagpur'), getLocId('bajaj-nagar-nagpur'), 'MIHAN IT & SEZ Hub', 'mihan-nagpur', 'MIHAN SEZ, Nagpur 441108', 21.0537, 79.0265);
    insWork.run(getCityId('pune'), null, 'Hinjewadi Rajiv Gandhi Infotech Park', 'hinjewadi-pune', 'Phase 1, Hinjewadi, Pune 411057', 18.5913, 73.7389);
    insWork.run(getCityId('bengaluru'), getLocId('koramangala-bengaluru'), 'Koramangala Startup Corridor', 'koramangala-hub', '80 Feet Road, Koramangala, Bengaluru 560034', 12.9352, 77.6245);
    insWork.run(getCityId('hyderabad'), getLocId('madhapur-hyderabad'), 'HITEC City Tech Park', 'hitec-city-hyderabad', 'Madhapur, Hyderabad 500081', 17.4435, 78.3772);
  }

  // Food categories
  const insCat = db.prepare('INSERT OR IGNORE INTO food_categories (name, slug, sort_order) VALUES (?, ?, ?)');
  insCat.run('North Indian Thali', 'north-indian-thali', 1);
  insCat.run('South Indian Meals', 'south-indian-meals', 2);
  insCat.run('Maharashtrian Home Style', 'maharashtrian-home-style', 3);
  insCat.run('High-Protein Student Bowl', 'high-protein-student-bowl', 4);
  insCat.run('Breakfast & Chai', 'breakfast-and-chai', 5);
  insCat.run('Jain Satvik Meals', 'jain-satvik-meals', 6);

  // Homepage sections
  const insSec = db.prepare(
    'INSERT OR IGNORE INTO homepage_sections (section_key, title, subtitle, sort_order, is_enabled) VALUES (?, ?, ?, ?, 1)'
  );
  for (const s of INITIAL_SECTIONS) {
    insSec.run(s.sectionKey, s.title, s.subtitle, s.sortOrder);
  }

  // FAQs
  if (db.prepare('SELECT COUNT(*) as c FROM faqs').get().c === 0) {
    const insFaq = db.prepare('INSERT INTO faqs (category, question, answer, sort_order, is_active) VALUES (?, ?, ?, ?, 1)');
    INITIAL_FAQS.forEach((f, idx) => insFaq.run(f.category, f.question, f.answer, idx + 1));
  }

  // Legal Pages
  const insLegal = db.prepare(
    'INSERT OR IGNORE INTO legal_pages (slug, title, content_markdown, meta_title, meta_description, version) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const lp of INITIAL_LEGAL_PAGES) {
    insLegal.run(lp.slug, lp.title, lp.contentMarkdown, lp.metaTitle, lp.metaDescription, lp.version);
  }

  // Blog Categories & 5 Original Blogs
  const blogCatIns = db.prepare('INSERT OR IGNORE INTO blog_categories (name, slug, description) VALUES (?, ?, ?)');
  blogCatIns.run('Student Housing', 'student-housing', 'Guides on student PGs, hostels, rental agreements, and deposit clarity');
  blogCatIns.run('Food & Tiffin', 'food-and-tiffin', 'Practical advice on mess subscriptions, daily menus, and nutritious eating');
  blogCatIns.run('Relocation Guides', 'relocation-guides', 'City-by-city checklists for moving for college or internships');
  blogCatIns.run('Roommates', 'roommates', 'Tips on roommate matching, shared etiquette, and splitting bills');
  blogCatIns.run('Parent Guide', 'parent-guide', 'Transparent resources for families supporting relocating students');

  const insBlog = db.prepare(
    `INSERT OR IGNORE INTO blogs (
      category_id, title, slug, excerpt, content_markdown, cover_image_url, cover_alt,
      author_name, meta_title, meta_description, meta_keywords, reading_minutes, is_published, published_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`
  );
  for (const b of INITIAL_BLOGS) {
    const cat = db.prepare('SELECT id FROM blog_categories WHERE slug = ?').get(b.categorySlug);
    insBlog.run(
      cat ? cat.id : null,
      b.title,
      b.slug,
      b.excerpt,
      b.contentMarkdown,
      '/assets/images/settlo-icon.svg',
      b.coverImageAlt,
      b.authorName,
      b.metaTitle,
      b.metaDescription,
      b.metaKeywords,
      b.readingMinutes
    );
  }

  // SEO Metadata
  const insSeo = db.prepare(
    'INSERT OR IGNORE INTO seo_metadata (route_path, meta_title, meta_description, meta_keywords, og_title, og_description, robots_directive) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  for (const seo of INITIAL_SEO) {
    insSeo.run(seo.routePath, seo.metaTitle, seo.metaDescription, seo.metaKeywords, seo.metaTitle, seo.metaDescription, seo.robotsDirective);
  }

  // Website settings
  const insSetting = db.prepare('INSERT OR IGNORE INTO website_settings (setting_key, setting_value, is_public) VALUES (?, ?, ?)');
  insSetting.run('brand_name', 'SETTLO', 1);
  insSetting.run('brand_tagline', 'New City. Feels Like Home.', 1);
  insSetting.run('support_email', 'support@settlo.in', 1);
  insSetting.run('platform_fee_bps', '300', 0); // 3.00% platform settlement fee
  insSetting.run('bed_hold_minutes', '15', 1);
}

async function bootstrapAdminAccount() {
  const adminEmail = env.adminEmail || (!env.isProd ? 'admin@settlo.local' : '');
  const adminPassword = env.adminPassword || (!env.isProd ? 'ChangeMeNow!2026' : '');

  if (!adminEmail || !adminPassword) {
    logger.warn('ADMIN_EMAIL / ADMIN_PASSWORD not configured; skipping automatic admin creation.');
    return;
  }

  const existing = queryOne('SELECT id FROM users WHERE email = ?', [adminEmail]);
  if (existing) {
    const adminRole = queryOne('SELECT id FROM roles WHERE name = ?', ['admin']);
    if (adminRole) {
      runSql('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)', [existing.id, adminRole.id]);
    }
    return;
  }

  const passwordHash = await argon2.hash(adminPassword, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  withTransaction((db) => {
    const res = db.prepare(
      `INSERT INTO users (full_name, email, phone, address, password_hash, must_change_password, email_verified_at, status, onboarding_completed)
       VALUES (?, ?, ?, ?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'active', 1)`
    ).run('SETTLO Platform Admin', adminEmail, null, 'SETTLO HQ', passwordHash);

    const userId = Number(res.lastInsertRowid);
    const adminRole = db.prepare('SELECT id FROM roles WHERE name = ?').get('admin');
    db.prepare('INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)').run(userId, adminRole.id);
    db.prepare('INSERT OR IGNORE INTO user_preferences (user_id) VALUES (?)').run(userId);
    db.prepare('INSERT OR IGNORE INTO wishlists (user_id) VALUES (?)').run(userId);
  });

  logger.info('Bootstrapped initial administrator account (password change required on initial login)', { adminEmail });
}

async function runMigrations() {
  const db = getDb();

  // Ensure schema_migrations exists before reading applied list
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);

  const files = fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const appliedRows = db.prepare('SELECT filename FROM schema_migrations').all();
  const appliedSet = new Set(appliedRows.map((r) => r.filename));

  for (const file of files) {
    if (appliedSet.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    withTransaction((txDb) => {
      txDb.exec(sql);
      txDb.prepare('INSERT INTO schema_migrations (filename) VALUES (?)').run(file);
    });
    logger.info('Applied migration', { file });
  }

  withTransaction((txDb) => {
    bootstrapLocationsAndCatalog(txDb);
  });

  await bootstrapAdminAccount();
  logger.info('Database migrations and core bootstrap complete');
}

if (require.main === module) {
  runMigrations()
    .then(() => {
      closeDb();
      process.exit(0);
    })
    .catch((err) => {
      logger.error('Migration failed', { error: err.message });
      closeDb();
      process.exit(1);
    });
}

module.exports = { runMigrations };
