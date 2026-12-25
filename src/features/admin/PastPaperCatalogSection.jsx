import { useEffect, useMemo, useState } from "react";
import { Archive, ArchiveRestore, Pencil, Plus, Search, X } from "lucide-react";
import { useConfirm } from "../../ConfirmDialog.jsx";
import { Button, Icon } from "../../components/ui/index.jsx";
import {
  getCompetitionLabel,
  PAST_PAPER_ROUND_TYPES,
  validatePastPaperFormInput,
} from "../../../shared/pastPapers.js";

const CONTROL_CLASS =
  "min-h-11 w-full min-w-0 rounded-lg border border-solid border-[#d7e0ee] bg-white px-2.5 text-sm text-[#0f1b44] shadow-none outline-none transition-colors placeholder:text-[#94a3b8] hover:border-[#b9c8e3] focus:border-[#1d39a8] focus:ring-2 focus:ring-[#1d39a8]/15 focus-visible:outline-none sm:h-9 sm:min-h-0 sm:text-xs";

function formatBaht(amount) {
  const value = Number(amount || 0);
  return `฿${value.toLocaleString("th-TH", {
    minimumFractionDigits: value % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PastPaperCatalogSection({
  competitionCatalog = [],
  pastPaperCatalog = [],
  catalogRevision = 1,
  backendEnabled = false,
  onCatalogSynced,
  notify,
}) {
  const confirmAction = useConfirm();
  const [adminPapers, setAdminPapers] = useState(() => pastPaperCatalog);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  // Filters & sorting
  const [search, setSearch] = useState("");
  const [compFilter, setCompFilter] = useState("all");
  const [roundFilter, setRoundFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [sortBy, setSortBy] = useState("year-desc");

  // Add/Edit Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingPaper, setEditingPaper] = useState(null);
  const [formState, setFormState] = useState({
    competitionId: "",
    paperRoundType: "HEAT",
    paperYear: String(new Date().getFullYear()),
    title: "",
    detail: "",
    price: "",
  });
  const [formErrors, setFormErrors] = useState({});
  const [submitError, setSubmitError] = useState("");
  const [busyId, setBusyId] = useState("");

  async function fetchAdminPapers() {
    if (!backendEnabled) {
      setAdminPapers(pastPaperCatalog);
      return;
    }
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch("/api/admin/past-papers", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "ไม่สามารถโหลดคลังข้อสอบเก่าได้");
      setAdminPapers(data.pastPapers || []);
    } catch (error) {
      setLoadError(error?.message || "ไม่สามารถโหลดคลังข้อสอบเก่าได้");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void fetchAdminPapers();
  }, [backendEnabled, catalogRevision]);

  useEffect(() => {
    if (!backendEnabled) setAdminPapers(pastPaperCatalog);
  }, [backendEnabled, pastPaperCatalog]);

  const yearOptions = useMemo(() => {
    return [...new Set(adminPapers.map((p) => (p.paperYear != null ? String(p.paperYear) : "")).filter(Boolean))]
      .sort((a, b) => Number(b) - Number(a));
  }, [adminPapers]);

  const filteredPapers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = adminPapers.filter((paper) => {
      if (statusFilter === "active" && paper.archived) return false;
      if (statusFilter === "archived" && !paper.archived) return false;
      if (compFilter !== "all" && (paper.competitionId || "") !== compFilter) return false;
      if (roundFilter !== "all" && (paper.paperRoundType || "") !== roundFilter) return false;
      if (yearFilter !== "all" && String(paper.paperYear ?? "") !== yearFilter) return false;
      if (q) {
        const compLabel = getCompetitionLabel(paper.competitionId, competitionCatalog).toLowerCase();
        const hay = `${paper.title || ""} ${paper.detail || ""} ${compLabel} ${paper.paperYear || ""} ${paper.paperRoundType || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (a.archived !== b.archived) return a.archived ? 1 : -1;
      if (sortBy === "year-desc") {
        return Number(b.paperYear || 0) - Number(a.paperYear || 0)
          || String(a.title || "").localeCompare(String(b.title || ""), "th");
      }
      if (sortBy === "year-asc") {
        return Number(a.paperYear || 0) - Number(b.paperYear || 0)
          || String(a.title || "").localeCompare(String(b.title || ""), "th");
      }
      if (sortBy === "title-asc") {
        return String(a.title || "").localeCompare(String(b.title || ""), "th");
      }
      if (sortBy === "price-asc") {
        return Number(a.price || 0) - Number(b.price || 0);
      }
      if (sortBy === "price-desc") {
        return Number(b.price || 0) - Number(a.price || 0);
      }
      return 0;
    });
  }, [adminPapers, statusFilter, compFilter, roundFilter, yearFilter, search, sortBy, competitionCatalog]);

  const needsReviewCount = useMemo(
    () => adminPapers.filter((paper) => !paper.archived && paper.needsReview).length,
    [adminPapers],
  );

  function openCreateModal() {
    setEditingPaper(null);
    setFormState({
      competitionId: competitionCatalog[0]?.id || "",
      paperRoundType: "HEAT",
      paperYear: String(new Date().getFullYear()),
      title: "",
      detail: "",
      price: "",
    });
    setFormErrors({});
    setSubmitError("");
    setModalOpen(true);
  }

  function openEditModal(paper) {
    setEditingPaper(paper);
    setFormState({
      competitionId: paper.competitionId || competitionCatalog[0]?.id || "",
      paperRoundType: paper.paperRoundType || "HEAT",
      paperYear: paper.paperYear != null ? String(paper.paperYear) : String(new Date().getFullYear()),
      title: paper.title || "",
      detail: paper.detail || "",
      price: paper.price != null ? String(paper.price) : "",
    });
    setFormErrors({});
    setSubmitError("");
    setModalOpen(true);
  }

  function closeModal() {
    if (busyId === "modal-save") return;
    setModalOpen(false);
    setEditingPaper(null);
    setFormErrors({});
    setSubmitError("");
  }

  async function submitModal(event) {
    event.preventDefault();
    if (busyId) return;
    const validation = validatePastPaperFormInput(formState, competitionCatalog);
    if (!validation.valid) {
      setFormErrors(validation.errors);
      setSubmitError(Object.values(validation.errors)[0] || "กรุณาตรวจสอบข้อมูลให้ครบถ้วน");
      return;
    }
    setFormErrors({});
    setSubmitError("");

    const payload = {
      competitionId: validation.normalized.competitionId,
      paperRoundType: validation.normalized.paperRoundType,
      paperYear: validation.normalized.paperYear,
      title: validation.normalized.title,
      detail: validation.normalized.detail,
      price: validation.normalized.price,
      expectedRevision: catalogRevision,
    };

    if (!backendEnabled) {
      if (editingPaper) {
        setAdminPapers((current) => current.map((p) => (p.id === editingPaper.id ? { ...p, ...payload, needsReview: false } : p)));
      } else {
        setAdminPapers((current) => [{ id: `pp-demo-${Date.now()}`, ...payload, active: true, archived: false, needsReview: false, activeSaleScopes: [] }, ...current]);
      }
      setModalOpen(false);
      notify?.(editingPaper ? "แก้ไขข้อสอบเก่าแล้ว" : "เพิ่มข้อสอบเก่าเข้าคลังแล้ว (ยังไม่เปิดขายอัตโนมัติ)");
      return;
    }

    setBusyId("modal-save");
    try {
      const url = editingPaper
        ? `/api/admin/past-papers/${encodeURIComponent(editingPaper.id)}`
        : "/api/admin/past-papers";
      const response = await fetch(url, {
        method: editingPaper ? "PATCH" : "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "If-Match": `"catalog-rev-${catalogRevision}"`,
        },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (result.fieldErrors) setFormErrors(result.fieldErrors);
        throw new Error(result.error || "บันทึกข้อสอบเก่าไม่สำเร็จ");
      }
      if (Array.isArray(result.pastPapers)) setAdminPapers(result.pastPapers);
      if (result.catalog) onCatalogSynced?.(result.catalog);
      setModalOpen(false);
      notify?.(
        editingPaper
          ? `บันทึกการแก้ไข "${payload.title}" แล้ว`
          : `เพิ่ม "${payload.title}" เข้าคลังแล้ว (ต้องไปเปิดขายที่หน้า "ตั้งค่าการขายข้อสอบเก่า")`,
      );
    } catch (error) {
      setSubmitError(error?.message || "บันทึกข้อสอบเก่าไม่สำเร็จ");
    } finally {
      setBusyId("");
    }
  }

  async function handleArchive(paper) {
    if (busyId) return;
    const scopes = paper.activeSaleScopes || [];
    const scopeSummary = scopes.length
      ? `ข้อสอบนี้กำลังเปิดขายอยู่ใน: ${scopes.map((s) => `${s.academicYear} ${s.registrationRoundType}`).join(", ")} · การเก็บเข้าคลังจะนำออกจากรายการเปิดขายของรอบเหล่านี้ แต่จะยังคงประวัติใบสมัครและยอดขายย้อนหลังทั้งหมด`
      : "ข้อสอบที่เก็บเข้าคลังจะไม่แสดงให้ผู้สมัครใหม่เลือกซื้อ แต่ประวัติใบสมัครและยอดขายย้อนหลังทั้งหมดจะยังคงอยู่";
    const confirmed = await confirmAction({
      title: `เก็บ "${paper.title}" เข้าคลังที่ยกเลิกใช้งาน (Archive)?`,
      message: scopeSummary,
      confirmLabel: "ยืนยันเก็บเข้าคลัง",
      tone: "danger",
    });
    if (!confirmed) return;

    if (!backendEnabled) {
      setAdminPapers((current) => current.map((p) => (p.id === paper.id ? { ...p, active: false, archived: true, activeSaleScopes: [] } : p)));
      notify?.(`เก็บ "${paper.title}" เข้าคลังแล้ว`);
      return;
    }

    setBusyId(paper.id);
    try {
      const response = await fetch(`/api/admin/past-papers/${encodeURIComponent(paper.id)}/archive`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "If-Match": `"catalog-rev-${catalogRevision}"`,
        },
        body: JSON.stringify({ expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "เก็บข้อสอบเก่าเข้าคลังไม่สำเร็จ");
      if (Array.isArray(result.pastPapers)) setAdminPapers(result.pastPapers);
      if (result.catalog) onCatalogSynced?.(result.catalog);
      notify?.(`เก็บ "${paper.title}" เข้าคลังแล้ว`);
    } catch (error) {
      notify?.(error?.message || "เก็บข้อสอบเก่าเข้าคลังไม่สำเร็จ");
    } finally {
      setBusyId("");
    }
  }

  async function handleRestore(paper) {
    if (busyId) return;
    const confirmed = await confirmAction({
      title: `นำ "${paper.title}" กลับมาใช้งานในคลัง?`,
      message: "ข้อสอบจะกลับมาอยู่ในคลังในสถานะพร้อมเลือกขาย แต่จะยังไม่เปิดขายอัตโนมัติในรอบใดจนกว่าแอดมินจะไปเปิดขายในหน้าตั้งค่าการขายข้อสอบเก่า",
      confirmLabel: "นำกลับมาใช้งาน",
    });
    if (!confirmed) return;

    if (!backendEnabled) {
      setAdminPapers((current) => current.map((p) => (p.id === paper.id ? { ...p, active: true, archived: false } : p)));
      notify?.(`นำ "${paper.title}" กลับมาใช้งานในคลังแล้ว`);
      return;
    }

    setBusyId(paper.id);
    try {
      const response = await fetch(`/api/admin/past-papers/${encodeURIComponent(paper.id)}/restore`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "content-type": "application/json",
          "If-Match": `"catalog-rev-${catalogRevision}"`,
        },
        body: JSON.stringify({ expectedRevision: catalogRevision }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "นำข้อสอบเก่ากลับมาใช้งานไม่สำเร็จ");
      if (Array.isArray(result.pastPapers)) setAdminPapers(result.pastPapers);
      if (result.catalog) onCatalogSynced?.(result.catalog);
      notify?.(`นำ "${paper.title}" กลับมาใช้งานในคลังแล้ว (ยังไม่เปิดขายอัตโนมัติ)`);
    } catch (error) {
      notify?.(error?.message || "นำข้อสอบเก่ากลับมาใช้งานไม่สำเร็จ");
    } finally {
      setBusyId("");
    }
  }

  return (
    <div className="grid min-w-0 gap-3.5" data-past-paper-catalog>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="m-0 text-xs leading-relaxed text-[#5a6782]">
          คลังข้อสอบเก่ากลางสำหรับทุกปีและทุกรอบ · ข้อสอบที่เพิ่มใหม่จะยังไม่เปิดขายอัตโนมัติ ต้องไปเปิดขายที่เมนู{" "}
          <strong className="text-[#1d39a8]">ตั้งค่าการขายข้อสอบเก่า</strong>
        </p>
        <Button type="button" className="min-h-10 shrink-0 sm:min-h-9 sm:text-xs" onClick={openCreateModal}>
          <Plus size={15} aria-hidden="true" />
          เพิ่มข้อสอบเก่า
        </Button>
      </div>

      {needsReviewCount > 0 ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900" role="status">
          พบข้อสอบเก่าจากข้อมูลเดิม <strong>{needsReviewCount} รายการ</strong> ที่ยังขาดข้อมูลรายการสอบ รอบสอบ หรือปีการศึกษา กรุณากด “แก้ไข” เพื่อระบุข้อมูลให้ครบถ้วน
        </div>
      ) : null}

      {loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800" role="alert">
          <span>{loadError}</span>
          <Button type="button" variant="outline" className="min-h-8 text-xs" onClick={fetchAdminPapers}>ลองอีกครั้ง</Button>
        </div>
      ) : null}

      {/* Search, filters & sort */}
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
        <label className="relative flex min-w-0 items-center lg:col-span-2">
          <Search size={14} className="pointer-events-none absolute left-2.5 text-[#7a879b]" aria-hidden="true" />
          <input
            className={`${CONTROL_CLASS} pl-8`}
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="ค้นหาชื่อข้อสอบ…"
            aria-label="ค้นหาชื่อข้อสอบเก่า"
          />
        </label>
        <select className={CONTROL_CLASS} aria-label="กรองตามรายการสอบ" value={compFilter} onChange={(e) => setCompFilter(e.target.value)}>
          <option value="all">ทุกรายการสอบ</option>
          {competitionCatalog.map((comp) => (
            <option key={comp.id} value={comp.id}>{comp.short || comp.name}</option>
          ))}
        </select>
        <select className={CONTROL_CLASS} aria-label="กรองตามรอบสอบ" value={roundFilter} onChange={(e) => setRoundFilter(e.target.value)}>
          <option value="all">ทุกรอบสอบ</option>
          {PAST_PAPER_ROUND_TYPES.map((rt) => (
            <option key={rt} value={rt}>{rt}</option>
          ))}
        </select>
        <select className={CONTROL_CLASS} aria-label="กรองตามปีข้อสอบ" value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}>
          <option value="all">ทุกปีการศึกษา</option>
          {yearOptions.map((yr) => (
            <option key={yr} value={yr}>{yr}</option>
          ))}
        </select>
        <select className={CONTROL_CLASS} aria-label="กรองสถานะคลัง" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="active">ใช้งานอยู่</option>
          <option value="archived">เก็บเข้าคลังแล้ว (Archive)</option>
          <option value="all">ทั้งหมด</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5a6782]">
        <span>แสดง {filteredPapers.length} จาก {adminPapers.length} รายการ</span>
        <label className="inline-flex items-center gap-1.5">
          <span>เรียงลำดับ</span>
          <select className="h-8 rounded-lg border border-[#d7e0ee] bg-white px-2 text-xs text-[#0f1b44]" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="เรียงลำดับข้อสอบเก่า">
            <option value="year-desc">ปีล่าสุดก่อน</option>
            <option value="year-asc">ปีเก่าสุดก่อน</option>
            <option value="title-asc">ชื่อข้อสอบ A–Z</option>
            <option value="price-asc">ราคาต่ำไปสูง</option>
            <option value="price-desc">ราคาสูงไปต่ำ</option>
          </select>
        </label>
      </div>

      {/* Table */}
      <div className="admin-paper-table-wrap overflow-visible rounded-xl border border-[#e7ebf4] bg-white sm:overflow-x-auto">
        <table className="admin-paper-table block w-full min-w-0 border-collapse text-left sm:table sm:min-w-[680px]">
          <thead className="hidden sm:table-header-group">
            <tr className="bg-[#f8f9fd] text-[11px] font-semibold text-[#5a6782]">
              <th className="px-3 py-2.5">ชื่อข้อสอบ</th>
              <th className="px-3 py-2.5">รายการสอบ</th>
              <th className="px-3 py-2.5">รอบสอบ</th>
              <th className="px-3 py-2.5">ปีการศึกษา</th>
              <th className="px-3 py-2.5 text-right">ราคา</th>
              <th className="px-3 py-2.5">สถานะ</th>
              <th className="px-3 py-2.5 text-right">จัดการ</th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-[#eef1f7] sm:table-row-group">
            {loading ? (
              <tr className="block sm:table-row">
                <td colSpan="7" className="block px-4 py-6 text-center text-xs text-[#64748b] sm:table-cell">กำลังโหลดคลังข้อสอบเก่า…</td>
              </tr>
            ) : filteredPapers.length ? filteredPapers.map((paper) => {
              const compLabel = getCompetitionLabel(paper.competitionId, competitionCatalog);
              const scopes = paper.activeSaleScopes || [];
              const isBusy = busyId === paper.id;
              return (
                <tr
                  key={paper.id}
                  data-paper-row={paper.id}
                  className={`grid grid-cols-2 gap-x-3 gap-y-2 p-3 text-xs text-[#334155] sm:table-row sm:p-0${paper.archived ? " bg-[#fafbfe] opacity-75" : ""}`}
                >
                  <td className="col-span-full min-w-0 sm:px-3 sm:py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <strong className="break-words text-xs font-semibold text-[#0f1b44]">{paper.title}</strong>
                      {paper.needsReview && !paper.archived ? (
                        <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          ต้องตรวจสอบข้อมูล
                        </span>
                      ) : null}
                    </div>
                    {paper.detail && <small className="mt-1 block text-xs text-slate-500 [overflow-wrap:anywhere]">{paper.detail}</small>}
                    {scopes.length > 0 ? (
                      <small className="mt-0.5 block text-[10px] text-[#1d39a8]">
                        เปิดขายอยู่: {scopes.map((s) => `${s.academicYear} ${s.registrationRoundType}`).join(" · ")}
                      </small>
                    ) : null}
                  </td>
                  <td className="sm:px-3 sm:py-2.5">
                    <span className="block text-[10px] text-[#7a879b] sm:hidden">รายการสอบ</span>
                    <span className="font-medium text-[#0f1b44]">{compLabel}</span>
                  </td>
                  <td className="sm:px-3 sm:py-2.5">
                    <span className="block text-[10px] text-[#7a879b] sm:hidden">รอบสอบ</span>
                    <span className="inline-flex rounded-full bg-[#eef3fc] px-2 py-0.5 text-[10px] font-semibold text-[#1d39a8]">
                      {paper.paperRoundType || "—"}
                    </span>
                  </td>
                  <td className="sm:px-3 sm:py-2.5">
                    <span className="block text-[10px] text-[#7a879b] sm:hidden">ปีการศึกษา</span>
                    <span className="tabular-nums">{paper.paperYear || "—"}</span>
                  </td>
                  <td className="sm:px-3 sm:py-2.5 sm:text-right">
                    <span className="block text-[10px] text-[#7a879b] sm:hidden">ราคา</span>
                    <strong className="tabular-nums text-[#0f1b44]">{formatBaht(paper.price)}</strong>
                  </td>
                  <td className="sm:px-3 sm:py-2.5">
                    <span className="block text-[10px] text-[#7a879b] sm:hidden">สถานะ</span>
                    <span className={paper.archived ? "closed-badge" : "schedule-open"}>
                      {paper.archived ? "เก็บเข้าคลังแล้ว" : "พร้อมใช้งาน"}
                    </span>
                  </td>
                  <td className="col-span-full sm:px-3 sm:py-2.5 sm:text-right">
                    <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        className="min-h-9 px-2.5 text-[11px]"
                        disabled={Boolean(busyId)}
                        onClick={() => openEditModal(paper)}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        แก้ไข
                      </Button>
                      {paper.archived ? (
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-9 border-[#a2d5b8] bg-[#eaf8ef] px-2.5 text-[11px] text-[#116545]"
                          disabled={Boolean(busyId)}
                          onClick={() => handleRestore(paper)}
                        >
                          <ArchiveRestore size={13} aria-hidden="true" />
                          {isBusy ? "กำลังนำกลับ…" : "นำกลับมาใช้งาน"}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-9 border-[#f0dce2] bg-[#fff8f9] px-2.5 text-[11px] text-[#a34055]"
                          disabled={Boolean(busyId)}
                          onClick={() => handleArchive(paper)}
                        >
                          <Archive size={13} aria-hidden="true" />
                          {isBusy ? "กำลังเก็บ…" : "เก็บเข้าคลัง"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            }) : (
              <tr className="block sm:table-row">
                <td colSpan="7" className="block px-4 py-8 text-center text-xs text-[#64748b] sm:table-cell">
                  ไม่พบข้อสอบเก่าที่ตรงกับเงื่อนไข
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Modal */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editingPaper ? "แก้ไขข้อสอบเก่า" : "เพิ่มข้อสอบเก่า"}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
        >
          <form
            className="grid max-h-[calc(100dvh-2rem)] w-full max-w-md gap-4 overflow-y-auto rounded-2xl border border-[#e2e8f4] bg-white p-5 shadow-2xl"
            onSubmit={submitModal}
            noValidate
          >
            <div className="flex items-start justify-between gap-3 border-b border-[#eef1f7] pb-3">
              <h3 className="m-0 text-base font-bold text-[#0f1b44]">
                {editingPaper ? "แก้ไขข้อสอบเก่า" : "เพิ่มข้อสอบเก่า"}
              </h3>
              <button
                type="button"
                className="grid size-8 place-items-center rounded-lg text-[#5a6782] hover:bg-[#f1f5f9]"
                aria-label="ปิดหน้าต่าง"
                disabled={busyId === "modal-save"}
                onClick={closeModal}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            <div className="grid gap-3">
              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>รายการสอบ <b className="text-red-600">*</b></span>
                <select
                  className={CONTROL_CLASS}
                  value={formState.competitionId}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, competitionId: e.target.value }));
                    setFormErrors((err) => ({ ...err, competitionId: "" }));
                  }}
                  required
                >
                  <option value="">เลือกรายการสอบ</option>
                  {competitionCatalog.map((comp) => (
                    <option key={comp.id} value={comp.id}>
                      {comp.short}{comp.name && comp.name !== comp.short ? ` — ${comp.name}` : ""}
                    </option>
                  ))}
                </select>
                {formErrors.competitionId ? <small className="text-[11px] font-medium text-red-600">{formErrors.competitionId}</small> : null}
              </label>

              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>รอบสอบ <b className="text-red-600">*</b></span>
                <select
                  className={CONTROL_CLASS}
                  value={formState.paperRoundType}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, paperRoundType: e.target.value }));
                    setFormErrors((err) => ({ ...err, paperRoundType: "" }));
                  }}
                  required
                >
                  <option value="HEAT">HEAT</option>
                  <option value="FINAL">FINAL</option>
                </select>
                {formErrors.paperRoundType ? <small className="text-[11px] font-medium text-red-600">{formErrors.paperRoundType}</small> : null}
              </label>

              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>ปีการศึกษา <b className="text-red-600">*</b></span>
                <input
                  className={CONTROL_CLASS}
                  type="text"
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="เช่น 2025, 2026"
                  value={formState.paperYear}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, paperYear: e.target.value.replace(/[^\d]/g, "").slice(0, 4) }));
                    setFormErrors((err) => ({ ...err, paperYear: "" }));
                  }}
                  required
                />
                {formErrors.paperYear ? <small className="text-[11px] font-medium text-red-600">{formErrors.paperYear}</small> : null}
              </label>

              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>Title / ชื่อข้อสอบ <b className="text-red-600">*</b></span>
                <input
                  className={CONTROL_CLASS}
                  type="text"
                  maxLength={255}
                  placeholder="เช่น HKISO Heat Round 2024–2025"
                  value={formState.title}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, title: e.target.value }));
                    setFormErrors((err) => ({ ...err, title: "" }));
                  }}
                  required
                />
                {formErrors.title ? <small className="text-[11px] font-medium text-red-600">{formErrors.title}</small> : null}
              </label>

              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>Subtitle / คำอธิบายใต้ชื่อ (ไม่บังคับ)</span>
                <input
                  className={CONTROL_CLASS}
                  type="text"
                  maxLength={255}
                  placeholder="เช่น English Version"
                  value={formState.detail}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, detail: e.target.value }));
                    setFormErrors((err) => ({ ...err, detail: "" }));
                  }}
                />
                {formErrors.detail && <small className="text-[11px] font-medium text-red-600">{formErrors.detail}</small>}
              </label>

              <label className="grid gap-1 text-xs font-semibold text-[#334155]">
                <span>ราคา (บาท) <b className="text-red-600">*</b></span>
                <input
                  className={CONTROL_CLASS}
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="เช่น 250"
                  value={formState.price}
                  onChange={(e) => {
                    setFormState((c) => ({ ...c, price: e.target.value }));
                    setFormErrors((err) => ({ ...err, price: "" }));
                  }}
                  required
                />
                {formErrors.price ? <small className="text-[11px] font-medium text-red-600">{formErrors.price}</small> : null}
              </label>
            </div>

            {submitError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700" role="alert">
                {submitError}
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-[#eef1f7] pt-3">
              <Button type="button" variant="outline" disabled={busyId === "modal-save"} onClick={closeModal}>
                ยกเลิก
              </Button>
              <Button type="submit" disabled={busyId === "modal-save"}>
                {busyId === "modal-save" ? "กำลังบันทึก…" : "บันทึก"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
