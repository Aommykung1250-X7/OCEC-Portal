import { formatCivilDateInput } from "../../examUtils.js";

const genderLabels = {
  Male: "ชาย",
  Female: "หญิง",
  "Prefer not to say": "ไม่ประสงค์ระบุ",
};

export function ApplicantReviewDetails({ applicant }) {
  const customSchool = applicant.schoolName === "Other";
  const details = [
    ["ชื่อ–นามสกุล (ภาษาอังกฤษ)", [applicant.firstName, applicant.middleName, applicant.lastName].filter(Boolean).join(" ")],
    ["ชื่อ–นามสกุล (ภาษาไทย)", [applicant.thaiFirstName, applicant.thaiLastName].filter(Boolean).join(" ")],
    ["เพศ", genderLabels[applicant.gender] || applicant.gender],
    ["วันเกิด (ค.ศ.)", formatCivilDateInput(applicant.dateOfBirth)],
    [customSchool ? "ชื่อโรงเรียนภาษาอังกฤษสำหรับเกียรติบัตร" : "โรงเรียน", customSchool ? applicant.certificateSchoolName : applicant.schoolName],
    ["อีเมล", applicant.email],
    ["หมายเลขโทรศัพท์", applicant.phone],
    ["ที่อยู่", applicant.address1],
    ["ที่อยู่เพิ่มเติม", applicant.address2],
    ["ตำบลหรือแขวง", applicant.subdistrict],
    ["เขตหรืออำเภอ", applicant.city],
    ["จังหวัด", applicant.province],
    ["รหัสไปรษณีย์", applicant.postalCode],
  ];

  return (
    <dl className="applicant-review-details m-0 grid min-w-0 grid-cols-1 gap-x-5 gap-y-2.5 sm:grid-cols-2">
      {details.map(([label, value]) => (
        <div className="min-w-0" key={label}>
          <dt className="text-xs font-medium text-ocec-muted">{label}</dt>
          <dd className="m-0 font-semibold leading-snug text-ocec-ink">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
