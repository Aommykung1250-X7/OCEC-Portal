import { GoogleMark, Icon } from "../ui/index.jsx";

export function AuthDialog({
  requiresRegistrationLogin,
  backendEnabled,
  demoSignIn,
  dialogRef,
  onKeyDown,
  onDismiss,
  onBackdropMouseDown,
  onGoogleSignIn,
}) {
  return (
    <div className="auth-dialog-backdrop fixed inset-0 z-[100] grid place-items-center bg-[rgba(15,27,68,0.46)] p-5 backdrop-blur-[4px] max-[700px]:px-4" onMouseDown={onBackdropMouseDown}>
      <section className="auth-dialog relative w-full max-w-[408px] rounded-[22px] border border-[#d7e2f6] bg-white p-7 text-left shadow-[0_24px_64px_rgba(15,27,68,0.18)] max-[700px]:p-[24px_20px_18px]" role="dialog" aria-modal="true" aria-labelledby="auth-dialog-title" ref={dialogRef} onKeyDown={onKeyDown}>
        <button className="auth-dialog-close absolute top-[14px] right-[14px] grid size-9 place-items-center rounded-[10px] border border-transparent bg-transparent text-[#5a6782] transition-colors hover:border-[#d7e2f6] hover:bg-[#eef3fc] hover:text-[#1d39a8] focus-visible:outline-[3px] focus-visible:outline-offset-[2px] focus-visible:outline-[#1d39a8]" type="button" aria-label={requiresRegistrationLogin ? "กลับหน้าหลัก" : "ปิดหน้าต่างเข้าสู่ระบบ"} onClick={onDismiss}>
          <Icon name={requiresRegistrationLogin ? "arrow" : "close"} size={18} />
        </button>
        <p className="m-0 mb-1.5 text-[12px] font-bold tracking-[0.04em] text-[#1d39a8]">OCEC PORTAL</p>
        <h2 className="m-0 pr-8 text-[22px] leading-[1.35] font-bold tracking-[-0.01em] text-[#0f1b44] max-[700px]:text-[20px]" id="auth-dialog-title">{requiresRegistrationLogin ? "เข้าสู่ระบบเพื่อสมัครสอบ" : "เข้าสู่ระบบ OCEC Portal"}</h2>
        <p className="auth-dialog-description mt-[8px] mb-[22px] text-[14px] leading-[1.6] text-[#5a6782]">
          {demoSignIn ? "ดูหน้าแรกและทดลองติดตามใบสมัครด้วยข้อมูลสมมติ" : requiresRegistrationLogin ? "ใช้บัญชี Google เพื่อสมัครสอบและติดตามสถานะใบสมัคร" : "ใช้บัญชี Google เพื่อดูและติดตามใบสมัคร"}
        </p>
        <button className="demo-account-choice flex min-h-[50px] w-full items-center justify-center gap-2.5 rounded-[12px] border border-[#cbd6ec] bg-[#f8faff] px-[16px] py-[10px] text-[14px] font-bold whitespace-nowrap text-[#0f1b44] transition-colors hover:border-[#1d39a8] hover:bg-[#eef3fc] hover:text-[#162d8a] focus-visible:outline-[3px] focus-visible:outline-offset-[2px] focus-visible:outline-[#1d39a8]" type="button" onClick={onGoogleSignIn}>
          {demoSignIn ? <Icon name="user" size={20} /> : <GoogleMark className="h-5 w-5 text-[21px] text-[#4285f4]" />}<span>{demoSignIn ? "ใช้บัญชีตัวอย่าง" : "เข้าสู่ระบบด้วย Google"}</span>
        </button>
        {!backendEnabled ? <div className="auth-dialog-note mt-[14px] flex items-start gap-[7px] rounded-[10px] border border-[#e2e8f4] bg-[#f6f8fc] px-3 py-2 text-left text-[11px] leading-[1.5] text-[#5a6782]"><Icon name="info" className="flex-none text-[#1d39a8]" size={15} /><span>ระบบตัวอย่างยังไม่เปิดใช้งานการเชื่อมต่อ Google OAuth</span></div> : null}
        <button className="auth-dialog-cancel mx-auto mt-3.5 block min-h-9 rounded-[10px] border border-transparent bg-transparent px-[16px] text-[13px] font-semibold text-[#5a6782] transition-colors hover:bg-[#eef3fc] hover:text-[#1d39a8] focus-visible:outline-[3px] focus-visible:outline-offset-[2px] focus-visible:outline-[#1d39a8]" type="button" onClick={onDismiss}>{requiresRegistrationLogin ? "กลับหน้าหลัก" : "ยกเลิก"}</button>
      </section>
    </div>
  );
}
