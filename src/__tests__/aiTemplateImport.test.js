import { describe, expect, it, vi } from "vitest";
import { reportTemplateAiSections, applyTemplateSuggestions } from "../reports/aiTemplateImport.js";
import { requestTemplateSuggestions } from "../../server/reportTemplateProviders.js";

const template = {
  seed: { values: { milestones: { rows: [{ c0: "Private report example" }] } } },
  sections: [
    { id: "milestones", kind: "table", heading: "Next 30 days", columns: ["Milestone", "Due"], source: "none", carry: true },
    { id: "photo", kind: "cover", heading: "", source: "none", carry: true },
  ],
};
const sections = reportTemplateAiSections(template);
const suggestions = [{ id: "milestones", option: "milestones_forecast|false" }];
const output = JSON.stringify({ suggestions });

describe("AI template import", () => {
  it("sends a limited description and updates only allowed monthly settings", () => {
    expect(JSON.stringify(sections)).not.toContain("Private report example");
    expect(sections[0].options).toContainEqual({
      id: "milestones_forecast|false", label: "Milestones due this month", columnMapping: ["milestone", "date"],
    });
    const result = applyTemplateSuggestions(template, sections, suggestions);
    expect(result.suggestedSettings).toEqual({ milestones: "milestones_forecast|false" });
    expect(result.template.sections[0]).toEqual({ ...template.sections[0], source: "milestones_forecast", carry: false });
    expect(result.template.sections[1]).toBe(template.sections[1]);
    expect(result.template.seed).toBe(template.seed);
  });

  it("rejects unknown sections, missing results and unsupported dashboard mappings", () => {
    for (const invalid of [[], [{ id: "photo", option: "none|false" }], [{ id: "milestones", option: "risks|true" }]]) {
      expect(() => applyTemplateSuggestions(template, sections, invalid)).toThrow("unsupported set of suggestions");
    }
    const extra = { ...sections[0], id: "duplicate-check" };
    expect(() => applyTemplateSuggestions(template, [...sections, extra], [...suggestions, ...suggestions])).toThrow();
  });

  it.each([
    ["openai", "api.openai.com", "Authorization", "Bearer demo-key", { status: "completed", output: [{ content: [{ type: "output_text", text: output }] }] }],
    ["claude", "api.anthropic.com", "x-api-key", "demo-key", { stop_reason: "end_turn", content: [{ type: "text", text: output }] }],
    ["gemini", "generativelanguage.googleapis.com", "x-goog-api-key", "demo-key", { candidates: [{ finishReason: "STOP", content: { parts: [{ text: output }] } }] }],
  ])("adapts %s requests and responses", async (provider, host, header, value, reply) => {
    const send = vi.fn(async () => new Response(JSON.stringify(reply)));
    await expect(requestTemplateSuggestions({ provider, apiKey: "demo-key", sections }, send)).resolves.toEqual(suggestions);
    const [url, request] = send.mock.calls[0];
    expect(new URL(url).hostname).toBe(host);
    expect(request.headers[header]).toBe(value);
    expect(request.body).toContain("Next 30 days");
    expect(request.body).not.toContain("demo-key");
  });

  it("keeps raw provider errors out of the returned message", async () => {
    const send = async () => new Response("a sensitive provider response", { status: 401 });
    await expect(requestTemplateSuggestions({ provider: "openai", apiKey: "demo-key", sections }, send))
      .rejects.toThrow("OpenAI rejected the request. Check the API key and model access.");
  });
});
