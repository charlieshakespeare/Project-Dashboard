import { MONTHLY_OPTIONS, columnFields, monthlyOption } from "./templateModel.js";

export const AI_TEMPLATE_PROVIDERS = {
  openai: { label: "OpenAI (ChatGPT)", keyUrl: "https://platform.openai.com/api-keys" },
  claude: { label: "Anthropic (Claude)", keyUrl: "https://platform.claude.com/settings/keys" },
  gemini: { label: "Google (Gemini)", keyUrl: "https://aistudio.google.com/api-keys" },
};

export function reportTemplateAiSections(template) {
  return template.sections.flatMap((section) => {
    const choices = MONTHLY_OPTIONS[section.kind];
    if (!choices) return [];
    const columns = section.columns ?? [];
    const options = choices.flatMap(([id, label]) => {
      const [source] = id.split("|");
      if (section.kind !== "table" || source === "none") return [{ id, label }];
      const columnMapping = columnFields(columns, source);
      return columnMapping.length && columnMapping.every(Boolean) ? [{ id, label, columnMapping }] : [];
    });
    const current = monthlyOption(section);
    return [{
      id: section.id,
      kind: section.kind,
      heading: (section.heading ?? "").slice(0, 180),
      parentHeading: (section.parentHeading ?? "").slice(0, 180),
      columns: columns.slice(0, 20).map((column) => column.slice(0, 80)),
      options,
      current: options.some((option) => option.id === current) ? current : "none|true",
    }];
  });
}

export function applyTemplateSuggestions(template, input, suggestions) {
  const invalid = () => new Error("AI returned an incomplete or unsupported set of suggestions. Try again or import without AI.");
  if (!Array.isArray(suggestions) || suggestions.length !== input.length) throw invalid();

  const allowed = new Map(input.map((section) => [section.id, section.options]));
  const byId = new Map();
  for (const suggestion of suggestions) {
    const { id, option } = suggestion ?? {};
    if (byId.has(id) || !allowed.get(id)?.some((choice) => choice.id === option)) throw invalid();
    byId.set(id, option);
  }

  const suggestedSettings = {};
  const sections = template.sections.map((section) => {
    const option = byId.get(section.id);
    if (!option) return section;
    const [source, carryValue] = option.split("|");
    const carry = carryValue === "true";
    if (source === section.source && carry === section.carry) return section;
    suggestedSettings[section.id] = option;
    return { ...section, source, carry };
  });
  return { template: { ...template, sections }, suggestedSettings };
}
