# SETTLO — Student Living & Relocation Marketplace

**Tagline:** New City. Feels Like Home.

Full-stack student living e-commerce marketplace built with **HTML5, Tailwind CSS v4, Vanilla JavaScript, GSAP, Three.js, Node.js, Express, Socket.IO, and SQLite**.

## Key Features
- **Accommodation Discovery & Map:** Live bed inventory, upfront refundable security deposits, curfew & rule disclosures, side-by-side comparison, visit scheduling, and transactional bed reservations preventing double booking.
- **Mess & Daily Tiffin Subscriptions:** Live daily/weekly menus, real remaining meal stock, trial orders, monthly meal subscriptions, and pause/resume/meal-skip credits.
- **Build My Life Budget Engine:** Real-time monthly expense vs. initial move-in breakdown separating verified costs, user estimates, and unknown charges, plus shareable parent links.
- **Reverse Marketplace & Roommate Matching:** Opt-in weighted compatibility matching and private student accommodation requirements with verified owner offers.
- **Real-Time Socket.IO Sync:** Authenticated user/provider/admin/listing rooms with missed-event catch-up on reconnect.
- **Role-Based Operations:** Customer dashboard, Service Provider PG/Mess dashboards with private KYC verification uploads, and full Admin CMS/analytics/moderation console.
- **SEO & Legal Compliance:** Server-rendered public discovery & blog routes, 5 student living guides, `robots.txt`, dynamic `sitemap.xml`, Terms & Conditions, Privacy Policy, Cookie Policy, GDPR Compliance, and cookie consent banner.
- **External Integrations (Optional / Env-Configured):** Razorpay Checkout & Webhooks, Google Maps JS / Places / Routes v2, Cloudinary, NVIDIA NIM AI Assistant, and Resend transactional emails.

## Quick Start
```bash
cp .env.example .env
npm install
npm run build
npm run migrate
# Optional local dev sample listings (never runs in production):
npm run seed:dev
npm start
```

## Verification
```bash
npm test
```

See [DEPLOYMENT.md](./DEPLOYMENT.md) and [render.yaml](./render.yaml) for Render deployment instructions.
