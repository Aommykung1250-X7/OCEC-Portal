const labels = { firstName: "ชื่อ", middleName: "ชื่อกลาง", lastName: "นามสกุล" };

export function englishNameErrors(profile) {
  const errors = {};
  for (const [key, label] of Object.entries(labels)) {
    const value = String(profile[key + "En"] ?? profile[key] ?? "").trim();
    if (!value && key !== "middleName") errors[key] = `กรุณากรอก${label}ภาษาอังกฤษ`;
    else if (value && !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(value)) {
      errors[key] = `กรุณากรอก${label}เป็นภาษาอังกฤษเท่านั้น`;
    }
  }
  return errors;
}

export function checkEnglishNames(profile) {
  const message = Object.values(englishNameErrors(profile))[0];
  if (message) throw Object.assign(new Error(message), { statusCode: 400 });
}
