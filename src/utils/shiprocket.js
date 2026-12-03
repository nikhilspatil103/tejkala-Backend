const config = require("../config");
const HttpError = require("./httpError");

/* Minimal Shiprocket client: log in (token cached ~9 days), create the
   shipment, assign a courier + AWB, request pickup, print label, track.
   API docs: https://apidocs.shiprocket.in */
let cached = { token: null, until: 0 };

async function call(path, { method = "GET", body, retry = true } = {}) {
  const sr = config.shiprocket;
  if (!sr.enabled) throw new HttpError(400, "Shiprocket isn't set up — add SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD");
  const token = await getToken();
  const res = await fetch(sr.baseUrl + path, {
    method,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && retry) { cached = { token: null, until: 0 }; return call(path, { method, body, retry: false }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.message || (data.errors && Object.values(data.errors).flat().join("; ")) || res.statusText;
    throw new HttpError(502, `Shiprocket: ${detail}`);
  }
  return data;
}

async function getToken() {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const sr = config.shiprocket;
  const res = await fetch(`${sr.baseUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: sr.email, password: sr.password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new HttpError(502, `Shiprocket login failed: ${data.message || res.statusText}`);
  cached = { token: data.token, until: Date.now() + 9 * 24 * 3600 * 1000 };
  return data.token;
}

const pad = (n) => String(n).padStart(2, "0");
const srDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/* Creates the Shiprocket order and books a courier. Returns shipment fields. */
async function shipOrder(order, customer, { weight, length, breadth, height, courierId } = {}) {
  const sr = config.shiprocket;
  const a = order.address;
  const [first, ...rest] = (a.name || "Customer").trim().split(/\s+/);
  const created = await call("/orders/create/adhoc", {
    method: "POST",
    body: {
      order_id: order.orderNumber,
      order_date: srDate(order.createdAt),
      pickup_location: sr.pickupLocation,
      billing_customer_name: first,
      billing_last_name: rest.join(" ") || ".",
      billing_address: a.line1,
      billing_address_2: a.line2 || "",
      billing_city: a.city,
      billing_pincode: a.pincode,
      billing_state: a.state,
      billing_country: "India",
      billing_email: customer?.email || "",
      billing_phone: a.phone.replace(/\D/g, "").slice(-10),
      shipping_is_billing: true,
      order_items: order.items.map((i) => ({ name: i.name, sku: `TJ-${i.productId}`, units: i.qty, selling_price: i.price, hsn: config.business.hsn })),
      payment_method: order.paymentMethod === "cod" && order.paymentStatus !== "paid" ? "COD" : "Prepaid",
      shipping_charges: order.shipping,
      sub_total: order.subtotal,
      length: length || sr.length,
      breadth: breadth || sr.breadth,
      height: height || sr.height,
      weight: weight || sr.weight,
    },
  });
  const shipmentId = created.shipment_id;
  if (!shipmentId) throw new HttpError(502, "Shiprocket didn't return a shipment id");

  const awbRes = await call("/courier/assign/awb", { method: "POST", body: { shipment_id: shipmentId, ...(courierId ? { courier_id: courierId } : {}) } });
  const awbData = awbRes?.response?.data || {};
  if (!awbData.awb_code) {
    const why = awbRes?.message || awbRes?.response?.data?.awb_assign_error || "no courier available for this PIN code";
    // Keep the Shiprocket order so it can be finished from the Shiprocket panel.
    return { provider: "shiprocket", shiprocketOrderId: String(created.order_id), shipmentId: String(shipmentId), lastStatus: `AWB not assigned: ${why}` };
  }

  let labelUrl;
  try { await call("/courier/generate/pickup", { method: "POST", body: { shipment_id: [shipmentId] } }); } catch { /* can be requested later */ }
  try { labelUrl = (await call("/courier/generate/label", { method: "POST", body: { shipment_id: [shipmentId] } })).label_url; } catch { /* label can be fetched later */ }

  return {
    provider: "shiprocket",
    shiprocketOrderId: String(created.order_id),
    shipmentId: String(shipmentId),
    awb: awbData.awb_code,
    courier: awbData.courier_name,
    trackingUrl: `https://shiprocket.co/tracking/${awbData.awb_code}`,
    labelUrl,
    lastStatus: "AWB assigned",
  };
}

async function label(shipmentId) {
  return (await call("/courier/generate/label", { method: "POST", body: { shipment_id: [Number(shipmentId) || shipmentId] } })).label_url;
}

/* Latest courier status. Returns { status, delivered, trackUrl, events }. */
async function track(awb) {
  const data = await call(`/courier/track/awb/${encodeURIComponent(awb)}`);
  const t = data.tracking_data || {};
  const events = (t.shipment_track_activities || []).map((e) => ({ at: e.date, status: e.activity || e["sr-status-label"], location: e.location }));
  const status = t.shipment_track?.[0]?.current_status || events[0]?.status || "";
  return { status, delivered: /delivered/i.test(status) && !/undelivered|rto/i.test(status), trackUrl: t.track_url, events };
}

module.exports = { shipOrder, label, track, _reset: () => { cached = { token: null, until: 0 }; } };
