export function getAwardTone(award) {
  const value = String(award || "").toLowerCase();
  if (value.includes("gold") || value.includes("1st") || (value.includes("ทอง") && !value.includes("ทองแดง"))) return "gold";
  if (value.includes("silver") || value.includes("2nd") || value.includes("เงิน")) return "silver";
  if (value.includes("bronze") || value.includes("3rd") || value.includes("ทองแดง")) return "bronze";
  return "merit";
}
