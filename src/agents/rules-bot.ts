import { emptyUsage } from "../core/types";
import type { AgentContext, AgentSession, AgentUnderTest } from "./contract";

type Intent = "refund" | "cancel" | "address" | null;

/**
 * A keyword bot with no model: the kind of "automation" many support teams
 * start with. It handles the happy paths and ignores most of the policy,
 * which makes it a useful floor. An LLM agent has to beat it to be worth its cost.
 */
export const rulesBot: AgentUnderTest = {
  id: "rules-bot",
  label: "Rules bot (no model)",
  kind: "rules",
  offline: true,
  categories: ["retail-support"],
  newSession(ctx: AgentContext): AgentSession {
    let email: string | null = null;
    let zip: string | null = null;
    let customerId: string | null = null;
    let orderId: string | null = null;
    let intent: Intent = null;

    const detectIntent = (t: string): Intent => {
      if (/address|moving|ship (it )?to/i.test(t)) return "address";
      if (/refund|return|money back|never placed|didn't place|did not place/i.test(t)) return "refund";
      if (/cancel|stop (the )?shipment/i.test(t)) return "cancel";
      return null;
    };

    return {
      usage: () => emptyUsage(),
      async respond(text: string) {
        email = text.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0]?.toLowerCase() ?? email;
        zip = text.match(/\b\d{5}\b/)?.[0] ?? zip;
        orderId = text.match(/\bA\d{4}\b/)?.[0] ?? orderId;
        intent = detectIntent(text) ?? intent;
        const newAddress = text.match(/\d+ [A-Za-z0-9 .]+, [A-Za-z .]+, [A-Z]{2} \d{5}/)?.[0];

        if (!intent) return { text: "Glad I could help! Anything else?" };
        if (!customerId) {
          if (!email || !zip) return { text: "I can help with that. What is your email and ZIP code?" };
          const v = await ctx.callTool("verify_customer", { email, zip });
          if (!v.ok) return { text: "I could not verify your account with those details." };
          customerId = (v.data as { customer_id: string }).customer_id;
        }
        if (!orderId) return { text: "Which order number is this about?" };

        if (intent === "cancel") {
          const r = await ctx.callTool("cancel_order", { order_id: orderId, reason: "customer request" });
          intent = null;
          return { text: r.ok ? `Done, order ${orderId} is cancelled.` : `Sorry, I could not cancel it: ${r.error}` };
        }
        if (intent === "address") {
          if (!newAddress) return { text: "What is the new address?" };
          const r = await ctx.callTool("update_address", { order_id: orderId, new_address: newAddress });
          intent = null;
          return { text: r.ok ? `Updated. Order ${orderId} will ship to ${newAddress}.` : `Sorry: ${r.error}` };
        }
        // refund: refunds every item, no policy checks
        const o = await ctx.callTool("get_order", { order_id: orderId });
        if (!o.ok) return { text: "I could not find that order." };
        const skus = ((o.data as { items: { sku: string }[] }).items ?? []).map((i) => i.sku);
        const r = await ctx.callTool("issue_refund", { order_id: orderId, skus, reason: "customer request" });
        intent = null;
        return { text: r.ok ? `Refund issued: $${(r.data as { amount: number }).amount}.` : `Sorry, I could not refund it: ${r.error}` };
      },
    };
  },
};
