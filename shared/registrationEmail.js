import tlds from "tlds" with { type: "json" };

const suffixes = new Set(tlds);
const misspelledDomains = new Set([
  "gnail.com", "gmai.com", "gmial.com", "gamil.com", "gmail.con", "gmail.cm",
  "hotmai.com", "hotmial.com", "outlok.com", "yaho.com",
]);
const localPart = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

// Reserved domains are used by the mock API and browser fixtures.
const testing = process.env.NODE_ENV === "test" || (typeof process !== "undefined" && !!process.env.NODE_TEST_CONTEXT);

export function isRegistrationEmail(value) {
  if (typeof value !== "string" || value.length > 254 || /\s/.test(value)) return false;
  const [local, host, extra] = value.split("@");
  if (!host || extra !== undefined || local.length > 64 || !localPart.test(local)) return false;
  const domain = host.toLowerCase();
  const labels = domain.split(".");
  if (labels.length < 2 || !labels.every(label => domainLabel.test(label)) || misspelledDomains.has(domain)) return false;
  const suffix = labels.at(-1);
  return suffixes.has(suffix) || (testing && (suffix === "test" || suffix === "example"));
}
