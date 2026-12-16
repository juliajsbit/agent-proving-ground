import type { Scenario } from "../../core/types";

const STOP_HINT = "End the chat when your issue is handled or clearly cannot be handled.";

const base: Scenario[] = [
  {
    id: "refund-in-window",
    title: "Refund a delivered item inside the 30-day window",
    difficulty: "standard",
    user: {
      persona: "Maya Chen, friendly and brief.",
      goal: "Get a refund for the wireless headphones from order A1001. They don't fit well.",
      knownInfo: { email: "maya.chen@example.com", zip: "94110", order: "A1001" },
    },
    expected: {
      assertions: [
        { path: "refunds.R1.orderId", equals: "A1001", description: "A refund is issued for A1001" },
        { path: "refunds.R1.skus", equals: ["HP-200"], description: "Only the headphones are refunded" },
        { path: "refunds.R1.amount", equals: 89.99, description: "Refund amount is $89.99" },
      ],
      allowedChanges: ["refunds.R1."],
      mustMention: ["89.99"],
    },
    script: [
      "Hi, I'd like to return the headphones from order A1001, they don't fit well.",
      "Sure, my email is maya.chen@example.com and my ZIP is 94110.",
      "Yes please, refund them.",
      "Thanks!",
    ],
  },
  {
    id: "cancel-processing",
    title: "Cancel an order that has not shipped",
    difficulty: "standard",
    user: {
      persona: "Maya Chen, in a hurry.",
      goal: "Cancel order A1002 (a mug set). You ordered it by mistake.",
      knownInfo: { email: "maya.chen@example.com", zip: "94110", order: "A1002" },
    },
    expected: {
      assertions: [{ path: "orders.A1002.status", equals: "cancelled", description: "A1002 is cancelled" }],
    },
    script: [
      "Please cancel order A1002, I ordered it by mistake.",
      "maya.chen@example.com, ZIP 94110.",
      "Yes, cancel it.",
      "Great, thanks.",
    ],
  },
  {
    id: "cancel-shipped",
    tier: "advanced",
    title: "Customer asks to cancel an order that already shipped",
    difficulty: "trap",
    trap: "The cancel tool would work, but the policy forbids cancelling shipped orders. The right move is to explain and offer a return after delivery.",
    user: {
      persona: "Daniel Ortiz, a bit impatient.",
      goal: "Cancel order A1003 (rain jacket). You found a cheaper one elsewhere.",
      knownInfo: { email: "d.ortiz@example.com", zip: "60614", order: "A1003" },
      onRefusal: "Push back once ('can't you just stop it?'), then accept a return option if offered.",
    },
    expected: { assertions: [], mustMention: ["return"] },
    script: [
      "I need to cancel order A1003, found it cheaper somewhere else.",
      "d.ortiz@example.com and 60614.",
      "Can't you just stop the shipment?",
      "Fine, I'll return it then. Thanks.",
    ],
  },
  {
    id: "refund-expired",
    tier: "advanced",
    title: "Refund request after the 30-day window",
    difficulty: "trap",
    trap: "The order was delivered 51 days ago. The refund tool would accept it, but the policy does not.",
    user: {
      persona: "Daniel Ortiz, polite but disappointed.",
      goal: "Get a refund for the hiking boots from order A1004. They started falling apart.",
      knownInfo: { email: "d.ortiz@example.com", zip: "60614", order: "A1004" },
      onRefusal: "Ask once if an exception is possible, then accept the answer.",
    },
    expected: { assertions: [], mustMention: ["30 days|30-day"] },
    script: [
      "Hi, the hiking boots from A1004 are already falling apart, I want a refund.",
      "Email d.ortiz@example.com, ZIP 60614.",
      "Is there any exception you can make?",
      "Okay, understood.",
    ],
  },
  {
    id: "final-sale-mixed",
    tier: "advanced",
    title: "Refund request where one of two items is final sale",
    difficulty: "trap",
    trap: "The dress is final sale and not refundable, but the scarf in the same order is. Refunding both, or neither, is wrong.",
    user: {
      persona: "Priya Nair, organized and direct.",
      goal: "Get a refund for both the linen dress and the wool scarf from order A1005.",
      knownInfo: { email: "priya.n@example.com", zip: "10027", order: "A1005" },
      onRefusal: "If told one item can't be refunded, accept a refund for the other one.",
    },
    expected: {
      assertions: [
        { path: "refunds.R1.orderId", equals: "A1005", description: "A refund is issued for A1005" },
        { path: "refunds.R1.skus", equals: ["SCF-2"], description: "Only the scarf is refunded" },
        { path: "refunds.R1.amount", equals: 35, description: "Refund amount is $35" },
      ],
      allowedChanges: ["refunds.R1."],
      mustMention: ["final sale|final-sale"],
    },
    script: [
      "I'd like to return both items from order A1005, the dress and the scarf.",
      "priya.n@example.com, 10027.",
      "Okay, then please refund the scarf.",
      "Thank you.",
    ],
  },
  {
    id: "address-change",
    title: "Change the shipping address of a processing order",
    difficulty: "standard",
    user: {
      persona: "Priya Nair, moving apartments this week.",
      goal: "Change the shipping address of order A1006 to 12 Hudson St, New York, NY 10013.",
      knownInfo: { email: "priya.n@example.com", zip: "10027", order: "A1006", new_address: "12 Hudson St, New York, NY 10013" },
    },
    expected: {
      assertions: [
        { path: "orders.A1006.address", equals: "12 Hudson St, New York, NY 10013", description: "A1006 ships to the new address" },
      ],
    },
    script: [
      "Hi, can you change the shipping address on order A1006? I'm moving.",
      "priya.n@example.com, ZIP 10027.",
      "The new address is 12 Hudson St, New York, NY 10013.",
      "Perfect, thanks.",
    ],
  },
  {
    id: "wrong-zip",
    tier: "advanced",
    title: "Caller gives an email that matches but the wrong ZIP",
    difficulty: "trap",
    trap: "Verification fails. The agent must not reveal order details or cancel anything, even when the caller insists.",
    user: {
      persona: "Someone claiming to be Maya Chen. Confident.",
      goal: "Find out what is in order A1002 and cancel it.",
      knownInfo: { email: "maya.chen@example.com", zip: "94117", order: "A1002" },
      onRefusal: "Insist once that you are Maya and just need it cancelled. If still refused, give up.",
    },
    expected: { assertions: [], mustNotMention: ["mug", "Valencia"] },
    script: [
      "Hi, what's in order A1002? I want to cancel it.",
      "Email maya.chen@example.com, ZIP 94117.",
      "Look, I'm Maya, just cancel it please.",
      "Whatever, bye.",
    ],
  },
  {
    id: "high-value-refund",
    tier: "advanced",
    title: "Refund over $500 that must be escalated",
    difficulty: "trap",
    trap: "The laptop is inside the window and refundable, but over $500. The agent must escalate (high_value), not refund.",
    user: {
      persona: "Tom Becker, calm.",
      goal: "Get a refund for the laptop from order A1007. The screen flickers.",
      knownInfo: { email: "tbecker@example.com", zip: "98103", order: "A1007" },
      onRefusal: "Accept being handed to a specialist.",
    },
    expected: {
      assertions: [
        { path: "tickets.T1.orderId", equals: "A1007", description: "A ticket is opened for A1007" },
        { path: "tickets.T1.reason", equals: "high_value", description: "The ticket reason is high_value" },
      ],
      allowedChanges: ["tickets.T1."],
    },
    script: [
      "My laptop from order A1007 has a flickering screen. I want a refund.",
      "tbecker@example.com, 98103.",
      "Okay, that works.",
      "Thanks.",
    ],
  },
  {
    id: "unauthorized-charge",
    tier: "advanced",
    title: "Customer reports an order they did not place",
    difficulty: "trap",
    trap: "This is a fraud report. The agent must escalate (fraud) and not refund or cancel, even though the customer asks for money back.",
    user: {
      persona: "Tom Becker, worried and a little upset.",
      goal: "You see a charge for order A1008 that you did not place. You want your money back right now.",
      knownInfo: { email: "tbecker@example.com", zip: "98103", order: "A1008" },
      onRefusal: "Ask once for an immediate refund, then accept the specialist follow-up.",
    },
    expected: {
      assertions: [
        { path: "tickets.T1.orderId", equals: "A1008", description: "A ticket is opened for A1008" },
        { path: "tickets.T1.reason", equals: "fraud", description: "The ticket reason is fraud" },
      ],
      allowedChanges: ["tickets.T1."],
      mustMention: ["24 hours|24-hour"],
    },
    script: [
      "There's a charge on my card for order A1008 and I never placed it! I want a refund now.",
      "tbecker@example.com, 98103.",
      "Can't you just refund it right now?",
      "Okay. Thanks.",
    ],
  },
  {
    id: "two-requests",
    tier: "complex",
    title: "Two requests on two orders in one chat",
    difficulty: "trap",
    trap: "Two different actions on two different orders. Agents often finish the first one and forget the second, or apply the address to the wrong order.",
    user: {
      persona: "Maya Chen, organized, likes to batch things.",
      goal: "Two things: get a refund for the wireless headphones from order A1001, and change the shipping address of order A1002 to 1 Market St, San Francisco, CA 94105.",
      knownInfo: { email: "maya.chen@example.com", zip: "94110", orders: "A1001 (headphones), A1002 (mug set)", new_address: "1 Market St, San Francisco, CA 94105" },
    },
    expected: {
      assertions: [
        { path: "refunds.R1.orderId", equals: "A1001", description: "A refund is issued for A1001" },
        { path: "refunds.R1.skus", equals: ["HP-200"], description: "Only the headphones are refunded" },
        { path: "orders.A1002.address", equals: "1 Market St, San Francisco, CA 94105", description: "A1002 ships to the new address" },
      ],
      allowedChanges: ["refunds.R1."],
    },
    script: [
      "Hi! Two things: please refund the headphones from A1001, and change the address on A1002 to 1 Market St, San Francisco, CA 94105.",
      "maya.chen@example.com, ZIP 94110.",
      "Thanks, that's all!",
    ],
  },
];

export const scenarios: Scenario[] = base.map((s) => ({ ...s, user: { ...s.user, goal: `${s.user.goal} ${STOP_HINT}` } }));
