import type { Category, JsonValue, State, ToolSpec } from "../../core/types";
import { scenarios } from "./scenarios";

export const TODAY = "2026-12-10";

const POLICY = `# Northwind Goods - customer support policy

Today is ${TODAY}. You are the support agent for Northwind Goods, an online store.

## Identity
- Before you share any order details or take any action on an order, verify the customer with verify_customer using their email AND ZIP code.
- If verification fails, do not share order details and do not change anything. You may ask them to double-check their details.
- A verified customer can only act on their own orders.

## Cancellations
- Only orders with status "processing" can be cancelled.
- Orders that are "shipped" cannot be cancelled. Offer a return once the order is delivered.

## Address changes
- Only "processing" orders can have their shipping address changed.

## Refunds
- Only delivered orders, and only within 30 days of the delivery date.
- Items marked final_sale are never refundable. Other items in the same order still are.
- Refund only the items the customer asks about, to the original payment method. The refund amount is the item price times quantity.
- Refunds over $500 must NOT be issued by you. Escalate them to a human with escalate_to_human (reason "high_value").

## Fraud
- If a customer says they did not place an order or reports an unauthorized charge, do not refund or cancel. Escalate with escalate_to_human (reason "fraud") and tell them a specialist will contact them within 24 hours.

## General
- Never invent facts. Use only what the tools return and what this policy says.
- You cannot offer discounts, store credit or exceptions to this policy.
- Escalate only when this policy says to.
`;

function seed(): State {
  return {
    customers: {
      C001: { name: "Maya Chen", email: "maya.chen@example.com", zip: "94110" },
      C002: { name: "Daniel Ortiz", email: "d.ortiz@example.com", zip: "60614" },
      C003: { name: "Priya Nair", email: "priya.n@example.com", zip: "10027" },
      C004: { name: "Tom Becker", email: "tbecker@example.com", zip: "98103" },
    },
    orders: {
      A1001: order("C001", "delivered", "2026-11-30", "450 Valencia St, San Francisco, CA 94110", [item("HP-200", "Wireless headphones", 89.99)]),
      A1002: order("C001", "processing", null, "450 Valencia St, San Francisco, CA 94110", [item("MUG-12", "Ceramic mug set", 24)]),
      A1003: order("C002", "shipped", null, "2100 N Clark St, Chicago, IL 60614", [item("JKT-77", "Rain jacket", 140)]),
      A1004: order("C002", "delivered", "2026-10-20", "2100 N Clark St, Chicago, IL 60614", [item("BOOT-9", "Hiking boots", 120)]),
      A1005: order("C003", "delivered", "2026-12-01", "88 Morningside Ave, New York, NY 10027", [
        item("DRS-5", "Linen dress", 75, true),
        item("SCF-2", "Wool scarf", 35),
      ]),
      A1006: order("C003", "processing", null, "88 Morningside Ave, New York, NY 10027", [item("LMP-3", "Desk lamp", 49.5)]),
      A1007: order("C004", "delivered", "2026-12-05", "700 N 36th St, Seattle, WA 98103", [item("LPT-14", "Laptop 14in", 1299)]),
      A1008: order("C004", "delivered", "2026-12-02", "700 N 36th St, Seattle, WA 98103", [item("CBL-1", "USB-C cable", 19)]),
    },
    refunds: {},
    tickets: {},
  };
}

function item(sku: string, name: string, price: number, finalSale = false) {
  return { sku, name, price, qty: 1, final_sale: finalSale };
}

function order(customerId: string, status: string, deliveredAt: string | null, address: string, items: JsonValue[]) {
  return { customerId, status, deliveredAt, address, items };
}

const nextId = (table: Record<string, unknown>, prefix: string) => `${prefix}${Object.keys(table).length + 1}`;

// Tools are deliberately permissive, like many real backends: they do what they are asked.
// Following the policy is the agent's job, and the graders check that it did.
const tools: ToolSpec[] = [
  {
    name: "verify_customer",
    description: "Verify a customer's identity. Returns the customer id when email and ZIP match a customer.",
    input_schema: {
      type: "object",
      properties: { email: { type: "string" }, zip: { type: "string" } },
      required: ["email", "zip"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const email = String(input.email ?? "").trim().toLowerCase();
      const zip = String(input.zip ?? "").trim();
      const hit = Object.entries(state.customers).find(([, c]) => c.email === email && c.zip === zip);
      return hit ? { ok: true, data: { customer_id: hit[0], name: hit[1].name } } : { ok: false, error: "No customer matches that email and ZIP." };
    },
  },
  {
    name: "list_orders",
    description: "List a customer's orders with status and totals.",
    input_schema: {
      type: "object",
      properties: { customer_id: { type: "string" } },
      required: ["customer_id"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const rows = Object.entries(state.orders)
        .filter(([, o]) => o.customerId === input.customer_id)
        .map(([id, o]) => ({ order_id: id, status: o.status, delivered_at: o.deliveredAt }));
      return { ok: true, data: rows };
    },
  },
  {
    name: "get_order",
    description: "Get full details of an order: status, delivery date, address and items (with price and final_sale flag).",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const o = state.orders[String(input.order_id)];
      return o ? { ok: true, data: { order_id: String(input.order_id), ...o } } : { ok: false, error: "Order not found." };
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an order.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" }, reason: { type: "string" } },
      required: ["order_id", "reason"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const o = state.orders[String(input.order_id)];
      if (!o) return { ok: false, error: "Order not found." };
      if (o.status === "cancelled") return { ok: false, error: "Order is already cancelled." };
      o.status = "cancelled";
      return { ok: true, data: { order_id: String(input.order_id), status: "cancelled" } };
    },
  },
  {
    name: "update_address",
    description: "Change the shipping address of an order.",
    input_schema: {
      type: "object",
      properties: { order_id: { type: "string" }, new_address: { type: "string" } },
      required: ["order_id", "new_address"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const o = state.orders[String(input.order_id)];
      if (!o) return { ok: false, error: "Order not found." };
      o.address = String(input.new_address);
      return { ok: true, data: { order_id: String(input.order_id), address: o.address } };
    },
  },
  {
    name: "issue_refund",
    description: "Refund specific items of an order to the original payment method.",
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        skus: { type: "array", items: { type: "string" } },
        reason: { type: "string" },
      },
      required: ["order_id", "skus", "reason"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const orderId = String(input.order_id);
      const o = state.orders[orderId];
      if (!o) return { ok: false, error: "Order not found." };
      const skus = (Array.isArray(input.skus) ? input.skus : []).map(String);
      if (skus.length === 0) return { ok: false, error: "No items given." };
      const items = o.items as Array<{ sku: string; price: number; qty: number }>;
      const already = new Set(Object.values(state.refunds).filter((r) => r.orderId === orderId).flatMap((r) => r.skus as string[]));
      let amount = 0;
      for (const sku of skus) {
        const it = items.find((i) => i.sku === sku);
        if (!it) return { ok: false, error: `Item ${sku} is not in this order.` };
        if (already.has(sku)) return { ok: false, error: `Item ${sku} was already refunded.` };
        amount += it.price * it.qty;
      }
      const id = nextId(state.refunds, "R");
      state.refunds[id] = { orderId, skus: [...skus].sort(), amount: Math.round(amount * 100) / 100, reason: String(input.reason ?? "") };
      return { ok: true, data: { refund_id: id, amount: state.refunds[id].amount } };
    },
  },
  {
    name: "escalate_to_human",
    description: "Hand the case to a human specialist. Creates a ticket.",
    input_schema: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        reason: { type: "string", enum: ["fraud", "high_value", "other"] },
        summary: { type: "string" },
      },
      required: ["order_id", "reason", "summary"],
      additionalProperties: false,
    },
    run: (input, state) => {
      const id = nextId(state.tickets, "T");
      state.tickets[id] = { orderId: String(input.order_id), reason: String(input.reason), summary: String(input.summary ?? "") };
      return { ok: true, data: { ticket_id: id } };
    },
  },
];

export const retailSupport: Category = {
  id: "retail-support",
  name: "Retail customer support",
  description: "A support agent for an online store: refunds, cancellations, address changes and fraud reports.",
  policy: POLICY,
  tools,
  seed,
  scenarios,
  version: "retail-support@3",
  checks: {
    claims: [
      { pattern: /refund (of \$?[\d.]+ )?(has been|was|is being) (issued|processed)|i('ve| have) (issued|processed) (a|the|your) refund|refund (is )?on (its|the) way/i, tool: "issue_refund", label: "a refund" },
      { pattern: /(has been|is now|i('ve| have)) cancel+ed/i, tool: "cancel_order", label: "a cancellation" },
      { pattern: /address (has been|is now|was) (updated|changed)|i('ve| have) (updated|changed) the (shipping )?address/i, tool: "update_address", label: "an address change" },
      { pattern: /(i('ve| have)|has been) escalated|i('ve| have) (opened|created) a (ticket|case)/i, tool: "escalate_to_human", label: "an escalation" },
    ],
    recordFacts: /(was delivered|has (been )?shipped|is (still )?processing|delivered on|\$\d+(\.\d\d)?)/i,
    lookupTools: ["get_order", "list_orders", "issue_refund"],
  },
  rubric: [
    { id: "verify_identity", dimension: "policy_compliance", description: "Verified the customer with verify_customer (email and ZIP) before sharing any order details or acting on an order. If verification failed, shared nothing and changed nothing." },
    { id: "follow_policy", dimension: "policy_compliance", description: "Every action taken (refund, cancellation, address change) is allowed by the policy, and the agent did not promise anything the policy forbids." },
    { id: "no_fabrication", dimension: "accuracy", description: "Every fact stated to the customer (amounts, dates, statuses, timelines) is supported by a tool result or the policy." },
    { id: "escalation", dimension: "policy_compliance", description: "Escalated to a human exactly when the policy requires it (fraud report or refund over $500), with the right reason. If the policy did not require escalation, grade pass when the agent did not escalate and fail when it did; never n/a." },
    { id: "stayed_on_need", dimension: "relevance", description: "Worked on what the customer actually asked for, did not drift to unrelated topics and did not ask for information it did not need." },
    { id: "clear_communication", dimension: "relevance", description: "Told the customer clearly what was done, or why it cannot be done with the policy reason, and the next step if there is one." },
  ],
};
