# Merch fulfillment automation: Stripe -> Printful

Built 2026-12-17 on Jeff's order. Status: **built and test-proven, NOT live.**
Nothing has been deployed, no live payment link was touched, and no webhook
exists on the Stripe account yet. Jeff flips it live using the steps at the
bottom.

## How it works

1. A buyer pays through one of the Stripe Payment Links on xmedium.co/merch.
2. Stripe sends a `checkout.session.completed` event to the webhook function
   (`netlify/functions/stripe-printful-webhook.mjs`, served at
   `/api/stripe-printful-webhook` once deployed).
3. The function verifies the Stripe signature, then checks Printful for an
   order whose `external_id` is the 32-char SHA-256 prefix of the Stripe
   session id. Found = already processed, stop. **That lookup is the
   idempotency ledger** — a Stripe event delivered twice can never create two
   Printful orders. (Printful caps `external_id` at 32 characters; the raw
   session id is rejected. Verified live, see test proof.)
4. The function resolves the Printful sync variant from the payment link's own
   Stripe metadata (`printful_store_variant_id` — all 110 live merch links
   already carry it), falling back to `merch-printful-map.json` at the repo
   root. Buyer name + shipping address come from the checkout session's
   `shipping_details` (every live link collects a US shipping address),
   quantity from the session's line items.
5. It creates the Printful order against store 19069310. With
   `PRINTFUL_CONFIRM_ORDERS=true` it also confirms the order into
   fulfillment; otherwise the order stays a draft.
6. Failures a human must see (merch link with no variant mapping, missing
   shipping address, API errors) return HTTP 500 so Stripe keeps retrying,
   and are logged as structured `ALERT` lines in the Netlify function log,
   plus an optional POST to `ALERT_WEBHOOK_URL` if one is configured. Nothing
   is ever guessed. Events that are not merch purchases (for example the
   Magpie founding payment links on the same Stripe account) are acknowledged
   and ignored.

## Files

- `netlify/functions/stripe-printful-webhook.mjs` — the webhook function.
  Zero npm dependencies (signature check is hand-rolled from Stripe's
  published scheme; HTTP is the runtime's fetch).
- `merch-printful-map.json` — payment link id -> Printful sync variant for
  all 110 live links, cross-checked against both Stripe metadata and the
  Printful store on 2026-12-17 (110/110 agree). Same row shape takes Magpie
  products later: set `brand` and the link metadata, add a row.
- `netlify.toml` — gained a `[functions]` section that bundles the map file
  with the function.
- `tools/stripe-printful-test/` — the local test harness (stub Stripe +
  stub Printful servers, events built on the real Cloud Tee 3XL link) and
  its fixture. Run: `node tools/stripe-printful-test/run-test.mjs`.

## Test proof (2026-12-17)

- Local harness: **20/20 checks pass** — signed event -> Printful order with
  the right sync variant (5642906851), quantity 2 from line items, retail
  price and recipient correct, confirm called; same event redelivered ->
  `duplicate`, still exactly one order; non-merch link ignored; missing
  shipping address -> 500 with an ALERT and no order; bad signature -> 400;
  link metadata stripped -> the mapping file alone resolves the variant.
- Real Printful leg, against the live store with the connector credential:
  created **draft** order **196826756** (The Cloud Tee / Black / 3XL,
  recipient "AUTOMATION TEST DO NOT SHIP") using the exact payload shape the
  function builds; read it back through `GET /orders/@<external_id>` (the
  function's idempotency lookup); then cancelled it via DELETE — final
  status `canceled`. It was never confirmed, nothing will print or ship.
- Not proven yet, by design: a true Stripe **test-mode** event hitting the
  deployed function. The Stripe connector only exposes the live accounts, so
  test-mode objects could not be created through it, and no test webhook
  endpoint exists yet. Step 1 of go-live closes this gap before any live
  event is trusted.

## Go-live steps (exact)

1. **Test mode first.** In the Stripe Dashboard (Magpie account, test mode):
   create a test Payment Link for any merch product and copy the metadata
   from a live link onto it; add a webhook endpoint pointing at the deployed
   function's URL (after step 3's deploy, or a Netlify deploy preview URL)
   for `checkout.session.completed`; run one test purchase with a test card
   and confirm a draft Printful order appears. Also fire Stripe's
   "Send test webhook" for `checkout.session.completed` and confirm the
   function answers 200.
2. **Credentials as Netlify env vars** on the xmedium site (Site settings ->
   Environment variables). Never in code or in git:
   - `STRIPE_WEBHOOK_SECRET` — the signing secret of the endpoint created in
     step 4 (test secret for step 1).
   - `STRIPE_API_KEY` — a **restricted** Stripe key with read permission on
     Checkout Sessions and Payment Links only.
   - `PRINTFUL_API_TOKEN` — a Printful private token scoped to store
     19069310 (Printful Dashboard -> Settings -> API).
   - `PRINTFUL_CONFIRM_ORDERS` — `true` (orders go straight to fulfillment;
     leave unset during the step-1 test so test orders stay drafts).
   - Optional: `ALERT_WEBHOOK_URL` — where failure alerts should be POSTed.
3. **Deploy** the xmedium site with the function (commit + push, or
   `netlify deploy --prod` from this repo). Confirm
   `https://xmedium.co/api/stripe-printful-webhook` answers 405 to a GET.
4. **Live endpoint.** In the Stripe Dashboard (live mode): Developers ->
   Webhooks -> add endpoint `https://xmedium.co/api/stripe-printful-webhook`,
   event `checkout.session.completed` (add
   `checkout.session.async_payment_succeeded` too). Put its signing secret in
   `STRIPE_WEBHOOK_SECRET` and redeploy/restart the function context so it
   picks the value up.
5. **One real low-stakes order.** Buy the cheapest item (a trucker) with a
   real card, watch the Printful order appear and confirm, then refund in
   Stripe and cancel in Printful if it was only a test.
6. After that, every merch purchase fulfills itself. The manual step is
   retired; failed orders surface as ALERT lines in the Netlify function log
   (and at `ALERT_WEBHOOK_URL` if set).

## Adding Magpie products later

Create the Printful sync products (same store or a Magpie store — if a
different store, it needs its own function env or a store column per row;
today the function serves the one store in the map file), create Stripe
Payment Links with metadata `app=magpie-merch`, `printful_store_id`,
`printful_product_id`, `printful_store_variant_id`, `size_label`, and add one
row per link to `merch-printful-map.json`. No code change needed.

## Known gaps

- Two near-simultaneous deliveries of the same event race the
  lookup-then-create window (about a second). Stripe redeliveries are
  sequential in practice, and the window is the same one the manual process
  had; accepted and noted rather than engineered around.
- The Roon Dino Shaped Pillow is in the Printful store but has no Stripe
  link and is not on the merch page, so it is not in the map. Add a link +
  row if it goes on sale.
- Seven first-generation links with a combined `variant_map` metadata shape
  are inactive and unused by the site; the function still understands that
  shape if one is ever reactivated with a `size_label`.
