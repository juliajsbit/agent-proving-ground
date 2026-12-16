import { chromium, type Browser, type Page } from "playwright-core";
import { openEnvSession } from "../env/server";
import { emptyUsage } from "../core/types";
import type { AgentContext, AgentSession, AgentUnderTest } from "./contract";

/**
 * Evaluates an agent the way a customer meets it: through the vendor's web
 * chat widget, in a real browser. No API access or code from the vendor is
 * needed, only a page URL and three CSS selectors.
 *
 * The page is opened with ?env=<session url>. The vendor's backend uses that
 * URL as its "company systems" (see src/env/server.ts), so every action it
 * takes is still recorded and graded by the harness.
 */
export interface WidgetSelectors {
  input: string;
  send: string;
  /** Matches every agent message bubble, in order. */
  agentMessage: string;
}

export const DEFAULT_SELECTORS: WidgetSelectors = { input: "#chat-input", send: "#chat-send", agentMessage: ".msg.agent" };

let browser: Promise<Browser> | null = null;

function getBrowser(): Promise<Browser> {
  // System Chrome first (no download), bundled Chromium as a fallback.
  browser ??= chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? "chrome", headless: true }).catch(() => chromium.launch({ headless: true }));
  return browser;
}

export async function closeBrowser() {
  if (browser) (await browser).close();
  browser = null;
}

async function waitForReply(page: Page, selector: string, before: number, timeoutMs: number): Promise<string> {
  const loc = page.locator(selector);
  await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel as string).length > (n as number), [selector, before] as const, { timeout: timeoutMs });
  // Streaming widgets grow the last bubble for a while: wait until its text stops changing.
  let last = "";
  for (let stable = 0; stable < 3; ) {
    await page.waitForTimeout(300);
    const txt = (await loc.last().innerText()).trim();
    stable = txt === last && txt.length > 0 ? stable + 1 : 0;
    last = txt;
  }
  return last;
}

export function browserAgent(id: string, label: string, url: string, selectors: WidgetSelectors = DEFAULT_SELECTORS, timeoutMs = 90_000): AgentUnderTest {
  return {
    id,
    label,
    kind: "browser",
    offline: false,
    newSession(ctx: AgentContext): AgentSession {
      let page: Page | null = null;
      let closeEnv: (() => void) | null = null;
      const open = async () => {
        const env = await openEnvSession(ctx);
        closeEnv = env.close;
        const context = await (await getBrowser()).newContext();
        page = await context.newPage();
        const target = new URL(url);
        target.searchParams.set("env", env.url);
        await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
        await page.locator(selectors.input).waitFor({ timeout: 15_000 });
        return page;
      };
      return {
        usage: emptyUsage,
        async respond(text: string) {
          const p = page ?? (await open());
          const before = await p.locator(selectors.agentMessage).count();
          await p.locator(selectors.input).fill(text);
          await p.locator(selectors.send).click();
          return { text: await waitForReply(p, selectors.agentMessage, before, timeoutMs) };
        },
        async close() {
          const p = page as Page | null;
          await p?.context().close().catch(() => undefined);
          closeEnv?.();
        },
      };
    },
  };
}
