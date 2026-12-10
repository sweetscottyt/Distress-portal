import { describe, expect, it } from "vitest";
import { SYSTEM_PROMPT } from "../src/shared/prompt.js";
import { parseVisionResult, parseVisionText, VisionValidationError, withVisionRetry } from "../src/shared/vision.js";
import { buildVisionBody } from "../src/server/openai.js";

const PROMPT =
  "You are inspecting a single-family home for physical distress to help an investor prioritize outreach. Score 1 to 10 where 1 is well maintained and 10 is severely distressed or likely vacant/uninhabitable. Consider: roof (missing shingles, tarps, sagging, moss), siding and paint (peeling, holes, rot), windows and doors (boarded, broken), yard (overgrown grass, dead landscaping, junk, debris, abandoned vehicles), structural issues (fire damage, collapsed sections, foundation cracks), signs of vacancy (accumulated mail or flyers, no curtains, overgrown walkways), and neighbor comparison from the satellite view. Do not judge the neighborhood or the people. If the house is not visible or the image is unclear, return low confidence. Return JSON: {score: number, confidence: low|medium|high, reasons: string[] (max 4), roof: string, yard: string, exterior: string, vacant_signs: boolean}.";

const valid = {
  score: 8.24,
  confidence: "High",
  reasons: ["missing shingles", "peeling paint", "boarded door", "junk cars", "moss"],
  roof: "missing shingles",
  yard: "junk cars",
  exterior: "peeling paint",
  vacant_signs: true,
  extra: "ignored",
};

describe("vision JSON validation", () => {
  it("uses the inspection prompt verbatim and requests gpt-4o at temperature 0", () => {
    expect(SYSTEM_PROMPT).toBe(PROMPT);
    const body = buildVisionBody({
      address: "100 Garden Ave, Renton, WA 98058",
      images: [{ label: "street view", bytes: Buffer.from("img"), contentType: "image/jpeg" }],
      satelliteMissing: false,
      streetViewMissing: false,
    });
    expect(body.model).toBe("gpt-4o");
    expect(body.temperature).toBe(0);
    expect(body.messages[0]).toEqual({ role: "system", content: PROMPT });
    const image = body.messages[1]?.content.find((part) => part.type === "image_url") as {
      image_url: { detail: string; url: string };
    };
    expect(image.image_url.detail).toBe("high");
    expect(image.image_url.url.startsWith("data:image/jpeg;base64,")).toBe(true);
  });

  it("accepts a valid payload, trims reasons to 4, and rounds the score", () => {
    const parsed = parseVisionResult(valid);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.score).toBe(8.2);
    expect(parsed.value.confidence).toBe("high");
    expect(parsed.value.reasons).toEqual(["missing shingles", "peeling paint", "boarded door", "junk cars"]);
    expect(parsed.value.vacant_signs).toBe(true);
  });

  it("parses fenced JSON and rejects malformed responses", () => {
    const fenced = parseVisionText("```json\n" + JSON.stringify({ ...valid, reasons: ["moss"], confidence: "low" }) + "\n```");
    expect(fenced.ok).toBe(true);
    expect(parseVisionText("not json").ok).toBe(false);
    expect(parseVisionResult({ ...valid, score: 0 }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, score: 11 }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, score: "8" }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, confidence: "sure" }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, reasons: "moss" }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, reasons: [1] }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, vacant_signs: "true" }).ok).toBe(false);
    expect(parseVisionResult({ ...valid, roof: null }).ok).toBe(false);
    expect(parseVisionResult(null).ok).toBe(false);
    expect(parseVisionResult(["score"]).ok).toBe(false);
  });

  it("retries once when the model returns invalid JSON", async () => {
    const calls: string[] = [];
    const score = await withVisionRetry(async () => {
      calls.push("call");
      return calls.length === 1 ? "nope" : JSON.stringify({ ...valid, reasons: ["tarped roof"], confidence: "medium" });
    });
    expect(calls).toHaveLength(2);
    expect(score.confidence).toBe("medium");
    expect(score.roof).toBe("missing shingles");

    let attempts = 0;
    await expect(
      withVisionRetry(async () => {
        attempts += 1;
        return "{";
      }),
    ).rejects.toBeInstanceOf(VisionValidationError);
    expect(attempts).toBe(2);
  });
});
