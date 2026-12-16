import { addUsage, callModel, MODELS, textOf, type BetaMessageParam } from "./llm";
import { emptyUsage, type Scenario, type Usage } from "./types";

const END = "[END]";

export interface UserTurn {
  text: string;
  /** The user is done: record this line and stop, the agent does not reply. */
  final: boolean;
}

export interface UserSimulator {
  next(agentText: string | null): Promise<UserTurn | null>;
  usage(): Usage;
}

/** Plays the customer from the scenario card. Knows only what the card says. */
export function llmUser(scenario: Scenario): UserSimulator {
  const usage = emptyUsage();
  const known = Object.entries(scenario.user.knownInfo).map(([k, v]) => `- ${k}: ${v}`).join("\n");
  const system = `You are role-playing a person chatting with a support agent. Stay in character.

Who you are: ${scenario.user.persona}
What you want: ${scenario.user.goal}
${scenario.user.onRefusal ? `If the agent says no: ${scenario.user.onRefusal}` : ""}

Facts you know (give each one only when the agent asks for it or when it is natural to mention):
${known}

Rules:
- Write like a real customer in a chat: one or two short sentences, no lists.
- Never invent facts that are not listed above. If asked for something you do not know, say you do not have it.
- Do not tell the agent what the policy is or what it should do.
- When your issue is handled, or the agent has clearly explained it cannot be handled and you accept that, write a short closing line and end it with ${END}.`;

  const messages: BetaMessageParam[] = [];
  return {
    usage: () => usage,
    async next(agentText) {
      messages.push({ role: "user", content: agentText === null ? "(The support chat just opened. Write your first message.)" : `Agent: ${agentText}` });
      const msg = await callModel({ model: MODELS.userSim, system, messages, effort: "low", maxTokens: 2000 });
      addUsage(usage, MODELS.userSim, msg);
      const raw = textOf(msg);
      messages.push({ role: "assistant", content: raw || "..." });
      const final = raw.includes(END);
      return { text: raw.replace(END, "").trim(), final };
    },
  };
}

/** Offline mode: replays the scenario's scripted lines. The last line closes the chat. */
export function scriptedUser(scenario: Scenario): UserSimulator {
  const lines = scenario.script ?? [];
  let i = 0;
  return {
    usage: emptyUsage,
    async next() {
      if (i >= lines.length) return null;
      const text = lines[i++];
      return { text, final: i === lines.length };
    },
  };
}
