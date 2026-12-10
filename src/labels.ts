/** Lower case, spaces to hyphens. Letters of every language are kept as they are. */
export function normalizeLabelName(label: string): string {
  return label.trim().replace(/^#+\s*/, "").toLowerCase().replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
}
/**
 * Versions before 1.8.0 lowercased labels with Turkish rules, so a capital I
 * became a dotless "ı" ("#Interview" → "#ınterview"). Only the "Normalize
 * labels" command repairs that, so real Turkish labels are never changed
 * behind the user's back.
 */
export function repairDotlessI(label: string): string {
  return label.replace(/\u0131/g, "i");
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
