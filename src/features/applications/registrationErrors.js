import { isRegistrationEmail } from "../../../shared/registrationEmail.js";
import { useState } from "react";
import { englishNameErrors } from "../../../shared/englishNames.js";
import { REGISTRATION_PHONE_PATTERN, REGISTRATION_PHONE_ERROR } from "../../../shared/registrationPhone.js";
import { getBangkokTodayISO } from "../../../shared/roundLifecycle.js";
import { isCivilDate } from "../../examUtils.js";

export function studentErrors(student) {
  const errors = englishNameErrors(student);
  for (const [key, label] of Object.entries({
    thaiFirstName: "ชื่อภาษาไทย", thaiLastName: "นามสกุลภาษาไทย",
    address1: "ที่อยู่", city: "เขตหรืออำเภอ", province: "จังหวัด", postalCode: "รหัสไปรษณีย์",
  })) {
    if (!student[key]?.trim()) errors[key] = "กรุณากรอก" + label;
  }
  if (!student.gender) errors.gender = "กรุณาเลือกเพศ";
  if (!isCivilDate(student.dateOfBirth) || student.dateOfBirth > getBangkokTodayISO()) errors.dateOfBirth = "กรุณาเลือกวันเกิดจากปฏิทิน";
  if (!student.schoolName) errors.schoolName = "กรุณาเลือกโรงเรียน";
  if (student.schoolName === "Other" && !student.certificateSchoolName?.trim()) errors.certificateSchoolName = "กรุณากรอกชื่อโรงเรียนภาษาอังกฤษ";
  if (!isRegistrationEmail(student.email)) errors.email = "กรุณากรอกอีเมลให้ถูกต้อง";
  if (!REGISTRATION_PHONE_PATTERN.test(student.phone)) errors.phone = REGISTRATION_PHONE_ERROR;
  return errors;
}

export function examErrors(student, competitions, { format, centers, center, examEmail, isFinal }) {
  const errors = {};
  if (!student.competitionIds.length) errors.competition = "กรุณาเลือกรายการสอบอย่างน้อย 1 รายการ";
  for (const id of student.competitionIds) {
    const item = competitions.find(c => c.id === id);
    if (!item) {
      errors.competition = "มีรายการสอบปิดรับสมัครแล้ว กรุณาตรวจสอบรายการที่ยังเปิดรับอีกครั้ง";
      continue;
    }
    if (!item.grades.includes(student.grades[id])) errors["grade"+id] = "กรุณาเลือกระดับชั้นที่เปิดรับในแต่ละรายการสอบ";
    if (format(id) === "Online") {
      if (!isRegistrationEmail(examEmail(id).trim())) errors["email"+id] = "กรุณากรอกอีเมลเข้าสอบที่ถูกต้องสำหรับ " + item.short;
    } else if (!isFinal && !centers(id).some(c => c.name === center(id))) {
      errors["center"+id] = "กรุณาเลือกศูนย์สอบที่เปิดสำหรับ " + item.short;
    }
  }
  return errors;
}

export function paymentErrors(slip, confirmed, fileError) {
  const errors = {};
  if (!slip?.dataUrl) errors.slip = fileError || "กรุณาแนบหลักฐานการชำระเงินก่อนส่งใบสมัคร";
  if (!confirmed) errors.confirm = "กรุณายืนยันว่าได้ตรวจสอบข้อมูลและยอดชำระเงินเรียบร้อยแล้ว";
  return errors;
}

export function useRegistrationErrors(step, id, validate) {
  const [attempt, setAttempt] = useState(null);
  const errors = attempt?.step === step && attempt.id === id ? validate(step) : {};
  function show(destination = step, applicantId = id) {
    setAttempt({ step: destination, id: applicantId });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const field = document.querySelector('.registration-form [aria-invalid="true"]:not(:disabled)');
      field?.focus({ preventScroll: true });
      (field?.closest(".field, label") || field)?.scrollIntoView({ block: "center" });
    }));
  }
  function attributes(key) {
    return errors[key] ? { "aria-invalid": true, "aria-describedby": "error-" + key } : {};
  }
  return { errors, show, attributes, clear: () => setAttempt(null) };
}
