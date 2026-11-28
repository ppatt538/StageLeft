import OpenAI from "openai";

let client: OpenAI | undefined;

export function isAIConfigured(): boolean {
  return Boolean(process.env.OPENAI_API_KEY ||
    (process.env.AI_INTEGRATIONS_OPENAI_BASE_URL && process.env.AI_INTEGRATIONS_OPENAI_API_KEY));
}

export function aiModel(): string {
  return process.env.OPENAI_MODEL ||
    (process.env.OPENAI_API_KEY ? "gpt-5.4-mini" : "gpt-5.6-luna");
}

/** The VPS uses its own provider key; the development preview uses the managed proxy. */
export function getOpenAI(): OpenAI {
  if (!isAIConfigured()) throw new Error("AI is not configured");
  if (!client) {
    const direct = Boolean(process.env.OPENAI_API_KEY);
    client = new OpenAI({
      apiKey: direct ? process.env.OPENAI_API_KEY : process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
      baseURL: direct ? (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1") : process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
      timeout: 90_000,
      maxRetries: 2,
    });
  }
  return client;
}
