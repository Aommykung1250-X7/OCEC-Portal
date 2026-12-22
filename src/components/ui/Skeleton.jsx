export function Skeleton({ className = "", width, height, radius, style }) {
  return (
    <span
      className={`pc-skeleton ${className}`.trim()}
      aria-hidden="true"
      style={{
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(radius !== undefined ? { borderRadius: radius } : {}),
        ...style,
      }}
    />
  );
}

export function SkeletonRegion({ label = "กำลังโหลดข้อมูล…", className = "", as: Tag = "div", children }) {
  return (
    <Tag className={className} aria-busy="true">
      <span className="sr-only" role="status">{label}</span>
      {children}
    </Tag>
  );
}

export function HeaderAuthSkeleton() {
  return (
    <span className="pc-skeleton-auth-wrap" aria-busy="true">
      <span className="sr-only" role="status">กำลังตรวจสอบบัญชี…</span>
      <Skeleton className="pc-skeleton-auth-pill" />
    </span>
  );
}

export function FeaturedRoundSkeleton() {
  return (
    <SkeletonRegion label="กำลังโหลดรอบสอบล่าสุด…" className="flight-feature pc-skeleton-feature">
      <Skeleton className="pc-skeleton-circle" width={56} height={56} radius={16} />
      <span className="pc-skeleton-stack">
        <Skeleton width="68%" height={18} />
        <Skeleton width="46%" height={13} />
      </span>
      <span className="pc-skeleton-stack pc-skeleton-feature-dates">
        <Skeleton width="76%" height={15} />
        <Skeleton width="60%" height={13} />
      </span>
      <Skeleton width={118} height={30} radius={999} />
    </SkeletonRegion>
  );
}

export function HomeRoundsSkeleton() {
  return (
    <SkeletonRegion label="กำลังโหลดรายการสอบทั้งหมด…" className="home-rounds-track pc-skeleton-rounds-track">
      {[0, 1, 2].map((index) => (
        <article className="home-round-card pc-skeleton-round-card" key={index} aria-hidden="true">
          <div className="pc-skeleton-row-between">
            <Skeleton width={48} height={48} radius={14} />
            <Skeleton width={96} height={26} radius={999} />
          </div>
          <div className="pc-skeleton-stack">
            <Skeleton width="72%" height={20} />
            <Skeleton width="48%" height={13} />
          </div>
          <div className="pc-skeleton-meta-box">
            <Skeleton width="62%" height={13} />
            <Skeleton width="84%" height={15} />
            <Skeleton width="54%" height={13} />
          </div>
          <Skeleton width="100%" height={42} radius={12} />
        </article>
      ))}
    </SkeletonRegion>
  );
}

export function ResultsCardSkeleton({ query = "" }) {
  return (
    <section className="pc-results-cards-section" role="status" aria-live="polite" aria-busy="true">
      <div className="pc-skeleton-status-banner">
        <span className="pc-skeleton-dot" aria-hidden="true" />
        <span>
          กำลังค้นหาผลสอบ...
          {query ? <> · <strong className="pc-results-mono">{query}</strong></> : null}
        </span>
      </div>
      <div className="pc-skeleton-surface pc-skeleton-result-card" aria-hidden="true">
        <div className="pc-skeleton-row-between">
          <div className="pc-skeleton-stack" style={{ flex: 1 }}>
            <Skeleton width={120} height={24} radius={999} />
            <Skeleton width="56%" height={22} />
            <Skeleton width="38%" height={14} />
          </div>
          <Skeleton width={82} height={34} radius={999} />
        </div>
        <div className="pc-skeleton-detail-grid">
          {[0, 1, 2, 3].map((cell) => (
            <div className="pc-skeleton-stack" key={cell}>
              <Skeleton width="44%" height={12} />
              <Skeleton width="76%" height={16} />
            </div>
          ))}
        </div>
        <div className="pc-skeleton-row-between">
          <Skeleton width="52%" height={14} />
          <Skeleton width={156} height={42} radius={999} />
        </div>
      </div>
    </section>
  );
}

export function StatusCardsSkeleton({ query = "" }) {
  return (
    <section className="pc-results-cards-section" role="status" aria-live="polite" aria-busy="true">
      <div className="pc-skeleton-status-banner">
        <span className="pc-skeleton-dot" aria-hidden="true" />
        <h2 className="pc-skeleton-status-heading">กำลังตรวจสอบสถานะใบสมัคร…</h2>
        {query ? <span className="pc-skeleton-status-query">“{query}”</span> : null}
      </div>
      <div className="pc-status-card-list" aria-hidden="true">
        {[0, 1].map((index) => (
          <article className="pc-status-card pc-skeleton-status-card" key={index}>
            <div className="pc-skeleton-row-between">
              <div className="pc-skeleton-stack" style={{ flex: 1 }}>
                <Skeleton width="52%" height={19} />
                <Skeleton width="74%" height={14} />
              </div>
              <Skeleton width={98} height={26} radius={999} />
            </div>
            <Skeleton width="100%" height={40} radius={12} />
          </article>
        ))}
      </div>
    </section>
  );
}

export function ApplicationsListSkeleton() {
  return (
    <div className="pc-results-wrap pc-service-wrap pc-apps-page">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">บัญชีของฉัน</p>
          <h1>ใบสมัครของฉัน</h1>
          <p className="pc-results-lead">ตรวจสอบสถานะ รายละเอียดรายการสอบ และดำเนินการต่อเนื่องจากใบสมัครของคุณ</p>
        </header>
        <SkeletonRegion label="กำลังโหลดรายการใบสมัครของคุณ…" className="pc-skeleton-stack-lg">
          <div className="pc-skeleton-pills" aria-hidden="true">
            {[72, 94, 86, 80].map((width, index) => (
              <Skeleton key={index} width={width} height={36} radius={999} />
            ))}
          </div>
          {[0, 1, 2].map((index) => (
            <article className="pc-skeleton-surface" key={index} aria-hidden="true">
              <div className="pc-skeleton-row-between">
                <div className="pc-skeleton-stack" style={{ flex: 1 }}>
                  <Skeleton width={110} height={13} />
                  <Skeleton width="48%" height={20} />
                  <Skeleton width="66%" height={14} />
                </div>
                <Skeleton width={96} height={28} radius={999} />
              </div>
              <div className="pc-skeleton-divider" />
              <div className="pc-skeleton-row-between">
                <Skeleton width="36%" height={15} />
                <Skeleton width={132} height={38} radius={999} />
              </div>
            </article>
          ))}
        </SkeletonRegion>
      </div>
    </div>
  );
}

export function SchoolGroupSkeleton() {
  return (
    <div className="pc-results-wrap pc-service-wrap pc-apps-page">
      <div className="pc-results-container">
        <SkeletonRegion label="กำลังโหลดรายชื่อผู้สมัครแบบกลุ่ม…" className="pc-skeleton-stack-lg">
          <div className="pc-skeleton-surface" aria-hidden="true">
            <Skeleton width={130} height={14} />
            <Skeleton width="52%" height={26} />
            <Skeleton width="38%" height={14} />
          </div>
          <div className="pc-skeleton-surface pc-skeleton-stack-md" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <div className="pc-skeleton-row-between pc-skeleton-list-row" key={index}>
                <div className="pc-skeleton-stack" style={{ flex: 1 }}>
                  <Skeleton width="42%" height={16} />
                  <Skeleton width="64%" height={13} />
                </div>
                <Skeleton width={92} height={26} radius={999} />
              </div>
            ))}
          </div>
        </SkeletonRegion>
      </div>
    </div>
  );
}

export function ApplicationDetailSkeleton() {
  return (
    <div className="pc-results-wrap pc-service-wrap pc-apps-page">
      <div className="pc-results-container">
        <SkeletonRegion label="กำลังโหลดรายละเอียดใบสมัคร…" className="pc-skeleton-stack-lg">
          <div className="pc-skeleton-surface" aria-hidden="true">
            <div className="pc-skeleton-row-between">
              <div className="pc-skeleton-stack" style={{ flex: 1 }}>
                <Skeleton width={140} height={13} />
                <Skeleton width="54%" height={26} />
                <Skeleton width="40%" height={14} />
              </div>
              <Skeleton width={104} height={30} radius={999} />
            </div>
            <div className="pc-skeleton-stepper">
              {[0, 1, 2].map((step) => (
                <div className="pc-skeleton-step" key={step}>
                  <Skeleton width={28} height={28} radius={999} />
                  <Skeleton width="68%" height={13} />
                </div>
              ))}
            </div>
          </div>

          <div className="pc-skeleton-surface" aria-hidden="true">
            <Skeleton width={160} height={18} />
            <div className="pc-skeleton-detail-grid">
              {[0, 1, 2, 3, 4, 5].map((cell) => (
                <div className="pc-skeleton-stack" key={cell}>
                  <Skeleton width="42%" height={12} />
                  <Skeleton width="78%" height={16} />
                </div>
              ))}
            </div>
          </div>

          <div className="pc-skeleton-surface" aria-hidden="true">
            <Skeleton width={150} height={18} />
            <Skeleton width="100%" height={68} radius={14} />
            <div className="pc-skeleton-row-between">
              <Skeleton width="35%" height={15} />
              <Skeleton width={110} height={22} />
            </div>
          </div>
        </SkeletonRegion>
      </div>
    </div>
  );
}

export function EditApplicationSkeleton() {
  return (
    <div className="pc-results-wrap pc-service-wrap">
      <div className="pc-results-container">
        <header className="pc-results-header">
          <p className="pc-results-eyebrow">แก้ไขใบสมัคร</p>
          <h1>แก้ไขข้อมูลใบสมัคร</h1>
          <p className="pc-results-lead">กำลังโหลดข้อมูลใบสมัครของคุณ…</p>
        </header>
        <SkeletonRegion label="กำลังโหลดข้อมูลใบสมัครเพื่อแก้ไข…" className="pc-skeleton-stack-lg">
          {[0, 1].map((section) => (
            <div className="pc-skeleton-surface" key={section} aria-hidden="true">
              <Skeleton width={180} height={19} />
              <div className="pc-skeleton-detail-grid">
                {[0, 1, 2, 3].map((field) => (
                  <div className="pc-skeleton-stack" key={field}>
                    <Skeleton width="40%" height={13} />
                    <Skeleton width="100%" height={44} radius={10} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </SkeletonRegion>
      </div>
    </div>
  );
}

export function RegistrationFormSkeleton({ label = "กำลังเตรียมแบบฟอร์มสมัครสอบ…" }) {
  return (
    <SkeletonRegion label={label} className="page-stack pc-skeleton-form-page">
      <div className="pc-skeleton-stack" aria-hidden="true">
        <Skeleton width={160} height={14} />
        <Skeleton width={260} height={32} />
      </div>
      <div className="pc-skeleton-surface pc-skeleton-stepper" aria-hidden="true">
        {[0, 1, 2, 3].map((step) => (
          <div className="pc-skeleton-step" key={step}>
            <Skeleton width={28} height={28} radius={999} />
            <Skeleton width="66%" height={13} />
          </div>
        ))}
      </div>
      <div className="pc-skeleton-form-layout" aria-hidden="true">
        <div className="pc-skeleton-surface pc-skeleton-stack-md">
          <Skeleton width={200} height={20} />
          <div className="pc-skeleton-detail-grid">
            {[0, 1, 2, 3, 4, 5].map((field) => (
              <div className="pc-skeleton-stack" key={field}>
                <Skeleton width="44%" height={13} />
                <Skeleton width="100%" height={44} radius={10} />
              </div>
            ))}
          </div>
        </div>
        <div className="pc-skeleton-surface pc-skeleton-stack-md">
          <Skeleton width={140} height={18} />
          <Skeleton width="100%" height={54} radius={12} />
          <Skeleton width="80%" height={14} />
          <div className="pc-skeleton-divider" />
          <div className="pc-skeleton-row-between">
            <Skeleton width="42%" height={16} />
            <Skeleton width="30%" height={24} />
          </div>
          <Skeleton width="100%" height={44} radius={12} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

export function ReceiptCardSkeleton({ id = "" }) {
  return (
    <div className="pc-results-wrap pc-service-wrap">
      <SkeletonRegion label="กำลังตรวจสอบสถานะคำขอส่งใบสมัคร…" className="registration-receipt pc-skeleton-receipt" as="section">
        <Skeleton width={56} height={56} radius={999} />
        <Skeleton width={240} height={26} />
        {id ? <p className="receipt-reference">เลขอ้างอิงคำขอ <strong>{id}</strong></p> : <Skeleton width={190} height={16} />}
        <div className="pc-skeleton-stack" style={{ width: "min(360px, 100%)", alignItems: "center" }} aria-hidden="true">
          <Skeleton width="90%" height={14} />
          <Skeleton width="72%" height={14} />
        </div>
      </SkeletonRegion>
    </div>
  );
}

export function SlipReplacementSkeleton() {
  return (
    <SkeletonRegion label="กำลังตรวจสอบลิงก์…" className="pc-skeleton-stack-md">
      <div className="pc-skeleton-row-start" aria-hidden="true">
        <Skeleton width={44} height={44} radius={12} />
        <div className="pc-skeleton-stack" style={{ flex: 1 }}>
          <Skeleton width="58%" height={17} />
          <Skeleton width="78%" height={13} />
        </div>
      </div>
      <Skeleton width="100%" height={132} radius={14} />
      <Skeleton width="100%" height={46} radius={12} />
    </SkeletonRegion>
  );
}
