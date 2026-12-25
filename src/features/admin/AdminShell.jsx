import guide from "../../public-theme/assets/guide.webp";
import { BrandMark, Button, GoogleMark, Icon, PageHeading, StatusBadge } from "../../components/ui/index.jsx";
export { AdminShell } from "./AdminNavigation.jsx";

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

export function AdminLoginPage({ preview = false, authProfile, authChecked, backendEnabled, onSignIn, onSignOut }) {
  const isUnauthorized = authProfile && !authProfile.isAdmin;
  return (
    <main className="admin-login-page">
      <a className="admin-login-brand" href="/" aria-label="กลับสู่หน้า OCEC Portal">
        <BrandMark /><span><strong>OCEC Portal</strong><small>ระบบสมัครสอบ</small></span>
      </a>
      <section className="admin-login-card" aria-labelledby="admin-login-title">
        <img className="admin-login-guide" src={guide} alt="" />
        <h1 id="admin-login-title">เข้าสู่ระบบผู้ดูแลระบบ</h1>
        <p className="admin-login-description">ใช้บัญชี Google ของเจ้าหน้าที่</p>
        {preview ? (
          <button className="admin-login-button" type="button" onClick={onSignIn}>
            เปิดตัวอย่างสำหรับตรวจข้อความ <Icon name="arrow" size={17} />
          </button>
        ) : !backendEnabled ? (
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
