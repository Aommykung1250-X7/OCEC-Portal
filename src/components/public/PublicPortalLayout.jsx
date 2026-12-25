import { Icon } from "../ui/index.jsx";
import { HomeFooter } from "../../features/home/HomeSections.jsx";
import { PublicPortalFooter } from "./PublicPortalFooter.jsx";
import { PublicPortalHeader } from "./PublicPortalHeader.jsx";
import { PublicGradientBackground } from "./PublicGradientBackground.jsx";

export const SIGNED_OUT_NOTICE = "ออกจากระบบแล้ว";

const PEARL_SERVICE_PAGES = ["privacy", "terms", "registration-receipt", "results", "check-status", "lookup-choice", "edit-method", "edit-verify", "edit-application", "applications", "application-detail", "school-application-group"];
const FORM_PAGES = ["apply-heat", "apply-final", "slip-upload", "slip-replacement"];

export function PublicPortalLayout({
  page,
  navigate,
  setPersona,
  authProfile,
  authChecked = true,
  onSignIn,
  onSignOut,
  demoProfile,
  backendEnabled,
  demoSignIn,
  requiresRegistrationLogin,
  toast,
  setToast,
  children,
}) {
  const isHomePage = page === "home";
  const isPearlServicePage = PEARL_SERVICE_PAGES.includes(page);
  const isFormPage = FORM_PAGES.includes(page);
  const usePearlShell = isHomePage || isPearlServicePage || isFormPage;
  const wrapperClassName = isHomePage
    ? "public-landing public-landing-home"
    : isPearlServicePage
      ? "public-landing public-portal-page pc-pearl-page"
      : isFormPage
        ? "public-landing public-portal-page pc-pearl-page pc-form-theme"
        : "public-landing public-portal-page public-portal-gradient";
  const mainClassName = isHomePage
    ? "m-0 w-full max-w-none"
    : isPearlServicePage
      ? "pc-pearl-main"
      : "public-page-main";
  return (
    <div className={wrapperClassName}>
      {usePearlShell ? null : <PublicGradientBackground />}
      <a className="skip-link" href="#landing-main">ข้ามไปยังเนื้อหาหลัก</a>
      <PublicPortalHeader
        page={page}
        navigate={navigate}
        setPersona={setPersona}
        authProfile={authProfile}
        authChecked={authChecked}
        onSignIn={onSignIn}
        onSignOut={onSignOut}
        demoProfile={demoProfile}
        backendEnabled={backendEnabled}
        demoSignIn={demoSignIn}
        requiresRegistrationLogin={requiresRegistrationLogin}
      />
      <main id="landing-main" className={mainClassName} tabIndex="-1">{children}</main>
      {usePearlShell ? <HomeFooter /> : <PublicPortalFooter />}
      {toast ? (
        <div className={["toast", toast === SIGNED_OUT_NOTICE && "toast-signed-out", toast === "บันทึกฉบับร่างแล้ว" && "toast-draft-saved"].filter(Boolean).join(" ")} role="status" aria-live="polite">
          <span><Icon name="check" size={16} /></span>
          <p>{toast}</p>
          <button type="button" aria-label="ปิดการแจ้งเตือน" onClick={() => setToast("")}>
            <Icon name="close" size={16} />
          </button>
        </div>
      ) : null}
    </div>
  );
}
