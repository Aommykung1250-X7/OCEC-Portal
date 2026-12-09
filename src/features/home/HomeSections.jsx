import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/ui/index.jsx";
import { formatThaiDate, getExamRoundType } from "../../examUtils.js";
import { getBangkokTodayISO } from "../applications/applicationUtils.js";
import { formatShortThaiDate, splitThaiDate, toThaiYear } from "./homeUtils.js";
import { formatCompetitionRoundTitle, formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";

const HERO_DIVIDER_WAVES = 12;
const HERO_WAVE_PATH = "M0 24 " + Array.from({ length: HERO_DIVIDER_WAVES }, (_, index) => {
  const x = index * 120;
  return `Q${x + 30} 6 ${x + 60} 24 Q${x + 90} 42 ${x + 120} 24`;
}).join(" ") + " L1440 48 L0 48 Z";
const COMPETITION_ORDER = ["timo", "bbb", "hkimo", "hkiso", "hkico"];
const ROUND_SHORT_LABELS = { HEAT: "รอบ Heat", FINAL: "รอบ Final", FINAL_X: "รอบ Final X" };
const FACEBOOK_PAGES = [
  ["OCEC-TH", "https://www.facebook.com/OCECTH"],
  ["TIMO", "https://www.facebook.com/timo.thailand"],
  ["BBB", "https://www.facebook.com/profile.php?id=100076545241501"],
  ["HKIMO", "https://www.facebook.com/profile.php?id=100063468886052"],
];
const HELP_URL = "https://lin.ee/3hzFg1z";

function FeaturedExamCard({ featuredExam, featuredCompetition, onStartApplication, navigate }) {
  const meta = getCompetitionDisplayMeta(featuredExam, featuredCompetition);
  const isOpen = Boolean(featuredExam?.isOpen);
  const roundType = featuredExam ? getExamRoundType(featuredExam) : "HEAT";
  const roundText = ROUND_SHORT_LABELS[roundType] || "รอบ Heat";
  const dateParts = splitThaiDate(featuredExam?.examDate);
  const closeDateText = featuredExam?.closeDate ? `ปิดรับสมัคร ${formatThaiDate(featuredExam.closeDate)}` : "ติดตามกำหนดการเปิดรับสมัคร";

  const handleCardAction = () => {
    if (isOpen) {
      if (roundType === "HEAT") onStartApplication?.();
      else navigate?.("results");
      return;
    }
    document.getElementById("open-exams")?.scrollIntoView({ behavior: "smooth" });
  };

  return (
    <div className="home-featured-card" role="button" tabIndex={0} onClick={handleCardAction} onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        handleCardAction();
      }
    }}>
      <span className={`home-featured-pill${isOpen ? " is-open" : ""}`}>
        {isOpen ? "กำลังเปิดรับสมัคร" : "รอบสอบล่าสุด"}
      </span>
      <h2 className="home-featured-title">{formatCompetitionRoundTitle(meta.short, featuredExam)}</h2>
      <p className="home-featured-subtitle">{meta.featuredName}</p>
      <div className="home-featured-date">
        {dateParts ? (
          <>
            <strong className="home-featured-day">{dateParts.day}</strong>
            <div className="home-featured-date-copy">
              <span>{dateParts.monthYear}</span>
              <small>{roundText} • Paper / Online</small>
            </div>
          </>
        ) : (
          <div className="home-featured-date-copy">
            <span>รอประกาศวันสอบ</span>
            <small>{roundText} • Paper / Online</small>
          </div>
        )}
      </div>
      <p className="home-featured-close">{closeDateText}</p>
    </div>
  );
}

export function HomeHero({ featuredExam, featuredCompetition, onStartApplication, onLookup, navigate }) {
  const displayThaiYear = toThaiYear(featuredExam?.year || "2569");
  return (
    <section className="home-hero" aria-labelledby="homepage-title">
      <div className="home-container home-hero-grid">
        <div className="home-hero-copy">
          <p className="home-kicker">OCEC TH • ปีการศึกษา {displayThaiYear}</p>
          <h1 id="homepage-title">ก้าวแรกของคุณ<br />สู่เวทีนานาชาติ</h1>
          <p className="home-hero-lead">
            สมัครสอบ ติดตามสถานะ และประกาศผล{" "}
            <br className="home-lead-break" />
            ครบจบในที่เดียว
          </p>
          <div className="home-hero-actions">
            <button className="home-button home-button-primary" type="button" onClick={onStartApplication}>
              <span>เข้าสู่การสมัครสอบ</span>
              <span aria-hidden="true">→</span>
            </button>
            <button className="home-button home-button-secondary" type="button" onClick={onLookup}>
              ตรวจสอบสถานะใบสมัคร
            </button>
          </div>
          <p className="home-hero-note">สำหรับผู้สมัคร ผู้ปกครอง และโรงเรียน</p>
        </div>
        <div className="home-hero-aside">
          <FeaturedExamCard
            featuredExam={featuredExam}
            featuredCompetition={featuredCompetition}
            onStartApplication={onStartApplication}
            navigate={navigate}
          />
        </div>
      </div>
      <svg className="home-section-wave" viewBox="0 0 1440 48" preserveAspectRatio="none" aria-hidden="true" data-wave-count={HERO_DIVIDER_WAVES}>
        <path d={HERO_WAVE_PATH} />
      </svg>
    </section>
  );
}

export function HomeQuickActions({ navigate, applicationsSummary }) {
  const items = [
    { icon: "file", title: "ใบสมัครของฉัน", desc: "ดูใบสมัครและความคืบหน้า", to: "applications" },
    { icon: "search", title: "ตรวจสอบสถานะ", desc: "ตรวจสอบได้โดยไม่ต้องเข้าสู่ระบบ", to: "check-status" },
    { icon: "award", title: "ผลสอบ", desc: "ดูผลและสิทธิ์สมัครรอบถัดไป", to: "results" },
  ];
  return (
    <section className="home-quick-section" aria-label="ทางลัดบริการหลัก">
      <div className="home-container">
        <div className="home-quick-grid">
          {items.map((item) => (
            <button
              key={item.to}
              type="button"
              className="home-quick-card"
              onClick={() => navigate(item.to)}
            >
              <span className="home-quick-icon"><Icon name={item.icon} size={18} /></span>
              <span className="home-quick-copy">
                <strong>{item.title}</strong>
                <small>{item.desc}</small>
              </span>
            </button>
          ))}
        </div>
        {applicationsSummary}
      </div>
    </section>
  );
}

function RoundCard({ exam, competition, today, onStartApplication, navigate }) {
  const isOpen = Boolean(exam?.isOpen);
  const isClosed = !isOpen && Boolean(exam?.closeDate && today > exam.closeDate);
  const roundType = exam ? getExamRoundType(exam) : "HEAT";
  const meta = getCompetitionDisplayMeta(exam, competition);
  const shortExamDate = formatShortThaiDate(exam?.examDate);
  const shortOpenDate = formatShortThaiDate(exam?.openDate);
  const shortCloseDate = formatShortThaiDate(exam?.closeDate);
  const registrationDates = shortOpenDate && shortCloseDate
    ? `${shortOpenDate} - ${shortCloseDate}`
    : shortOpenDate || shortCloseDate;
  const registrationLabel = shortOpenDate && shortCloseDate ? "ช่วงรับสมัคร" : shortOpenDate ? "วันเปิดรับสมัคร" : "วันปิดรับสมัคร";
  const badgeText = isOpen ? "เปิดรับสมัคร" : isClosed ? "ปิดรับสมัคร" : "ยังไม่เปิด";
  const isFinal = roundType === "FINAL" || roundType === "FINAL_X";

  return (
    <article className={`home-round-card${isOpen ? " is-open" : " is-closed"}`}>
      <div className="home-round-top">
        <strong className="home-round-code">{formatCompetitionRoundTitle(meta.short, exam)}</strong>
        <span className={`home-round-badge${isOpen ? " is-open" : ""}`}>{badgeText}</span>
      </div>
      <h3 className="home-round-title">{meta.name}</h3>
      <div className="home-round-date-row">
        <Icon name="calendar" size={16} />
        <strong>{shortExamDate ? `วันสอบ ${shortExamDate}` : "รอประกาศกำหนดการ"}</strong>
      </div>
      {registrationDates ? (
        <p className="home-round-registration">
          <span>{registrationLabel}</span>
          <strong className="home-round-registration-dates">{registrationDates}</strong>
        </p>
      ) : null}
      {isOpen ? (
        <div className="home-round-foot">
          <button
            className="home-button home-button-primary home-round-cta"
            type="button"
            onClick={isFinal ? () => navigate("results") : onStartApplication}
          >
            <span>{isFinal ? "ยืนยันสิทธิ์และสมัคร" : "สมัครสอบทันที"}</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>
      ) : (
        <div className="home-round-closed-copy">
          <p>ติดตามประกาศจาก OCEC</p>
        </div>
      )}
    </article>
  );
}

export function ExamRounds({
  today = getBangkokTodayISO(),
  examCatalog = [],
  competitionCatalog = [],
  openExams: legacyOpenExams,
  resultPublished,
  navigate,
  onStartApplication,
}) {
  const sourceExams = examCatalog.length ? examCatalog : (legacyOpenExams || []);
  const catalogYears = [...new Set(sourceExams.map((exam) => String(exam.year)).filter(Boolean))]
    .sort((a, b) => Number(b) - Number(a));
  const fallbackYear = String(Number(today.slice(0, 4)));
  const latestYear = catalogYears[0] || fallbackYear;
  const years = catalogYears.length ? catalogYears : [latestYear];

  const [selectedYear, setSelectedYear] = useState(latestYear);
  const [openOnly, setOpenOnly] = useState(false);
  const carouselRef = useRef(null);
  const [scrollState, setScrollState] = useState({ canPrev: false, canNext: false });

  const activeYear = years.includes(selectedYear) ? selectedYear : latestYear;
  const roundsForYear = sourceExams.filter((exam) => String(exam.year) === activeYear);
  const activeCompetitions = competitionCatalog.filter((comp) => comp.active !== false);

  const scheduledCards = roundsForYear.map((exam) => ({
    key: exam.id,
    exam,
    competition: activeCompetitions.find((comp) => comp.id === exam.competitionId) || { id: exam.competitionId, name: exam.title },
  }));

  const unscheduledCards = activeYear === latestYear
    ? activeCompetitions
      .filter((comp) => !roundsForYear.some((exam) => exam.competitionId === comp.id))
      .map((competition) => ({ key: `unscheduled-${competition.id}`, exam: null, competition }))
    : [];

  const allCards = [...scheduledCards, ...unscheduledCards].sort((left, right) => {
    const openDiff = Number(Boolean(right.exam?.isOpen)) - Number(Boolean(left.exam?.isOpen));
    if (openDiff !== 0) return openDiff;
    const leftIndex = COMPETITION_ORDER.indexOf(left.competition?.id);
    const rightIndex = COMPETITION_ORDER.indexOf(right.competition?.id);
    return (leftIndex < 0 ? 99 : leftIndex) - (rightIndex < 0 ? 99 : rightIndex);
  });

  const visibleCards = openOnly ? allCards.filter(({ exam }) => exam?.isOpen) : allCards;

  useEffect(() => {
    const track = carouselRef.current;
    if (!track) {
      setScrollState({ canPrev: false, canNext: false });
      return undefined;
    }
    const updateScrollState = () => {
      const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
      setScrollState({
        canPrev: track.scrollLeft > 4,
        canNext: track.scrollLeft < maxScroll - 4,
      });
    };
    updateScrollState();
    track.addEventListener("scroll", updateScrollState, { passive: true });
    window.addEventListener("resize", updateScrollState);
    return () => {
      track.removeEventListener("scroll", updateScrollState);
      window.removeEventListener("resize", updateScrollState);
    };
  }, [visibleCards.length, activeYear, openOnly]);

  function scrollCarousel(direction) {
    const track = carouselRef.current;
    if (!track) return;
    const firstCard = track.querySelector(".home-round-card");
    const gap = parseFloat(getComputedStyle(track).columnGap || getComputedStyle(track).gap) || 20;
    const step = firstCard ? firstCard.getBoundingClientRect().width + gap : track.clientWidth * 0.85;
    track.scrollBy({ left: direction * step, behavior: "smooth" });
  }

  return (
    <section className="home-rounds" id="open-exams" aria-labelledby="open-exams-title">
      <div className="home-container">
        <div className="home-rounds-header">
          <h2 id="open-exams-title">รายการสอบทั้งหมดของ OCEC TH</h2>
          <p>เลือกรายการสอบและรอบที่ต้องการสมัคร</p>
        </div>

        <div className="home-rounds-toolbar">
          <div className="home-rounds-filters">
            <label className="home-year-select-wrap">
              <span className="sr-only">เลือกปีการศึกษา</span>
              <select
                className="home-year-select"
                value={activeYear}
                onChange={(event) => setSelectedYear(event.target.value)}
              >
                {years.map((item) => (
                  <option key={item} value={item}>ปีการศึกษา {formatGregorianCompetitionYear(item)}</option>
                ))}
              </select>
              <span className="home-year-caret" aria-hidden="true">▾</span>
            </label>
            <button
              type="button"
              className={`home-filter-pill${openOnly ? " is-active" : ""}`}
              aria-pressed={openOnly}
              onClick={() => setOpenOnly((current) => !current)}
            >
              เฉพาะรอบที่เปิดรับ
            </button>
          </div>
          {visibleCards.length > 1 ? (
            <div className="home-rounds-nav" aria-label="เลื่อนรายการสอบ">
              <button
                type="button"
                className="home-rounds-nav-btn"
                aria-label="เลื่อนไปทางซ้าย"
                disabled={!scrollState.canPrev}
                onClick={() => scrollCarousel(-1)}
              >
                <Icon name="chevron" size={16} className="home-rounds-nav-prev" />
              </button>
              <button
                type="button"
                className="home-rounds-nav-btn"
                aria-label="เลื่อนไปทางขวา"
                disabled={!scrollState.canNext}
                onClick={() => scrollCarousel(1)}
              >
                <Icon name="chevron" size={16} />
              </button>
            </div>
          ) : null}
        </div>

        {visibleCards.length ? (
          <div className="home-rounds-track" ref={carouselRef} aria-label="รายการสอบที่เปิดรับ">
            {visibleCards.map(({ key, exam, competition }) => (
              <RoundCard
                key={key}
                exam={exam}
                competition={competition}
                today={today}
                onStartApplication={onStartApplication}
                navigate={navigate}
              />
            ))}
          </div>
        ) : (
          <div className="home-rounds-empty">
            <span className="home-empty-icon"><Icon name="calendar" size={24} /></span>
            <h3>{openOnly ? "ขณะนี้ยังไม่มีรอบสอบที่เปิดรับสมัคร" : "ยังไม่มีรายการสอบในปีการศึกษานี้"}</h3>
            <p>
              {openOnly
                ? "คุณสามารถดูรายการสอบทั้งหมดของปีการศึกษานี้ หรือตรวจสอบสถานะใบสมัครที่มีอยู่ได้"
                : "เมื่อมีรายการเปิดรับสมัคร ระบบจะแสดงรายละเอียดและกำหนดการในส่วนนี้"}
            </p>
            <div className="home-empty-actions">
              {openOnly ? (
                <button className="home-button home-button-secondary" type="button" onClick={() => setOpenOnly(false)}>
                  ดูรายการสอบทั้งหมด
                </button>
              ) : null}
              <button className="home-button home-button-primary" type="button" onClick={() => navigate("check-status")}>
                ตรวจสอบสถานะใบสมัคร
              </button>
            </div>
          </div>
        )}

        {resultPublished ? (
          <button className="home-final-link" type="button" onClick={() => navigate("results")}>
            <span className="home-final-link-icon"><Icon name="award" size={20} /></span>
            <span className="home-final-link-copy">
              <strong>ตรวจสอบสิทธิ์สมัครรอบ Final / Final X</strong>
              <small>สำหรับผู้ผ่านรอบ Heat หรือผู้ได้รับเหรียญตามเกณฑ์ของรายการ</small>
            </span>
            <span className="home-final-link-arrow" aria-hidden="true">→</span>
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function Journey() {
  const steps = [
    ["01", "เลือกรายการสอบ", "เข้าสู่ระบบ เลือกรายการสอบ สมัครเองหรือสมัครผ่านโรงเรียน"],
    ["02", "กรอกข้อมูลและชำระเงิน", "กรอกข้อมูล แนบหลักฐานการโอน และยืนยันการส่งใบสมัคร"],
    ["03", "ติดตามและไปต่อรอบ FINAL", "ตรวจสอบสถานะ ดูผลสอบ และยืนยันสิทธิ์รอบถัดไป"],
  ];
  return (
    <section className="home-journey-section" id="how-to-apply" aria-labelledby="how-to-apply-title">
      <div className="home-container">
        <h2 id="how-to-apply-title">สมัครง่าย ใน 3 ขั้นตอน</h2>
        <ol className="home-steps-grid">
          {steps.map(([number, title, description]) => (
            <li key={number} className="home-step-item">
              <span className="home-step-number">{number}</span>
              <div className="home-step-copy">
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function HomeHelpCard() {
  return (
    <section className="home-help-section" aria-labelledby="home-help-title">
      <div className="home-container">
        <div className="home-help-card">
          <h2 id="home-help-title">แจ้งปัญหา</h2>
          <p>
            มีคำถามเรื่องการสมัคร ข้อมูล หรือการชำระเงิน<br />
            ติดต่อทีม OCEC ได้ผ่าน LINE Official
          </p>
          <a className="home-help-link" href={HELP_URL} target="_blank" rel="noopener noreferrer">
            <span>ติดต่อทีมงาน LINE Official</span>
            <span aria-hidden="true">↗</span>
          </a>
        </div>
      </div>
    </section>
  );
}

export function HomeFooter() {
  return (
    <footer className="home-footer">
      <div className="home-container home-footer-inner">
        <a className="home-footer-brand" href="/">OCEC Portal</a>
        <p className="home-footer-tagline">ยกระดับตัวคุณ ด้วย OCEC TH</p>
        <ul className="home-footer-socials" aria-label="ติดตามข่าวสารทาง Facebook">
          {FACEBOOK_PAGES.map(([name, href]) => (
            <li key={name}>
              <a href={href} target="_blank" rel="noopener noreferrer" aria-label={`ติดตาม ${name} บน Facebook (เปิดแท็บใหม่)`}>
                {name}
              </a>
            </li>
          ))}
        </ul>
        <a className="home-footer-line" href={HELP_URL} target="_blank" rel="noopener noreferrer">
          ติดต่อศูนย์ช่วยเหลือผ่าน LINE Official
        </a>
        <p className="home-footer-copy">© 2026 OCEC • ความเป็นส่วนตัว</p>
      </div>
    </footer>
  );
}
