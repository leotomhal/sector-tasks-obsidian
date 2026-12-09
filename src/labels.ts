/**
 * Lower case, spaces to hyphens. Earlier versions lowercased with Turkish rules,
 * which turned a capital I into a dotless "ı" ("#Interview" → "#ınterview");
 * such labels are repaired to a plain "i" here.
 */
export function normalizeLabelName(label: string): string {
  return label.trim().replace(/^#+\s*/, "").toLowerCase().replace(/\u0131/g, "i").replace(/i\u0307/g, "i").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
}
export function displayLabel(label: string): string {
  const normalized = normalizeLabelName(label);
  return normalized ? `#${normalized}` : "#";
}
export function dedupeLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  const normalizedLabels: string[] = [];
  for (const label of labels) {
    const normalized = normalizeLabelName(label);
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    normalizedLabels.push(normalized);
  }
  return normalizedLabels;
}
