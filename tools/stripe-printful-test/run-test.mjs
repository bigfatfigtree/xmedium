// Local end-to-end test of netlify/functions/stripe-printful-webhook.mjs.
//
// Stands up stub Stripe and stub Printful HTTP servers, points the function at
// them through its *_API_BASE env overrides, and delivers signed
// checkout.session.completed events built on the REAL Cloud Tee 3XL payment
// link (fixture-payment-link.json, captured from the live account) and the REAL
// merch-printful-map.json. No live account is touched: Stripe calls go to the
// stub, Printful calls go to the stub. The real-Printful leg (draft create,
// external-id lookup, delete) is proven separately; see README.md in this folder.
//
// Run: node tools/stripe-printful-test/run-test.mjs

import { createServer } from "node:http";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const realLink = JSON.parse(readFileSync(join(here, "fixture-payment-link.json"), "utf8"));
const PLINK = realLink.id;
const EXPECTED_VARIANT = Number(realLink.metadata.printful_store_variant_id);
const WEBHOOK_SECRET = "whsec_local_test_only";

// ---------- stub state ----------
const printfulOrders = new Map(); // external_id -> order
let printfulPostCount = 0;
let printfulConfirmCount = 0;
let nextOrderId = 990001;
const stripeLinks = new Map([[PLINK, realLink]]); // plink -> link object served by stub

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

const stripeStub = createServer(async (req, res) => {
  const url = new URL(req.url, "http://stub");
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  let m = url.pathname.match(/^\/v1\/payment_links\/(plink_\w+)$/);
  if (m) {
    const link = stripeLinks.get(m[1]);
    return link ? send(200, link) : send(404, { error: { message: "No such payment link" } });
  }
  m = url.pathname.match(/^\/v1\/checkout\/sessions\/(cs_\w+)\/line_items$/);
  if (m) {
    return send(200, {
      object: "list",
      data: [
        {
          id: "li_test_1",
          quantity: 2,
          amount_total: 7000,
          price: { id: "price_test_1", unit_amount: 3500 },
        },
      ],
    });
  }
  return send(404, { error: { message: `unstubbed ${url.pathname}` } });
});

const printfulStub = createServer(async (req, res) => {
  const url = new URL(req.url, "http://stub");
  const send = (code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  const seg = decodeURIComponent(url.pathname.replace(/^\/orders\//, ""));
  if (req.method === "GET" && seg.startsWith("@")) {
    const order = printfulOrders.get(seg.slice(1));
    return order ? send(200, { code: 200, result: order }) : send(404, { code: 404, result: "Not found" });
  }
  if (req.method === "POST" && url.pathname === "/orders") {
    printfulPostCount += 1;
    const payload = JSON.parse(await readBody(req));
    const order = { id: nextOrderId++, status: "draft", ...payload };
    printfulOrders.set(payload.external_id, order);
    return send(200, { code: 200, result: order });
  }
  if (req.method === "POST" && /^\/orders\/\d+\/confirm$/.test(url.pathname)) {
    printfulConfirmCount += 1;
    return send(200, { code: 200, result: { status: "pending" } });
  }
  return send(404, { code: 404, result: `unstubbed ${req.method} ${url.pathname}` });
});

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}

// ---------- event builder ----------
function makeEvent({ sessionId, plink, shipping }) {
  return {
    id: `evt_test_${sessionId}`,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: "paid",
        status: "complete",
        mode: "payment",
        payment_link: plink,
        customer_details: { email: "test-buyer@example.com", name: "Automation Test Buyer" },
        shipping_details: shipping,
      },
    },
  };
}
const GOOD_SHIPPING = {
  name: "Automation Test Buyer",
  address: { line1: "123 Test Street", line2: null, city: "Richmond", state: "VA", postal_code: "23219", country: "US" },
};

function sign(payload) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = createHmac("sha256", WEBHOOK_SECRET).update(`${t}.${payload}`, "utf8").digest("hex");
  return `t=${t},v1=${v1}`;
}

// ---------- test driver ----------
const results = [];
function check(name, cond, detail = "") {
  results.push({ name, pass: Boolean(cond), detail });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const stripePort = await listen(stripeStub);
const printfulPort = await listen(printfulStub);
process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.STRIPE_API_KEY = "sk_test_dummy_local";
process.env.PRINTFUL_API_TOKEN = "test-token-local";
process.env.STRIPE_API_BASE = `http://127.0.0.1:${stripePort}`;
process.env.PRINTFUL_API_BASE = `http://127.0.0.1:${printfulPort}`;
process.env.PRINTFUL_CONFIRM_ORDERS = "true";
process.env.MERCH_MAP_PATH = join(repoRoot, "merch-printful-map.json");

const handler = (await import(join(repoRoot, "netlify/functions/stripe-printful-webhook.mjs"))).default;

async function deliver(eventObj, { badSignature = false } = {}) {
  const payload = JSON.stringify(eventObj);
  const req = new Request("http://localhost/api/stripe-printful-webhook", {
    method: "POST",
    headers: { "stripe-signature": badSignature ? "t=1,v1=deadbeef" : sign(payload) },
    body: payload,
  });
  const res = await handler(req);
  let body = null;
  try { body = await res.json(); } catch { /* non-JSON error bodies */ }
  return { status: res.status, body };
}

// Scenario A: happy path — order created and confirmed against the stubs.
const evtA = makeEvent({ sessionId: "cs_test_proof_a", plink: PLINK, shipping: GOOD_SHIPPING });
const a = await deliver(evtA);
check("A1 happy path returns 200", a.status === 200, `status=${a.status}`);
check("A2 action=created", a.body?.action === "created");
check("A3 exactly one Printful order POST", printfulPostCount === 1, `posts=${printfulPostCount}`);
const extA = createHash("sha256").update("cs_test_proof_a", "utf8").digest("hex").slice(0, 32);
const orderA = printfulOrders.get(extA);
check("A4 order external_id is the 32-char hash of the session id", orderA?.external_id === extA, `ext=${orderA?.external_id}`);
check("A5 sync_variant_id from link metadata", orderA?.items?.[0]?.sync_variant_id === EXPECTED_VARIANT, `got ${orderA?.items?.[0]?.sync_variant_id}, want ${EXPECTED_VARIANT}`);
check("A6 quantity flows from line items", orderA?.items?.[0]?.quantity === 2, `qty=${orderA?.items?.[0]?.quantity}`);
check("A7 retail_price from mapping file", orderA?.items?.[0]?.retail_price === "35.00", `got ${orderA?.items?.[0]?.retail_price}`);
check("A8 recipient built from shipping_details",
  orderA?.recipient?.name === "Automation Test Buyer" &&
  orderA?.recipient?.address1 === "123 Test Street" &&
  orderA?.recipient?.state_code === "VA" &&
  orderA?.recipient?.zip === "23219" &&
  orderA?.recipient?.country_code === "US" &&
  orderA?.recipient?.email === "test-buyer@example.com");
check("A9 confirm called (PRINTFUL_CONFIRM_ORDERS=true)", printfulConfirmCount === 1 && a.body?.confirmed === true);

// Scenario B: Stripe redelivers the same event — no second order.
const b = await deliver(evtA);
check("B1 redelivery returns 200", b.status === 200);
check("B2 action=duplicate", b.body?.action === "duplicate");
check("B3 still exactly one Printful order POST", printfulPostCount === 1, `posts=${printfulPostCount}`);

// Scenario C: a payment link that is not a merch link — ignored quietly.
stripeLinks.set("plink_1TestNonMerch", { id: "plink_1TestNonMerch", object: "payment_link", metadata: {} });
const c = await deliver(makeEvent({ sessionId: "cs_test_proof_c", plink: "plink_1TestNonMerch", shipping: GOOD_SHIPPING }));
check("C1 non-merch link returns 200 ignored", c.status === 200 && c.body?.action === "ignored");
check("C2 no order created for non-merch link", printfulPostCount === 1);

// Scenario D: merch purchase with no shipping address — 500, alert, no order.
const d = await deliver(makeEvent({ sessionId: "cs_test_proof_d", plink: PLINK, shipping: null }));
check("D1 missing shipping returns 500", d.status === 500, `status=${d.status}`);
const extD = createHash("sha256").update("cs_test_proof_d", "utf8").digest("hex").slice(0, 32);
check("D2 no order created without an address", printfulPostCount === 1 && !printfulOrders.has(extD));

// Scenario E: bad signature — 400, nothing processed.
const e = await deliver(makeEvent({ sessionId: "cs_test_proof_e", plink: PLINK, shipping: GOOD_SHIPPING }), { badSignature: true });
check("E1 bad signature returns 400", e.status === 400, `status=${e.status}`);
check("E2 no order created on bad signature", printfulPostCount === 1);

// Scenario F: link metadata stripped — mapping file alone must resolve the variant.
stripeLinks.set(PLINK, { ...realLink, metadata: {} });
const f = await deliver(makeEvent({ sessionId: "cs_test_proof_f", plink: PLINK, shipping: GOOD_SHIPPING }));
check("F1 map fallback returns 200 created", f.status === 200 && f.body?.action === "created", `status=${f.status} action=${f.body?.action}`);
const extF = createHash("sha256").update("cs_test_proof_f", "utf8").digest("hex").slice(0, 32);
const orderF = printfulOrders.get(extF);
check("F2 map fallback resolves the same variant", orderF?.items?.[0]?.sync_variant_id === EXPECTED_VARIANT);

const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
stripeStub.close();
printfulStub.close();
process.exit(failed.length ? 1 : 0);
