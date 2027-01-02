import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/ui/index.jsx";
import { FeaturedRoundSkeleton, HomeRoundsSkeleton } from "../../components/ui/Skeleton.jsx";
import { IconAttribution } from "../../components/public/PublicPortalFooter.jsx";
import { getExamRoundType } from "../../examUtils.js";
import { getBangkokTodayISO } from "../applications/applicationUtils.js";
import { formatShortThaiDate } from "./homeUtils.js";
import { compareCompetitionYearsDescending, formatCompetitionRoundTitle, formatGregorianCompetitionYear, getCompetitionDisplayMeta } from "../../competitionDisplay.js";
import { mountGuideReveal } from "./guideReveal.js";
import flight from "../../public-theme/assets/flight.webp";
import smallFlight from "../../public-theme/assets/flight-small.webp";
import guide from "../../public-theme/assets/guide.webp";

const COMPETITION_ORDER = ["timo", "bbb", "hkimo", "hkiso", "hkico"];
const OCEC_FACEBOOK = "https://www.facebook.com/OCECTH";
const FACEBOOK_PAGES = [
  ["OCEC-TH", OCEC_FACEBOOK],
  ["TIMO", "https://www.facebook.com/timo.thailand"],
  ["BBB", "https://www.facebook.com/profile.php?id=100076545241501"],
  ["HKIMO", "https://www.facebook.com/profile.php?id=100063468886052"],
];
const HELP_URL = "https://lin.ee/3hzFg1z";

const logos = import.meta.glob("./exam-logos/*.png", { eager: true, import: "default" });
const shortcuts = [
  ["applications", "ใบสมัครของฉัน", "ดูใบสมัครและความคืบหน้า"],
  ["check-status", "ตรวจสอบสถานะ", "ค้นหาได้โดยไม่ต้องเข้าสู่ระบบ"],
  ["results", "ผลสอบ", "ตรวจสอบผลและรางวัล"],
];

function Arrow({ forward = false }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={forward ? "M4 12h16m-7-7 7 7-7 7" : "m9 6 6 6-6 6"} />
    </svg>
  );
}

function ServiceDock({ navigate }) {
  return (
    <nav className="flight-dock" aria-label="ทางลัดบริการหลัก">
      {shortcuts.map(([route, title, detail], index) => (
        <button key={route} type="button" onClick={() => navigate(route)}>
          <span className="flight-sticker" style={{ backgroundPositionX: (index * 50) + "%" }} aria-hidden="true" />
          <span><strong>{title}</strong><small>{detail}</small></span>
          <Arrow />
        </button>
      ))}
    </nav>
  );
}

function FeaturedRound({ exam, competition, onStartApplication, navigate }) {
  if (!exam && !competition) return null;
  const meta = getCompetitionDisplayMeta(exam, competition);
  const logo = competition?.logoDataUrl || logos["./exam-logos/" + meta.id + ".png"];
  const date = formatShortThaiDate(exam?.examDate);
  const closeDate = formatShortThaiDate(exam?.closeDate);
  const isOpen = exam?.isOpen;
  function openRound() {
    if (!isOpen) {
      document.getElementById("open-exams")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
    } else if (getExamRoundType(exam) === "HEAT") {
      onStartApplication();
    } else {
      navigate("results");
    }
  }
  return (
    <button className="flight-feature" type="button" onClick={openRound}>
      {logo && <img src={logo} alt="" width="64" height="64" />}
      <span className="flight-feature-name">
        <strong>{formatCompetitionRoundTitle(meta.short, exam)}</strong>
        <small>{meta.featuredName}</small>
      </span>
      <span className="flight-feature-dates">
        <strong>{date ? "วันสอบ " + date : "รอประกาศวันสอบ"}</strong>
        <small>{closeDate ? "ปิดรับสมัคร " + closeDate : "ติดตามกำหนดการเปิดรับสมัคร"}</small>
      </span>
      <span className="flight-status" data-open={!!isOpen}>{isOpen ? "กำลังเปิดรับสมัคร" : "รอบสอบล่าสุด"}</span>
      <Arrow />
    </button>
  );
}

export function HomeHero({ options, catalogError, featuredExam, featuredCompetition, catalogLoaded = true, navigate, onStartApplication, onLookup }) {
  const year = formatGregorianCompetitionYear(featuredExam?.year) || getBangkokTodayISO().slice(0, 4);
  return (
    <>
      <section className="hero hero--photo flight" aria-labelledby="homepage-title">
        <div className="flight-sky">
          <img className="hero__bg" src={flight} srcSet={smallFlight + " 850w, " + flight + " 1817w"}
            sizes="(max-width: 700px) 158vw, (max-width: 860px) 130vw, 92vw"
            width="1817" height="866" alt="" fetchPriority="high" />
        </div>
        <div className="wrap hero-text">
          <div className="hero__text">
            <p className="flight-year">
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m2 9 10-5 10 5-10 5zM6 11v6q6 5 12 0v-6M22 9v7" />
              </svg>
              OCEC TH <span /> ปีการศึกษา {year}
            </p>
            <h1 id="homepage-title">ก้าวแรกของคุณ<br /><span>สู่เวทีนานาชาติ</span></h1>
            <p className="hero__lead">สมัครสอบ ติดตามสถานะ และดูผลสอบ<span>ของ OCEC TH</span><br />สำหรับนักเรียน ผู้ปกครอง และโรงเรียน</p>
            <div className="btn-row registration-actions">
              <span role="status">
                {catalogError ? <>โหลดรายการสอบไม่สำเร็จ <button type="button" onClick={() => window.location.reload()}>ลองใหม่</button></>
                  : !catalogLoaded ? "กำลังตรวจสอบรอบสอบ…"
                  : !options.heat.length && !options.final.length ? (
                    <>ติดตามประกาศการเปิดรับสมัครได้ทาง <a href={OCEC_FACEBOOK} target="_blank" rel="noopener noreferrer">Facebook : OCEC TH</a></>
                  ) : !options.heat.length ? "HEAT ยังไม่เปิดรับสมัคร"
                  : !options.final.length ? "FINAL ยังไม่เปิดรับสมัคร" : null}
              </span>
              <button type="button" className="btn btn--primary" disabled={!options.heat.length} onClick={onStartApplication}>เข้าสู่การสมัครสอบรอบ HEAT <Arrow forward /></button>
              <button type="button" className="btn btn--primary" disabled={!options.final.length} onClick={() => navigate("apply-final")}>เข้าสู่การสมัครสอบรอบ FINAL <Arrow forward /></button>
              <button type="button" className="btn btn--secondary" onClick={onLookup} aria-label="ตรวจสอบสถานะใบสมัคร">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/></svg>
                ตรวจสอบสถานะ
              </button>
            </div>
          </div>
          <ServiceDock navigate={navigate} />
        </div>
      </section>
      <div className="wrap">
        {!catalogLoaded ? (
          <FeaturedRoundSkeleton />
        ) : (
          <FeaturedRound exam={featuredExam} competition={featuredCompetition} onStartApplication={onStartApplication} navigate={navigate} />
        )}
      </div>
    </>
  );
}

export function HomeQuickActions({ applicationsSummary }) {
  return applicationsSummary && <div className="wrap">{applicationsSummary}</div>;
}

function RoundCard({ exam, competition, today, onStartApplication, navigate }) {
  const isOpen = Boolean(exam?.isOpen);
  const isClosed = exam?.finalManuallyClosed || exam?.lifecycle?.status === "closed" || (exam?.closeDate && today > exam.closeDate);
  const roundType = exam ? getExamRoundType(exam) : "HEAT";
  const meta = getCompetitionDisplayMeta(exam, competition);
  const shortExamDate = formatShortThaiDate(exam?.examDate);
  const shortOpenDate = formatShortThaiDate(exam?.openDate);
  const shortCloseDate = formatShortThaiDate(exam?.closeDate);
  const registrationDates = shortOpenDate && shortCloseDate
    ? `${shortOpenDate} - ${shortCloseDate}`
    : shortOpenDate || shortCloseDate;
  const registrationLabel = shortOpenDate && shortCloseDate ? "ช่วงรับสมัคร" : shortOpenDate ? "วันเปิดรับสมัคร" : "วันปิดรับสมัคร";
  const badgeText = isOpen ? "เปิดรับสมัคร" : isClosed ? "ปิดรับสมัคร" : "ยังไม่เปิดรับสมัคร";
  const statusClass = isOpen ? "is-open" : isClosed ? "is-closed" : "is-upcoming";
  const roundLabel = roundType === "FINAL_X" ? (competition.id === "bbb" ? "FINAL X ROUND" : null) : `${roundType} ROUND`;
  const isFinal = roundType === "FINAL" || roundType === "FINAL_X";

  return (
    <article className={`home-round-card ${statusClass}`}>
      <div className="home-round-top">
        <strong className="home-round-code">{formatCompetitionRoundTitle(meta.short, exam)}</strong>
        <div className="home-round-labels">
          <span className={`home-round-badge ${statusClass}`}>{badgeText}</span>
          {roundLabel && <span className="home-round-type" data-round={roundType}>{roundLabel}</span>}
        </div>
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
      {isOpen && !isFinal ? (
        <div className="home-round-foot">
          <button
            className="home-button home-button-primary home-round-cta"
            type="button"
            onClick={onStartApplication}
          >
            <span>สมัครสอบทันที</span>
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
  catalogLoaded = true,
  openExams: legacyOpenExams,
  resultPublished,
  navigate,
  onStartApplication,
}) {
  const sourceExams = examCatalog.length ? examCatalog : (legacyOpenExams || []);
  const catalogYears = [...new Set(sourceExams.map((exam) => formatGregorianCompetitionYear(exam.year)).filter(Boolean))]
    .sort(compareCompetitionYearsDescending);
  const fallbackYear = String(Number(today.slice(0, 4)));
  const latestYear = catalogYears[0] || fallbackYear;
  const years = catalogYears.length ? catalogYears : [latestYear];

  const [selectedYear, setSelectedYear] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const carouselRef = useRef(null);
  const [scrollState, setScrollState] = useState({ canPrev: false, canNext: false });

  const activeYear = years.includes(selectedYear) ? selectedYear : latestYear;
  const roundsForYear = sourceExams.filter((exam) => formatGregorianCompetitionYear(exam.year) === activeYear);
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
                  <option key={item} value={item}>ปีการศึกษา {item}</option>
                ))}
              </select>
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

        {!catalogLoaded ? (
          <HomeRoundsSkeleton />
        ) : visibleCards.length ? (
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

      </div>
    </section>
  );
}

const steps = [
  ["เลือกรายการสอบ", "เข้าสู่ระบบ แล้วเลือกสมัครรายบุคคลหรือแบบกลุ่ม"],
  ["กรอกข้อมูลและชำระเงิน", "แนบหลักฐานการโอน ตรวจสอบข้อมูล แล้วส่งใบสมัคร"],
  ["ติดตามสถานะและดูผลสอบ", "ตรวจผลสอบด้วยเลขประจำตัวสอบ และสมัคร FINAL จากหน้าแรก"],
];

export function Journey() {
  const section = useRef(null);
  useEffect(() => mountGuideReveal(section.current), []);
  return (
    <section className="flight-guide" ref={section} id="how-to-apply" aria-labelledby="how-to-apply-title">
      <div className="wrap">
        <div>
          <h2 id="how-to-apply-title">3 ขั้นตอน <span>ในการสมัคร</span></h2>
          <ol>
            {steps.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
          </ol>
        </div>
        <img src={guide} alt="" loading="lazy" width="440" height="431" />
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
        <p className="home-footer-tagline">สมัครสอบง่าย ติดตามได้ในที่เดียว</p>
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
        <div className="policy-links">
          <a href="/privacy">นโยบายความเป็นส่วนตัว</a>
          <a href="/terms">ข้อกำหนดการใช้งาน</a>
        </div>
        <p className="home-footer-copy">© 2026 OCEC</p>
        <IconAttribution className="text-xs text-[#93a4c9] underline hover:text-white" />
      </div>
    </footer>
  );
}
