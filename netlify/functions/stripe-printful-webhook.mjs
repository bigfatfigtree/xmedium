// Stripe -> Printful order automation for the merch stores (Extra Medium today,
// Magpie rows are added to the same mapping file when that store launches).
//
// Flow: Stripe sends checkout.session.completed (or checkout.session.async_payment_succeeded)
// for a Payment Link purchase. We verify the signature, check Printful for an order
// already carrying this purchase's external_id (that lookup IS the idempotency
// ledger: a redelivered event finds the order and stops), resolve the
// Printful sync variant from the payment link's metadata (falling back to
// merch-printful-map.json), take the buyer name + shipping address from the session,
// and create the Printful order. If PRINTFUL_CONFIRM_ORDERS=true the order is also
// confirmed into fulfillment; otherwise it is left as a draft.
//
// Failures that need a human (merch link with no variant mapping, missing shipping
// address, Printful/Stripe API errors) return 500 so Stripe keeps retrying, and are
// logged as structured ALERT lines (plus an optional POST to ALERT_WEBHOOK_URL).
// Events that are not merch purchases are acknowledged with 200 and ignored.
//
// Required env: STRIPE_WEBHOOK_SECRET, STRIPE_API_KEY (restricted, read-only is
// enough: Checkout Sessions + Payment Links), PRINTFUL_API_TOKEN.
// Optional env: PRINTFUL_STORE_ID (default: from the map file), PRINTFUL_CONFIRM_ORDERS
// ("true" to confirm orders into fulfillment), ALERT_WEBHOOK_URL,
// STRIPE_API_BASE / PRINTFUL_API_BASE (test overrides), MERCH_MAP_PATH (test override).

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const config = { path: "/api/stripe-printful-webhook" };

const STRIPE_BASE = () => process.env.STRIPE_API_BASE || "https://api.stripe.com";
const PRINTFUL_BASE = () => process.env.PRINTFUL_API_BASE || "https://api.printful.com";
const MERCH_APPS = new Set(["extra-medium-merch", "magpie-merch"]);

let cachedMap = null;
function loadMap() {
  if (cachedMap) return cachedMap;
  const candidates = [];
  if (process.env.MERCH_MAP_PATH) candidates.push(process.env.MERCH_MAP_PATH);
  const here = dirname(fileURLToPath(import.meta.url));
  candidates.push(join(here, "..", "..", "merch-printful-map.json"));
  candidates.push(join(process.cwd(), "merch-printful-map.json"));
  for (const p of candidates) {
    try {
      cachedMap = JSON.parse(readFileSync(p, "utf8"));
      return cachedMap;
    } catch {
      /* try next candidate */
    }
  }
  cachedMap = { links: {} };
  return cachedMap;
}

function log(kind, data) {
  console.log(JSON.stringify({ kind, ts: new Date().toISOString(), ...data }));
}

async function alert(data) {
  log("ALERT", data);
  const url = process.env.ALERT_WEBHOOK_URL;
  if (url) {
    try {
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "ALERT", ...data }),
      });
    } catch (e) {
      log("ALERT_DELIVERY_FAILED", { error: String(e) });
    }
  }
}

// --- Stripe webhook signature verification (Stripe's published scheme) ---
function verifyStripeSignature(rawBody, sigHeader, secret, toleranceSec = 300) {
  if (!sigHeader) return false;
  const parts = {};
  for (const piece of sigHeader.split(",")) {
    const idx = piece.indexOf("=");
    if (idx > 0) {
      const k = piece.slice(0, idx).trim();
      const v = piece.slice(idx + 1).trim();
      if (k === "v1") parts.v1 = [...(parts.v1 || []), v];
      else parts[k] = v;
    }
  }
  if (!parts.t || !parts.v1?.length) return false;
  const ts = Number(parts.t);
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > toleranceSec) return false;
  const expected = createHmac("sha256", secret).update(`${parts.t}.${rawBody}`, "utf8").digest("hex");
  const expBuf = Buffer.from(expected, "utf8");
  return parts.v1.some((v) => {
    const buf = Buffer.from(v, "utf8");
    return buf.length === expBuf.length && timingSafeEqual(buf, expBuf);
  });
}

async function stripeGet(path) {
  const res = await fetch(`${STRIPE_BASE()}${path}`, {
    headers: { Authorization: `Bearer ${process.env.STRIPE_API_KEY}` },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe GET ${path} -> ${res.status}: ${body?.error?.message || "unknown"}`);
  return body;
}

async function printfulCall(method, path, body) {
  const res = await fetch(`${PRINTFUL_BASE()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.PRINTFUL_API_TOKEN}`,
      "X-PF-Store-Id": String(process.env.PRINTFUL_STORE_ID || loadMap().printful_store_id || ""),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const parsed = await res.json().catch(() => ({}));
  return { status: res.status, body: parsed };
}

// Printful caps order external_id at 32 characters (verified live 2026-12-17:
// a 34-char id is rejected with "Invalid External ID specified"), and a Stripe
// session id is far longer, so the Printful external_id is a deterministic
// 32-char SHA-256 prefix of the session id. Same session -> same external_id,
// which is what makes the lookup below a reliable idempotency ledger.
function externalIdForSession(sessionId) {
  return createHash("sha256").update(sessionId, "utf8").digest("hex").slice(0, 32);
}

async function findPrintfulOrderByExternalId(externalId) {
  const { status, body } = await printfulCall("GET", `/orders/@${encodeURIComponent(externalId)}`);
  if (status === 200 && body?.result?.id) return body.result;
  if (status === 404) return null;
  throw new Error(`Printful order lookup -> ${status}: ${body?.result || body?.error?.message || "unknown"}`);
}

function recipientFromSession(session) {
  const ship =
    session.shipping_details ||
    session.collected_information?.shipping_details ||
    null;
  const addr = ship?.address;
  if (!ship?.name || !addr?.line1 || !addr?.city || !addr?.postal_code || !addr?.country) return null;
  return {
    name: ship.name,
    address1: addr.line1,
    ...(addr.line2 ? { address2: addr.line2 } : {}),
    city: addr.city,
    ...(addr.state ? { state_code: addr.state } : {}),
    country_code: addr.country,
    zip: addr.postal_code,
    ...(session.customer_details?.email ? { email: session.customer_details.email } : {}),
    ...(session.customer_details?.phone ? { phone: session.customer_details.phone } : {}),
  };
}

export default async function handler(req) {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  const rawBody = await req.text();
  const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
  if (!verifyStripeSignature(rawBody, req.headers.get("stripe-signature"), secret)) {
    log("BAD_SIGNATURE", {});
    return new Response("Invalid signature", { status: 400 });
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const handledTypes = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);
  if (!handledTypes.has(event.type)) {
    return Response.json({ received: true, action: "ignored", reason: `event type ${event.type}` });
  }

  const session = event.data?.object || {};
  if (session.payment_status && session.payment_status !== "paid") {
    return Response.json({ received: true, action: "ignored", reason: `payment_status ${session.payment_status}` });
  }

  const plinkId = session.payment_link;
  if (!plinkId) {
    return Response.json({ received: true, action: "ignored", reason: "not a payment link session" });
  }

  try {
    // Idempotency: the Printful order's external_id derives from the Stripe
    // session id. A redelivery (or a double-fired event) finds the existing
    // order and stops.
    const externalId = externalIdForSession(session.id);
    const existing = await findPrintfulOrderByExternalId(externalId);
    if (existing) {
      log("DUPLICATE_SKIPPED", { session: session.id, printful_order: existing.id });
      return Response.json({ received: true, action: "duplicate", printful_order: existing.id });
    }

    const link = await stripeGet(`/v1/payment_links/${plinkId}`);
    const md = link.metadata || {};
    const mapRow = (loadMap().links || {})[plinkId];
    const isMerch = MERCH_APPS.has(md.app) || Boolean(mapRow);
    if (!isMerch) {
      return Response.json({ received: true, action: "ignored", reason: "not a merch payment link" });
    }

    // Resolve the Printful sync variant: link metadata first, mapping file second.
    let syncVariantId = md.printful_store_variant_id ? Number(md.printful_store_variant_id) : null;
    if (!syncVariantId && md.variant_map && md.size_label) {
      try {
        syncVariantId = Number(JSON.parse(md.variant_map)[md.size_label]) || null;
      } catch {
        syncVariantId = null;
      }
    }
    if (!syncVariantId && mapRow) syncVariantId = Number(mapRow.printful_sync_variant_id) || null;

    if (!syncVariantId) {
      await alert({
        reason: "no_printful_variant_mapping",
        session: session.id,
        payment_link: plinkId,
        event: event.id,
      });
      return new Response("No Printful variant mapping for this payment link", { status: 500 });
    }

    const recipient = recipientFromSession(session);
    if (!recipient) {
      await alert({
        reason: "missing_shipping_address",
        session: session.id,
        payment_link: plinkId,
        event: event.id,
      });
      return new Response("Missing shipping address on checkout session", { status: 500 });
    }

    const lineItems = await stripeGet(`/v1/checkout/sessions/${session.id}/line_items?limit=100`);
    const items = lineItems.data || [];
    const quantity = items.reduce((sum, li) => sum + (li.quantity || 0), 0);
    if (!items.length || quantity < 1) {
      await alert({ reason: "no_line_items", session: session.id, payment_link: plinkId, event: event.id });
      return new Response("No line items on checkout session", { status: 500 });
    }
    const unitAmount = items[0]?.price?.unit_amount;
    const retailPrice =
      mapRow?.retail_price ||
      (typeof unitAmount === "number" ? (unitAmount / 100).toFixed(2) : undefined);

    const orderPayload = {
      external_id: externalId,
      shipping: "STANDARD",
      recipient,
      items: [
        {
          sync_variant_id: syncVariantId,
          quantity,
          ...(retailPrice ? { retail_price: String(retailPrice) } : {}),
        },
      ],
    };

    const created = await printfulCall("POST", "/orders", orderPayload);
    if (created.status !== 200 || !created.body?.result?.id) {
      await alert({
        reason: "printful_create_failed",
        session: session.id,
        payment_link: plinkId,
        event: event.id,
        printful_status: created.status,
        printful_response: created.body?.result || created.body,
      });
      return new Response("Printful order creation failed", { status: 500 });
    }
    const order = created.body.result;

    let confirmed = false;
    if ((process.env.PRINTFUL_CONFIRM_ORDERS || "").toLowerCase() === "true") {
      const conf = await printfulCall("POST", `/orders/${order.id}/confirm`);
      if (conf.status === 200) {
        confirmed = true;
      } else {
        await alert({
          reason: "printful_confirm_failed",
          session: session.id,
          printful_order: order.id,
          printful_status: conf.status,
          printful_response: conf.body?.result || conf.body,
        });
        return new Response("Printful order created but confirmation failed", { status: 500 });
      }
    }

    log("ORDER_CREATED", {
      session: session.id,
      payment_link: plinkId,
      printful_order: order.id,
      sync_variant_id: syncVariantId,
      quantity,
      confirmed,
    });
    return Response.json({ received: true, action: "created", printful_order: order.id, confirmed });
  } catch (err) {
    await alert({ reason: "handler_error", session: session.id, event: event.id, error: String(err) });
    return new Response("Internal error", { status: 500 });
  }
}
