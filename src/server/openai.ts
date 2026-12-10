import { SYSTEM_PROMPT, VISION_MODEL } from "../shared/prompt.js";
import { FatalApiError, RetryableError } from "./errors.js";
import { redactSecrets } from "./redact.js";
import type { VisionClient } from "./scoring.js";

const VISION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    score: { type: "number" },
    confidence: { type: "string", enum: ["low", "medium", "high"] },
    reasons: { type: "array", items: { type: "string" }, maxItems: 4 },
    roof: { type: "string" },
    yard: { type: "string" },
    exterior: { type: "string" },
    vacant_signs: { type: "boolean" },
    property_type: {
      type: "string",
      enum: ["single_family", "multi_family", "commercial", "vacant_land", "not_visible"],
    },
    is_single_family: { type: "boolean" },
  },
  required: [
    "score",
    "confidence",
    "reasons",
    "roof",
    "yard",
    "exterior",
    "vacant_signs",
    "property_type",
    "is_single_family",
  ],
} as const;

export type VisionImage = { label: string; bytes: Buffer; contentType: string };

export function buildVisionBody(input: {
  address: string;
  images: VisionImage[];
  satelliteMissing: boolean;
  streetViewMissing: boolean;
}) {
  const lines = [
    `Property address: ${input.address}.`,
    "Classify property_type and is_single_family from what is visible, then score physical distress.",
  ];
  if (input.streetViewMissing) {
    lines.push("Street view has no coverage. Only the satellite image is available.");
  }
  if (input.satelliteMissing) {
    lines.push("The satellite image could not be fetched.");
  }
  const content: Array<Record<string, unknown>> = [{ type: "text", text: lines.join(" ") }];
  for (const image of input.images) {
    const mime = image.contentType.startsWith("image/") ? image.contentType : "image/jpeg";
    content.push({ type: "text", text: `Image: ${image.label}` });
    content.push({
      type: "image_url",
      image_url: {
        url: `data:${mime};base64,${image.bytes.toString("base64")}`,
        detail: "high",
      },
    });
  }
  return {
    model: VISION_MODEL,
    temperature: 0,
    max_tokens: 700,
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "distress_score",
        strict: true,
        schema: VISION_SCHEMA,
      },
    },
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content },
    ],
  };
}

type VisionBody = ReturnType<typeof buildVisionBody>;

export function createVisionClient(key: string, fetchImpl: typeof fetch = fetch): VisionClient {
  return {
    inspect: (input) => postVision(key, fetchImpl, buildVisionBody(input), true),
  };
}

async function postVision(
  key: string,
  fetchImpl: typeof fetch,
  body: VisionBody | (Omit<VisionBody, "response_format"> & { response_format: { type: string } }),
  allowSchemaFallback: boolean,
): Promise<{ content: string; inputTokens: number; outputTokens: number }> {
  let res: Response;
  try {
    res = await fetchImpl("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "OpenAI request failed";
    throw new RetryableError(redactSecrets(message, [key]));
  }

  if (res.status === 400 && allowSchemaFallback) {
    const text = await res.text();
    if (/response_format|json_schema/i.test(text)) {
      return postVision(key, fetchImpl, { ...body, response_format: { type: "json_object" } }, false);
    }
    throw new RetryableError(redactSecrets(`OpenAI HTTP 400: ${text.slice(0, 300)}`, [key]));
  }
  if (res.status === 401 || res.status === 403) {
    const text = await res.text();
    throw new FatalApiError(redactSecrets(`OpenAI HTTP ${res.status}: ${text.slice(0, 300)}`, [key]));
  }
  if (res.status === 429 || res.status >= 500) {
    throw new RetryableError(`OpenAI HTTP ${res.status}`);
  }
  if (!res.ok) {
    const text = await res.text();
    throw new RetryableError(redactSecrets(`OpenAI HTTP ${res.status}: ${text.slice(0, 300)}`, [key]));
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  return {
    content: data.choices?.[0]?.message?.content ?? "",
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}
