import { formatGregorianCompetitionYear } from "../../competitionDisplay.js";
import { useEffect, useRef, useState } from "react";
import { BrandMark, Button, GoogleMark, Icon, PageHeading, ProfileAvatar } from "../../components/ui/index.jsx";

export function Sidebar({ page, persona, applications = [], competitionCatalog = [], selectedAdminCompetitionId = "", adminReviewSourceFilter = "all", adminReviewStatusFilter = "pending", navigate, open, onClose, notify, activeYear }) {
  const [examMenuOpen, setExamMenuOpen] = useState(true);
  const [reviewMenuOpen, setReviewMenuOpen] = useState(false);
  const [selfReviewMenuOpen, setSelfReviewMenuOpen] = useState(false);
  const [schoolReviewMenuOpen, setSchoolReviewMenuOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 1200px)").matches);
  const [adminTooltip, setAdminTooltip] = useState(null);
  const sidebarRef = useRef(null);
  const isAdmin = persona === "admin";
  const hasUnreviewedPayment = (item) => (item.paymentRecords || []).some((payment) => payment.status === "pending");
  const pendingReviewCount = applications.filter((item) => item.status === "pending" || hasUnreviewedPayment(item)).length;
  const collapseReviewMenus = () => {
    setReviewMenuOpen(false);
    setSelfReviewMenuOpen(false);
    setSchoolReviewMenuOpen(false);
  };
  const adminNavWidthClass = sidebarExpanded
    ? "min-[801px]:w-[234px] min-[801px]:min-w-[234px] min-[801px]:justify-start min-[801px]:px-[14px]"
    : "min-[801px]:w-[54px] min-[801px]:min-w-[54px] min-[801px]:justify-center min-[801px]:px-0";
  const sidebarClass = isAdmin
    ? `z-30 overflow-hidden border-r border-[#e2e8f4] bg-white transition-[width,box-shadow,transform] duration-[220ms] motion-reduce:transition-none min-[801px]:px-[13px] min-[801px]:py-[20px] ${sidebarExpanded ? "min-[801px]:w-[264px] min-[801px]:shadow-[14px_0_34px_rgba(15,27,68,.09)]" : "min-[801px]:w-[82px]"} max-[800px]:z-[60] max-[800px]:w-[284px] max-[800px]:max-w-[calc(100vw-48px)] max-[800px]:-translate-x-[105%] max-[800px]:transition-transform max-[800px]:shadow-[12px_0_35px_rgba(15,27,68,.14)]`
    : "";
  const competitionMenuClass = examMenuOpen
    ? `mt-1 grid gap-1 pl-1 ${sidebarExpanded ? "min-[801px]:grid" : "min-[801px]:hidden"} max-[800px]:grid`
    : "hidden";
  const reviewMenuClass = reviewMenuOpen
    ? `mt-1 grid gap-1 border-l border-[#e2e8f4] ml-[18px] pl-2 ${sidebarExpanded ? "min-[801px]:grid" : "min-[801px]:hidden"} max-[800px]:grid`
    : "hidden";
  const reviewTreeGroups = [
    {
      source: "self",
      label: "สมัครแบบบุคคล",
      controlsId: "admin-review-self-items",
      isOpen: selfReviewMenuOpen,
      toggle: () => setSelfReviewMenuOpen((current) => !current),
    },
    {
      source: "school",
      label: "สมัครแบบโรงเรียน",
      controlsId: "admin-review-school-items",
      isOpen: schoolReviewMenuOpen,
      toggle: () => setSchoolReviewMenuOpen((current) => !current),
    },
  ];
  const reviewStatusLeaves = [
    { status: "all", label: "ทั้งหมด" },
    { status: "pending", label: "รอตรวจสอบ" },
    { status: "confirmed", label: "ยืนยันแล้ว" },
  ];
  const showAdminTooltip = (event, label) => {
    if (!isAdmin || sidebarExpanded || window.innerWidth < 801) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    setAdminTooltip({ label, top: bounds.top + bounds.height / 2, left: bounds.right + 9 });
  };
  const hideAdminTooltip = () => setAdminTooltip(null);
  useEffect(() => {
    if (!isAdmin) return;
    if (!open) collapseReviewMenus();
  }, [isAdmin, open]);
  useEffect(() => {
    if (!isAdmin || !sidebarExpanded) return undefined;
    const collapseOnOutsideClick = (event) => {
      if (!window.matchMedia("(min-width: 1200px)").matches && !sidebarRef.current?.contains(event.target)) {
        setSidebarExpanded(false);
        collapseReviewMenus();
        setAdminTooltip(null);
      }
    };
    document.addEventListener("click", collapseOnOutsideClick);
    return () => document.removeEventListener("click", collapseOnOutsideClick);
  }, [isAdmin, sidebarExpanded]);
  const mainItems = [
    { id: "home", label: "ภาพรวม", icon: "home" },
    { id: "apply-heat", label: "สมัครสอบ", icon: "plus" },
    { id: "applications", label: "ใบสมัครของฉัน", icon: "file", count: String(applications.filter((item) => persona === "coordinator" || item.owner === "candidate").length) },
    { id: "check-status", label: "ตรวจสอบสถานะ", icon: "search" },
    { id: "edit-method", label: "แก้ไขใบสมัคร", icon: "edit" },
    { id: "results", label: "ผลสอบ / ยืนยันสิทธิ์", icon: "award" },
  ];
  const adminItems = [
    { id: "admin-home", label: "ภาพรวมผู้ดูแลระบบ", icon: "grid" },
    { id: "admin-form-options", label: "ข้อมูลตัวเลือกในแบบฟอร์ม", icon: "settings" },
    { id: "admin-results", label: "นำเข้าข้อมูลสอบ", icon: "award", active: ["admin-results", "admin-final-ids"].includes(page) },
    { id: "admin-mock-papers", label: "รายชื่อ Mock และข้อสอบเก่า", icon: "book" },
    { id: "admin-sheets", label: "Google Sheets", icon: "sync" },
  ];
  const renderItems = (items) => items.map((item) => (
    <a
      href={"#" + item.id}
      className={`nav-link relative flex min-h-12 w-full items-center justify-start gap-3 overflow-hidden rounded-[14px] px-[13px] text-[13px] font-medium text-[#4a5975] transition-[width,background-color,color,transform] duration-200 hover:bg-[#f2f6fd] hover:text-[#0f1b44] ${isAdmin ? adminNavWidthClass : "min-[801px]:w-[54px] min-[801px]:min-w-[54px] min-[801px]:justify-center min-[801px]:gap-3 min-[801px]:px-0 min-[801px]:group-hover:w-[230px] min-[801px]:group-focus-within:w-[230px] min-[801px]:group-hover:justify-start min-[801px]:group-focus-within:justify-start min-[801px]:group-hover:px-[14px] min-[801px]:group-focus-within:px-[14px]"} motion-reduce:transition-none ${(item.active || page === item.id) ? "nav-link-active bg-[#eef3fc] text-[#1d39a8] font-semibold shadow-none hover:bg-[#eef3fc] hover:text-[#1d39a8]" : ""}`}
      key={item.id}
      aria-label={isAdmin ? item.label : undefined}
      aria-describedby={adminTooltip?.label === item.label ? "admin-sidebar-tooltip" : undefined}
      aria-current={(item.active || page === item.id) ? "page" : undefined}
      onMouseEnter={(event) => showAdminTooltip(event, item.label)}
      onMouseLeave={hideAdminTooltip}
      onFocus={(event) => showAdminTooltip(event, item.label)}
      onBlur={hideAdminTooltip}
      onClick={(event) => { hideAdminTooltip(); event.preventDefault(); navigate(item.id); }}
    >
      <Icon name={item.icon} size={18} className={page === item.id && isAdmin ? "text-[#1d39a8]" : ""} />
      <span className={`min-w-0 whitespace-nowrap ${isAdmin ? sidebarExpanded ? "min-[801px]:inline max-[800px]:inline" : "min-[801px]:hidden max-[800px]:inline" : "min-[801px]:hidden min-[801px]:group-hover:inline min-[801px]:group-focus-within:inline"}`}>{item.label}</span>
      {item.count ? <span className={`nav-count absolute right-0 top-0 grid min-w-[17px] h-[17px] place-items-center rounded-[7px] bg-[#fff4d9] px-[3px] text-[10px] font-bold text-[#8a5610] ${isAdmin ? sidebarExpanded ? "min-[801px]:static min-[801px]:ml-auto min-[801px]:h-[21px] min-[801px]:min-w-[22px] min-[801px]:text-xs" : "" : "min-[801px]:group-hover:static min-[801px]:group-focus-within:static min-[801px]:group-hover:ml-auto min-[801px]:group-focus-within:ml-auto min-[801px]:group-hover:h-[21px] min-[801px]:group-focus-within:h-[21px] min-[801px]:group-hover:min-w-[22px] min-[801px]:group-focus-within:min-w-[22px] min-[801px]:group-hover:text-xs min-[801px]:group-focus-within:text-xs"}`}>{item.count}</span> : null}
    </a>
  ));

  return (
    <>
      <button className={`sidebar-scrim fixed inset-0 z-[55] border-0 bg-[rgba(15,27,68,.38)] ${open ? "block" : "hidden"}`} aria-label="ปิดเมนู" onClick={onClose} />
      <aside ref={sidebarRef} data-admin-expanded={isAdmin && sidebarExpanded ? "true" : undefined} className={`sidebar ${sidebarClass} ${open ? "sidebar-open max-[800px]:translate-x-0" : ""}`}>
        <div className={`brand-lockup ${isAdmin ? sidebarExpanded ? "min-w-[238px] w-full flex-row items-center gap-2.5 px-[4px] pb-6 max-[800px]:min-w-0" : "min-w-0 w-full flex-col items-center gap-3 px-0 pb-6 max-[800px]:flex-row max-[800px]:justify-start max-[800px]:gap-2.5 max-[800px]:px-[4px]" : ""}`}>
          {isAdmin ? (
            <a
              href="#admin-home"
              className={`admin-sidebar-brand-link flex min-w-0 items-center gap-2.5 no-underline ${sidebarExpanded ? "min-[801px]:flex-1" : "min-[801px]:justify-center"} max-[800px]:flex-1`}
              aria-label="OCEC Portal ผู้ดูแลระบบ"
              onClick={(event) => {
                hideAdminTooltip();
                event.preventDefault();
                navigate("admin-home");
              }}
            >
              <span className={`admin-brand-logo-wrap ${sidebarExpanded ? "is-expanded" : "is-collapsed"}`}>
                <img src="/ocec-logo.png" alt="OCEC" className="admin-brand-logo-img" />
              </span>
              <span className={`min-w-0 flex-1 flex-col leading-[1.2] ${sidebarExpanded ? "flex" : "hidden max-[800px]:flex"}`}>
                <strong className="truncate text-[13px] font-bold text-[#0f1b44]">Portal</strong>
                <span className="truncate text-[11px] font-medium text-[#5a6782]">ผู้ดูแลระบบ</span>
              </span>
            </a>
          ) : (
            <>
              <BrandMark />
              <div>
                <strong>OCEC Portal</strong>
                <span>ระบบสมัครสอบ</span>
              </div>
            </>
          )}
          {isAdmin ? <button
            type="button"
            className={`grid size-9 shrink-0 place-items-center rounded-xl border border-[#d7e2f6] bg-[#f4f7fd] text-[#1d39a8] transition-colors hover:border-[#1d39a8] hover:bg-[#e9effc] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1d39a8] max-[800px]:hidden ${sidebarExpanded ? "ml-auto" : ""}`}
            aria-label={sidebarExpanded ? "ย่อแถบเมนู" : "ขยายแถบเมนู"}
            aria-expanded={sidebarExpanded}
            aria-controls="admin-sidebar-nav"
            title={sidebarExpanded ? "ย่อแถบเมนู" : "ขยายแถบเมนู"}
            onClick={() => {
              hideAdminTooltip();
              setSidebarExpanded((isExpanded) => {
                collapseReviewMenus();
                return !isExpanded;
              });
            }}
          ><Icon name="chevron" size={16} className={`transition-transform duration-200 motion-reduce:transition-none ${sidebarExpanded ? "rotate-180" : ""}`} /></button> : null}
          <button className={`icon-button sidebar-close max-[800px]:!inline-grid ${isAdmin ? "border-[#d7dfef] bg-[#f6f8fc] text-[#0f1b44] hover:border-[#1d39a8] hover:bg-[#eef3fc] hover:text-[#1d39a8]" : ""}`} aria-label="ปิดเมนู" onClick={onClose}><Icon name="close" /></button>
        </div>
        {!isAdmin ? <div className="round-switch">
          <span className="round-icon"><Icon name="calendar" size={17} /></span>
          <div><span>รอบการสอบ</span><strong>{activeYear ? `ประจำปี ${formatGregorianCompetitionYear(activeYear)}` : "ยังไม่กำหนดปี"}</strong></div>
          <span className="round-caret">⌄</span>
        </div> : null}
        <nav id={isAdmin ? "admin-sidebar-nav" : undefined} className={isAdmin ? "min-h-0 flex-1 overflow-y-auto" : ""} aria-label={persona === "admin" ? "จัดการระบบ" : "เมนูหลัก"}>
          {persona !== "admin" ? <>
            <p className="nav-section-title">เมนูหลัก</p>
            <div className="nav-list">{renderItems(mainItems)}</div>
          </> : null}
          {persona === "admin" ? (
            <div className="grid gap-[7px]">
              <section className="min-w-0" aria-label="ภาพรวม">
                <p className={`m-0 mb-1 px-[14px] pt-1 text-[10px] font-semibold tracking-[.08em] text-[#7a89a6] ${sidebarExpanded ? "min-[801px]:block" : "min-[801px]:hidden"} max-[800px]:block`}>ภาพรวม</p>
                <div className="nav-list grid gap-[5px]">{renderItems(adminItems.slice(0, 1))}</div>
              </section>
              <section className={`min-w-0 ${sidebarExpanded ? "" : "min-[801px]:border-t min-[801px]:border-[#e2e8f4] min-[801px]:pt-2"}`} aria-label="งานสอบ">
                <p className={`m-0 mb-1 px-[14px] pt-1 text-[10px] font-semibold tracking-[.08em] text-[#7a89a6] ${sidebarExpanded ? "min-[801px]:block" : "min-[801px]:hidden"} max-[800px]:block`}>งานสอบ</p>
                <div className="nav-list grid gap-[5px]">
                  <section className="grid min-w-0" aria-label="รายการสอบ">
                    <div className="flex min-h-12 min-w-0 items-center gap-0">
                      <a
                        href="#admin-round"
                        className={`nav-link relative flex min-h-12 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-[14px] text-[13px] font-medium text-[#4a5975] transition-colors hover:bg-[#f2f6fd] hover:text-[#0f1b44] ${sidebarExpanded ? "min-[801px]:justify-start min-[801px]:gap-3 min-[801px]:px-[14px]" : "min-[801px]:justify-center min-[801px]:px-0"} ${page === "admin-round" ? "nav-link-active bg-[#eef3fc] text-[#1d39a8] font-semibold hover:bg-[#eef3fc] hover:text-[#1d39a8]" : ""}`}
                        aria-label="รายการสอบ"
                        aria-describedby={adminTooltip?.label === "รายการสอบ" ? "admin-sidebar-tooltip" : undefined}
                        aria-current={page === "admin-round" ? "page" : undefined}
                        onMouseEnter={(event) => showAdminTooltip(event, "รายการสอบ")}
                        onMouseLeave={hideAdminTooltip}
                        onFocus={(event) => showAdminTooltip(event, "รายการสอบ")}
                        onBlur={hideAdminTooltip}
                        onClick={(event) => { hideAdminTooltip(); event.preventDefault(); navigate("admin-round"); }}
                      >
                        <Icon name="calendar" size={18} className="shrink-0" />
                        <span className={`min-w-0 whitespace-nowrap ${sidebarExpanded ? "min-[801px]:inline max-[800px]:inline" : "min-[801px]:hidden max-[800px]:inline"}`}>รายการสอบ</span>
                      </a>
                      <button
                        type="button"
                        className={`grid size-8 max-[800px]:size-10 shrink-0 place-items-center rounded-lg text-[#6a7a99] transition-colors hover:bg-[#eef3fc] hover:text-[#1d39a8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d39a8] ${sidebarExpanded ? "min-[801px]:grid" : "min-[801px]:hidden"} ${page === "admin-round" ? "text-[#1d39a8]" : ""}`}
                        aria-expanded={examMenuOpen && (sidebarExpanded || open)}
                        aria-controls="admin-exam-nav-items"
                        aria-label={`${examMenuOpen ? "ยุบ" : "ขยาย"}เมนูรายการสอบ`}
                        title={`${examMenuOpen ? "ยุบ" : "ขยาย"}รายการสอบ`}
                        onClick={() => setExamMenuOpen((isOpen) => !isOpen)}
                      >
                        <Icon name="chevron" size={14} className={`transition-transform duration-200 motion-reduce:transition-none ${examMenuOpen ? "rotate-90" : ""}`} />
                      </button>
                    </div>
                    <div id="admin-exam-nav-items" className={competitionMenuClass}>
                      {competitionCatalog.length ? competitionCatalog.map((competition) => {
                        const label = competition.short || competition.name;
                        const selected = page === "admin-round" && competition.id === selectedAdminCompetitionId;
                        return <button
                          type="button"
                          key={competition.id}
                          title={label}
                          aria-current={selected ? "page" : undefined}
                          className={`admin-exam-nav-link appearance-none flex min-h-10 w-full min-w-0 items-center rounded-xl border-0 px-3 text-left text-xs font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d39a8] ${sidebarExpanded ? "min-[801px]:flex" : "min-[801px]:hidden"} max-[800px]:flex ${selected ? "bg-[#eef3fc] text-[#1d39a8] hover:bg-[#eef3fc] hover:text-[#1d39a8]" : "bg-transparent text-[#4f5e7b] hover:bg-[#f2f6fd] hover:text-[#1d39a8]"}`}
                          onClick={() => navigate("admin-round", "", competition.id)}
                        >{label}</button>;
                      }) : <p className={`px-3 py-2 text-[11px] leading-5 text-[#7a89a6] ${sidebarExpanded ? "min-[801px]:block" : "min-[801px]:hidden"} max-[800px]:block`}>ไม่พบรายการสอบ</p>}
                    </div>
                  </section>
                  <button
                    type="button"
                    aria-label="รายการใบสมัคร"
                    aria-current={page === "admin-review" && adminReviewStatusFilter === "all" && adminReviewSourceFilter === "all" ? "page" : undefined}
                    className={`nav-link flex min-h-12 w-full items-center gap-3 rounded-[14px] px-[13px] text-[#4a5975] hover:bg-[#f2f6fd] ${adminNavWidthClass}`}
                    onClick={() => navigate("admin-review", "", "", "all", { reviewStatus: "all" })}
                  >
                    <Icon name="users" size={18} />
                    <span className={sidebarExpanded ? "" : "min-[801px]:sr-only"}>รายการใบสมัคร</span>
                  </button>
                  <section className="grid min-w-0" aria-label="ตรวจใบสมัคร">
                    <div className="flex min-h-12 min-w-0 items-center gap-0">
                      <a
                        href="#admin-review"
                        className={`nav-link relative flex min-h-12 min-w-0 flex-1 items-center justify-center overflow-hidden rounded-[14px] text-[13px] font-medium text-[#4a5975] transition-colors hover:bg-[#f2f6fd] hover:text-[#0f1b44] ${sidebarExpanded ? "min-[801px]:justify-start min-[801px]:gap-3 min-[801px]:px-[14px]" : "min-[801px]:justify-center min-[801px]:px-0"} ${page === "admin-review" ? "nav-link-active bg-[#eef3fc] text-[#1d39a8] font-semibold hover:bg-[#eef3fc] hover:text-[#1d39a8]" : ""}`}
                        aria-label="ตรวจใบสมัคร"
                        aria-describedby={adminTooltip?.label === "ตรวจใบสมัคร" ? "admin-sidebar-tooltip" : undefined}
                        aria-current={page === "admin-review" && adminReviewSourceFilter === "all" && adminReviewStatusFilter === "pending" ? "page" : undefined}
                        onMouseEnter={(event) => showAdminTooltip(event, "ตรวจใบสมัคร")}
                        onMouseLeave={hideAdminTooltip}
                        onFocus={(event) => showAdminTooltip(event, "ตรวจใบสมัคร")}
                        onBlur={hideAdminTooltip}
                        onClick={(event) => {
                          hideAdminTooltip();
                          event.preventDefault();
                          if (page === "admin-review" && adminReviewStatusFilter === "pending" && adminReviewSourceFilter === "all" && (sidebarExpanded || open)) {
                            setReviewMenuOpen((isOpen) => !isOpen);
                          } else {
                            navigate("admin-review", "", "", "all", { reviewStatus: "pending" });
                          }
                        }}
                      >
                        <Icon name="file" size={18} className="shrink-0" />
                        <span className={`min-w-0 whitespace-nowrap ${sidebarExpanded ? "min-[801px]:inline max-[800px]:inline" : "min-[801px]:hidden max-[800px]:inline"}`}>ตรวจใบสมัคร</span>
                        <span className={`nav-count absolute right-0 top-0 grid min-w-[17px] h-[17px] place-items-center rounded-[7px] bg-[#fff4d9] px-[4px] text-[10px] font-bold text-[#8a5610] ${sidebarExpanded ? "min-[801px]:static min-[801px]:ml-auto min-[801px]:h-[21px] min-[801px]:min-w-[22px] min-[801px]:text-xs" : ""}`}>{pendingReviewCount}</span>
                      </a>
                      <button
                        type="button"
                        className={`admin-review-root-toggle grid size-8 max-[800px]:size-10 shrink-0 place-items-center rounded-lg text-[#6a7a99] transition-colors hover:bg-[#eef3fc] hover:text-[#1d39a8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d39a8] ${sidebarExpanded ? "min-[801px]:grid" : "min-[801px]:hidden"} ${page === "admin-review" ? "text-[#1d39a8]" : ""}`}
                        aria-expanded={reviewMenuOpen && (sidebarExpanded || open)}
                        aria-controls="admin-review-nav-items"
                        aria-label={`${reviewMenuOpen ? "ยุบ" : "ขยาย"}เมนูตรวจใบสมัคร`}
                        title={`${reviewMenuOpen ? "ยุบ" : "ขยาย"}ตรวจใบสมัคร`}
                        onClick={() => setReviewMenuOpen((isOpen) => !isOpen)}
                      >
                        <Icon name="chevron" size={14} className={`transition-transform duration-200 motion-reduce:transition-none ${reviewMenuOpen ? "rotate-90" : ""}`} />
                      </button>
                    </div>
                    <div id="admin-review-nav-items" className={reviewMenuClass}>
                      {reviewTreeGroups.map((group) => {
                        const groupActive = page === "admin-review" && adminReviewSourceFilter === group.source;
                        const groupLeavesClass = group.isOpen
                          ? `mt-0.5 grid gap-0.5 border-l border-[#dbe4f5] ml-3 pl-2 ${sidebarExpanded ? "min-[801px]:grid" : "min-[801px]:hidden"} max-[800px]:grid`
                          : "hidden";
                        return (
                          <div className="grid min-w-0" key={group.source}>
                            <button
                              type="button"
                              aria-expanded={group.isOpen && reviewMenuOpen && (sidebarExpanded || open)}
                              aria-controls={group.controlsId}
                              className={`admin-review-group-toggle appearance-none flex min-h-10 w-full min-w-0 items-center justify-between gap-2 rounded-xl border-0 px-2.5 text-left text-xs font-semibold shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d39a8] ${sidebarExpanded ? "min-[801px]:flex" : "min-[801px]:hidden"} max-[800px]:flex ${groupActive ? "bg-[#f2f6fe] text-[#1d39a8]" : "bg-transparent text-[#3d4c69] hover:bg-[#f2f6fd] hover:text-[#1d39a8]"}`}
                              onClick={group.toggle}
                            >
                              <span className="truncate">{group.label}</span>
                              <Icon name="chevron" size={13} className={`shrink-0 text-[#6a7a99] transition-transform duration-200 motion-reduce:transition-none ${group.isOpen ? "rotate-90 text-[#1d39a8]" : ""}`} />
                            </button>
                            <div id={group.controlsId} className={groupLeavesClass}>
                              {reviewStatusLeaves.map((leaf) => {
                                const selected = page === "admin-review"
                                  && adminReviewSourceFilter === group.source
                                  && adminReviewStatusFilter === leaf.status;
                                return (
                                  <button
                                    type="button"
                                    key={`${group.source}-${leaf.status}`}
                                    data-review-source={group.source}
                                    data-review-status={leaf.status}
                                    aria-current={selected ? "page" : undefined}
                                    className={`admin-review-nav-link appearance-none flex min-h-9 w-full min-w-0 items-center gap-2 rounded-lg border-0 px-2.5 text-left text-xs shadow-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1d39a8] ${selected ? "bg-[#e9effc] font-semibold text-[#1d39a8] hover:bg-[#e9effc] hover:text-[#1d39a8]" : "bg-transparent font-medium text-[#556582] hover:bg-[#f4f7fd] hover:text-[#1d39a8]"}`}
                                    onClick={() => navigate("admin-review", "", "", group.source, { reviewStatus: leaf.status })}
                                  >
                                    <span className={`size-1.5 shrink-0 rounded-full ${selected ? "bg-[#1d39a8]" : "bg-[#cbd5e1]"}`} aria-hidden="true" />
                                    <span className="truncate">{leaf.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>
              </section>
              <section className={`min-w-0 ${sidebarExpanded ? "" : "min-[801px]:border-t min-[801px]:border-[#e2e8f4] min-[801px]:pt-2"}`} aria-label="เครื่องมือผู้ดูแลระบบ">
                <p className={`m-0 mb-1 px-[14px] pt-1 text-[10px] font-semibold tracking-[.08em] text-[#7a89a6] ${sidebarExpanded ? "min-[801px]:block" : "min-[801px]:hidden"} max-[800px]:block`}>เครื่องมือผู้ดูแลระบบ</p>
                <div className="nav-list grid gap-[5px]">{renderItems(adminItems.slice(1))}</div>
              </section>
            </div>
          ) : null}
        </nav>
        <div className={`sidebar-bottom ${isAdmin ? "mt-[18px] text-[#5a6782]" : ""}`}>
          {persona !== "admin" ? <div className="help-card">
            <span className="help-icon"><Icon name="help" size={17} /></span>
            <strong>ต้องการความช่วยเหลือหรือไม่?</strong>
            <p>ดูคำแนะนำการสมัครและการใช้งาน</p>
            <a href="https://lin.ee/3hzFg1z" target="_blank" rel="noopener noreferrer">ศูนย์ช่วยเหลือ <Icon name="arrow" size={14} /></a>
          </div> : null}
          <div role={isAdmin ? "status" : undefined} aria-label={isAdmin ? "ระบบพร้อมใช้งาน" : undefined} title={isAdmin && !sidebarExpanded ? "ระบบพร้อมใช้งาน" : undefined} className={`sidebar-version ${isAdmin ? `flex items-center gap-[7px] border-t border-[#e2e8f4] pt-[13px] text-xs text-[#5a6782] ${sidebarExpanded ? "justify-start" : "justify-center"}` : ""}`}>
            <span className="online-dot" />
            <span className={isAdmin ? `${sidebarExpanded ? "min-[801px]:inline" : "min-[801px]:hidden"} max-[800px]:inline` : ""}>ระบบพร้อมใช้งาน</span>
            <span className={isAdmin ? `ml-auto ${sidebarExpanded ? "min-[801px]:inline" : "min-[801px]:hidden"} max-[800px]:inline` : ""}>v1.0</span>
          </div>
        </div>
      </aside>
      {adminTooltip ? <div
        id="admin-sidebar-tooltip"
        role="tooltip"
        className="pointer-events-none fixed z-[70] -translate-y-1/2 rounded-lg bg-[#142254] px-2.5 py-1.5 text-xs font-medium text-white shadow-[0_6px_16px_rgba(15,27,68,.22)]"
        style={{ top: adminTooltip.top, left: adminTooltip.left }}
      >{adminTooltip.label}</div> : null}
    </>
  );
}

export function Topbar({ title, persona, setPersona, menuOpen, setMenuOpen, navigate, authProfile, onSignOut, activeYear, backendEnabled }) {
  const roleNames = {
    guest: "บุคคลทั่วไป",
    candidate: "ผู้สมัคร",
    coordinator: "ผู้ประสานงานโรงเรียน",
    admin: "ผู้ดูแลระบบ",
  };
  return (
    <header className={`topbar ${persona === "admin" ? "sticky top-0 z-20 flex min-h-[72px] items-center justify-between gap-4 border-[#e2e8f4] bg-[rgba(255,255,255,.94)] px-[34px] backdrop-blur-[12px] max-[800px]:min-h-[68px] max-[800px]:px-5 max-[600px]:min-h-[62px] max-[600px]:px-[13px]" : ""}`}>
      <div className={`topbar-left ${persona === "admin" ? "flex min-w-0 items-center gap-[15px] max-[800px]:gap-2.5" : ""}`}>
        <button
          className="icon-button mobile-menu-button max-[800px]:!inline-grid max-[800px]:size-[38px]"
          aria-label="เปิดเมนู"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <Icon name="menu" size={21} />
        </button>
        <div className={`breadcrumb ${persona === "admin" ? "flex min-w-0 items-center gap-[9px] text-xs text-[#6a7a99] max-[800px]:gap-1.5 max-[600px]:gap-0" : ""}`}><span className={persona === "admin" ? "max-[600px]:hidden" : ""}>OCEC Portal</span><Icon className={persona === "admin" ? "max-[600px]:hidden" : ""} name="chevron" size={14} /><strong className={persona === "admin" ? "text-[13px] font-semibold text-[#0f1b44]" : ""}>{title}</strong></div>
      </div>
      <div className={`topbar-actions ${persona === "admin" ? "flex min-w-0 items-center gap-3 max-[800px]:gap-2 max-[600px]:gap-1.5" : ""}`}>
        <span className={`topbar-round ${persona === "admin" ? "border-[#d7e2f6] bg-[#eef3fc] text-[#1d39a8] max-[800px]:hidden" : ""}`}><span className="online-dot" />{activeYear ? `รอบสอบ ${formatGregorianCompetitionYear(activeYear)}` : "รอบสอบ"}</span>
        {backendEnabled && persona === "admin" ? (
          <div className="admin-session-chip">
            <ProfileAvatar src={authProfile?.picture} alt="" />
            <span><strong>{authProfile?.name || "ผู้ดูแลระบบ"}</strong><small>{authProfile?.email || ""}</small></span>
            <button type="button" onClick={onSignOut}>ออกจากระบบ</button>
          </div>
        ) : <>
        {!backendEnabled ? <label className="persona-control">
          <span className="sr-only">สลับมุมมองตัวอย่าง</span>
          <select value={persona} onChange={(event) => setPersona(event.target.value)}>
            {Object.keys(roleNames).map((key) => <option value={key} key={key}>{roleNames[key]}</option>)}
          </select>
        </label> : null}
        {persona === "guest" ? (
          <Button variant="outline" icon="shield" onClick={() => { setPersona("candidate"); }}>เข้าสู่ระบบด้วย Google</Button>
        ) : (
          <button className="profile-chip" onClick={() => navigate(persona === "admin" ? "admin-home" : "applications")} aria-label={persona === "admin" ? "เปิดภาพรวมผู้ดูแลระบบ" : "เปิดใบสมัครของฉัน"}>
            <span className="profile-avatar">{persona === "admin" ? "AD" : persona === "coordinator" ? "PK" : "NS"}</span>
            <span className="profile-name">{persona === "admin" ? "ผู้ดูแลระบบ" : persona === "coordinator" ? "Pimchanok K." : "Nicha S."}</span>
            <span className="profile-caret">⌄</span>
          </button>
        )}
        </>}
      </div>
    </header>
  );
}

export function HomePage({ navigate, persona, applications }) {
  const activeCount = applications.filter((item) => item.status === "pending").length;
  return (
    <div className="page-stack">
      <PageHeading
        eyebrow="ยินดีต้อนรับ"
        title={persona === "admin" ? "ศูนย์จัดการการสอบ" : "ยินดีต้อนรับ"}
        description={persona === "coordinator" ? "ตรวจสอบใบสมัครของนักเรียนและดำเนินงานที่เกี่ยวข้องได้จากระบบเดียว" : "ตรวจสอบใบสมัครและติดตามประกาศการสอบผ่านระบบ OCEC"}
      />
      <section className="hero-panel">
        <div className="hero-copy">
          <span className="hero-kicker"><span className="hero-kicker-dot" />ระบบสมัครสอบ OCEC</span>
          <h2>สมัครสอบและติดตามข้อมูล<br /><span>ผ่านระบบเดียว</span></h2>
          <p>สมัครสอบ ตรวจสอบสถานะใบสมัคร และติดตามประกาศจาก OCEC ผ่านระบบออนไลน์</p>
          <div className="hero-actions">
            <Button icon="arrow" onClick={() => navigate("apply-heat")}>เข้าสู่การสมัครสอบ</Button>
            <Button variant="light" icon="search" onClick={() => navigate("check-status")}>ตรวจสอบสถานะใบสมัคร</Button>
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="hero-orbit orbit-one" />
          <div className="hero-orbit orbit-two" />
          <div className="hero-paper">
            <div className="paper-top"><span /><span /><span /></div>
            <div className="paper-seal"><Icon name="shield" size={28} /></div>
            <div className="paper-lines"><i /><i /><i /></div>
            <div className="paper-check"><Icon name="check" size={16} /></div>
          </div>
          <div className="hero-float hero-float-top"><span className="float-check"><Icon name="check" size={15} /></span><span><strong>สมัครสำเร็จ</strong><small>ใบสมัครของคุณถูกบันทึกแล้ว</small></span></div>
          <div className="hero-float hero-float-bottom"><span className="float-calendar"><Icon name="calendar" size={17} /></span><span><small>ปิดรับสมัคร</small><strong>30 พฤศจิกายน 2026</strong></span></div>
        </div>
      </section>

      <div className="summary-grid">
        <div className="summary-card">
          <span className="summary-icon summary-blue"><Icon name="file" /></span>
          <div><span>ใบสมัครทั้งหมด</span><strong>{applications.length.toString().padStart(2, "0")} <small>ใบ</small></strong></div>
          <span className="summary-trend">ปี 2026</span>
        </div>
        <div className="summary-card">
          <span className="summary-icon summary-amber"><Icon name="clock" /></span>
          <div><span>บันทึกใบสมัคร</span><strong>{activeCount.toString().padStart(2, "0")} <small>ใบ</small></strong></div>
          <span className="summary-trend trend-amber">ต้องติดตาม</span>
        </div>
        <div className="summary-card">
          <span className="summary-icon summary-green"><Icon name="check" /></span>
          <div><span>ยืนยันแล้ว</span><strong>{(applications.length - activeCount).toString().padStart(2, "0")} <small>ใบ</small></strong></div>
          <span className="summary-trend trend-green">เรียบร้อย</span>
        </div>
      </div>

      <div className="home-content-grid">
        <section className="surface quick-panel">
          <div className="section-heading">
          <div><p className="eyebrow">บริการสำหรับผู้สมัคร</p><h2>เลือกบริการที่ต้องการ</h2></div>
            <span className="section-index">01 / 04</span>
          </div>
          <div className="quick-action-grid">
            <button className="quick-action" onClick={() => navigate("apply-heat")}>
              <span className="quick-icon quick-blue"><Icon name="plus" /></span>
              <span><strong>สมัครสอบรอบ HEAT</strong><small>สมัครสอบในรอบคัดเลือก</small></span>
              <Icon name="chevron" className="quick-chevron" />
            </button>
            <button className="quick-action" onClick={() => navigate("applications")}>
              <span className="quick-icon quick-violet"><Icon name="file" /></span>
              <span><strong>ใบสมัครของฉัน</strong><small>ตรวจสอบหรือแก้ไขใบสมัคร</small></span>
              <Icon name="chevron" className="quick-chevron" />
            </button>
            <button className="quick-action" onClick={() => navigate("results")}>
              <span className="quick-icon quick-teal"><Icon name="award" /></span>
              <span><strong>ผลสอบและยืนยันสิทธิ์ Final</strong><small>ค้นหาผลสอบด้วยเลขประจำตัวสอบและสมัครรอบถัดไป</small></span>
              <Icon name="chevron" className="quick-chevron" />
            </button>
          </div>
        </section>
        <aside className="surface schedule-panel">
          <div className="section-heading">
            <div><p className="eyebrow">กำหนดการ</p><h2>รอบสอบปัจจุบัน</h2></div>
            <span className="schedule-open">เปิดรับสมัคร</span>
          </div>
          <div className="schedule-name"><span className="schedule-mark"><Icon name="award" size={19} /></span><div><strong>OCEC HEAT 2026</strong><span>รอบคัดเลือก · ปีการศึกษา 2026</span></div></div>
          <div className="schedule-line">
            <div className="schedule-step"><span className="step-dot step-done"><Icon name="check" size={12} /></span><div><strong>เปิดรับสมัคร</strong><small>1 ตุลาคม 2026</small></div></div>
            <div className="schedule-step"><span className="step-dot step-current" /><div><strong>ปิดรับสมัคร</strong><small>30 พฤศจิกายน 2026</small></div></div>
            <div className="schedule-step"><span className="step-dot" /><div><strong>ประกาศผลรอบ HEAT</strong><small>15 ธันวาคม 2026</small></div></div>
          </div>
          <button className="schedule-link" onClick={() => navigate(persona === "admin" ? "admin-round" : "apply-heat")}>{persona === "admin" ? "จัดการรอบสอบ" : "ตรวจสอบรายละเอียดและสมัครสอบ"} <Icon name="arrow" size={15} /></button>
        </aside>
      </div>

      <section className="surface recent-panel">
        <div className="section-heading">
          <div><p className="eyebrow">อัปเดตล่าสุด</p><h2>ใบสมัครล่าสุด</h2></div>
          <Button variant="text" icon="arrow" onClick={() => navigate("applications")}>ดูใบสมัครทั้งหมด</Button>
        </div>
        <div className="recent-list">
          {applications.slice(0, 2).map((application) => (
            <button className="recent-row" key={application.id} onClick={() => navigate("application-detail", application.id)}>
              <span className="recent-icon"><Icon name={application.kind === "Final" ? "award" : "file"} /></span>
              <span className="recent-main"><strong>{application.candidate}</strong><small>{application.exam} · {application.school}</small></span>
              <StatusBadge status={application.status} />
              <span className="recent-date">{application.submitted}</span>
              <Icon name="chevron" className="quick-chevron" />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

export function AdminLoginPage({ authProfile, authChecked, backendEnabled, onSignIn, onSignOut }) {
  const isUnauthorized = authProfile && !authProfile.isAdmin;
  return (
    <main className="admin-login-page">
      <a className="admin-login-brand" href="/" aria-label="กลับสู่หน้า OCEC Portal">
        <BrandMark /><span><strong>OCEC Portal</strong><small>ระบบสมัครสอบ</small></span>
      </a>
      <section className="admin-login-card" aria-labelledby="admin-login-title">
        <span className="admin-login-mark"><Icon name="shield" size={24} /></span>
        <h1 id="admin-login-title">เข้าสู่ระบบผู้ดูแลระบบ</h1>
        <p className="admin-login-description">ใช้บัญชี Google ของเจ้าหน้าที่</p>
        {!backendEnabled ? (
          <div className="admin-login-message admin-login-message-error" role="alert">ระบบเข้าสู่ระบบยังไม่พร้อมใช้งาน</div>
        ) : !authChecked ? (
          <div className="admin-login-message" role="status"><span className="admin-login-spinner" />กำลังตรวจสอบข้อมูลบัญชี…</div>
        ) : isUnauthorized ? (
          <>
            <div className="admin-login-message admin-login-message-error" role="alert">
              บัญชี {authProfile.email} ไม่มีสิทธิ์เข้าถึงระบบผู้ดูแล โปรดเลือกบัญชีเจ้าหน้าที่
            </div>
            <button className="admin-login-button admin-login-secondary" type="button" onClick={onSignOut}>ออกจากระบบเพื่อเลือกบัญชีอื่น</button>
          </>
        ) : authProfile?.isAdmin ? (
          <div className="admin-login-message" role="status">กำลังเปิดหน้าผู้ดูแลระบบสำหรับ {authProfile.email}…</div>
        ) : (
          <>
            <button className="admin-login-button" type="button" onClick={onSignIn}>
              <GoogleMark /><span>เข้าสู่ระบบด้วย Google</span><Icon name="arrow" size={17} />
            </button>
          </>
        )}
      </section>
      <a className="admin-login-back" href="/">กลับสู่หน้าเว็บไซต์</a>
    </main>
  );
}

export function AdminShell({ page, title, persona, applications, competitionCatalog, selectedAdminCompetitionId, adminReviewSourceFilter, adminReviewStatusFilter, navigate, menuOpen, setMenuOpen, onSetPersona, authProfile, onSignOut, activeYear, backendEnabled, children, toast, setToast, notify }) {
  const isAdmin = persona === "admin";
  return (
    <div className={`app-shell min-h-screen ${isAdmin ? "admin-shell bg-[#f6f8fc]" : ""}`}>
      <a className="skip-link" href="#main-content">ข้ามไปยังเนื้อหาหลัก</a>
      <Sidebar page={page} persona={persona} applications={applications} competitionCatalog={competitionCatalog} selectedAdminCompetitionId={selectedAdminCompetitionId} adminReviewSourceFilter={adminReviewSourceFilter} adminReviewStatusFilter={adminReviewStatusFilter} navigate={navigate} open={menuOpen} onClose={() => setMenuOpen(false)} notify={notify} activeYear={activeYear} />
      <main className={`main-column min-h-screen min-w-0 ${isAdmin ? "min-[801px]:ml-[82px] bg-[radial-gradient(circle_at_100%_120px,rgba(29,57,168,.06),transparent_36%),#f6f8fc]" : ""}`} id="main-content" tabIndex="-1">
        <Topbar backendEnabled={backendEnabled} title={title} persona={persona} setPersona={onSetPersona} menuOpen={menuOpen} setMenuOpen={setMenuOpen} navigate={navigate} authProfile={authProfile} onSignOut={onSignOut} activeYear={activeYear} />
        <div className={`content-wrap min-w-0 ${isAdmin ? "mx-auto w-full max-w-[1560px] px-[34px] pt-[30px] max-[1250px]:px-[25px] max-[800px]:px-5 max-[800px]:pt-[19px] max-[600px]:px-[13px] max-[600px]:pt-[13px]" : ""}`}>
          {!backendEnabled ? <div className={`prototype-banner ${isAdmin ? "mb-[27px] min-h-[42px] rounded-xl border border-[#d7e2f6] bg-[#eef3fc] text-[#1e3570]" : ""}`}><Icon name="info" size={15} /><span>โหมดตัวอย่าง · ข้อมูลไม่ได้เชื่อมต่อกับฐานข้อมูลจริง</span><button onClick={(event) => event.currentTarget.parentElement.remove()} aria-label="ปิดข้อความ"><Icon name="close" size={14} /></button></div> : null}
          {children}
          <footer className={`page-footer ${isAdmin ? "text-[#5a6782]" : ""}`}><span>© 2026 OCEC Portal</span><span>หากมีข้อสงสัย โปรดติดต่อฝ่ายประสานงานโครงการ</span><a href="https://lin.ee/3hzFg1z" target="_blank" rel="noopener noreferrer">ศูนย์ช่วยเหลือ</a><a className="flaticon-attribution" href="https://www.flaticon.com/uicons" target="_blank" rel="noreferrer">UIcons by Flaticon</a></footer>
        </div>
      </main>
      {toast ? <div className="toast" role="status" aria-live="polite"><span><Icon name="check" size={16} /></span><p>{toast}</p><button aria-label="ปิดการแจ้งเตือน" onClick={() => setToast("")}><Icon name="close" size={16} /></button></div> : null}
    </div>
  );
}
