import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ExternalLink, Menu, X } from "lucide-react";
import { BrandMark, Icon, ProfileAvatar } from "../ui/index.jsx";
import { HeaderAuthSkeleton } from "../ui/Skeleton.jsx";
import { AuthDialog } from "./AuthDialog.jsx";

const EXTERNAL_DOCUMENT_LINKS = [
  {
    key: "exam-card",
    label: "บัตรประจำตัวเข้าสอบ",
    description: "ดาวน์โหลดบัตรประจำตัวเข้าห้องสอบ",
    href: "https://ocec-competition-check.lingzkipz.workers.dev/",
    icon: "file",
  },
  {
    key: "certificate",
    label: "ดาวน์โหลดเกียรติบัตร",
    description: "ดาวน์โหลดเกียรติบัตรออนไลน์",
    href: "",
    icon: "award",
  },
];

// Persist last active mobile tab index across route transitions so the floating cobalt bubble glides smoothly even if the header remounts.
let lastMobileTabIndex = 0;
// Track recent popstate events at module level so a remounted header still knows browser scroll restoration may follow.
let lastPopstateAt = 0;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    lastPopstateAt = performance.now();
  }, { passive: true });
}

function resolveNavTabIndex(page) {
  if (page === "home") return 0;
  if (["results", "final-confirm", "apply-final"].includes(page)) return 1;
  if (["check-status", "lookup-choice"].includes(page)) return 2;
  if (["edit-method", "edit-verify", "edit-application"].includes(page)) return 3;
  return -1;
}

export function PublicPortalHeader({
  page,
  navigate,
  setPersona,
  authProfile,
  authChecked = true,
  onSignIn,
  onSignOut,
  demoProfile,
  backendEnabled,
  demoSignIn = false,
  requiresRegistrationLogin = false,
}) {
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [docsMenuOpen, setDocsMenuOpen] = useState(false);
  const [tabletMenuOpen, setTabletMenuOpen] = useState(false);
  const [mobileNavHidden, setMobileNavHidden] = useState(false);

  const accountRootRef = useRef(null);
  const desktopDocsRef = useRef(null);
  const mobileDocsRef = useRef(null);
  const dialogRef = useRef(null);
  const loginTriggerRef = useRef(null);
  const desktopNavRef = useRef(null);
  const desktopNavRefs = useRef([]);
  const mobileNavRef = useRef(null);
  const mobileScrollRef = useRef({
    lastY: 0,
    accumulatedDelta: 0,
    settling: false,
    scrollRafId: 0,
    settleTimerId: 0,
  });
  const [desktopIndicator, setDesktopIndicator] = useState({ left: 0, width: 0, visible: false });

  const activeTabIndex = resolveNavTabIndex(page);
  const routeKey = typeof window !== "undefined"
    ? `${page}:${window.location.pathname}${window.location.search}`
    : page;
  if (activeTabIndex >= 0) {
    lastMobileTabIndex = activeTabIndex;
  }
  const visualMobileTab = activeTabIndex >= 0 ? activeTabIndex : lastMobileTabIndex;

  useLayoutEffect(() => {
    const state = mobileScrollRef.current;
    const MOBILE_NAV_MEDIA = "(max-width: 700px)";
    const TOP_REVEAL_Y = 32;
    const HIDE_THRESHOLD = 14;
    const SHOW_THRESHOLD = 8;

    const cancelPending = () => {
      if (state.scrollRafId) {
        window.cancelAnimationFrame(state.scrollRafId);
        state.scrollRafId = 0;
      }
      if (state.settleTimerId) {
        window.clearTimeout(state.settleTimerId);
        state.settleTimerId = 0;
      }
    };

    const getClampedScrollY = () => {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      return Math.max(0, Math.min(window.scrollY || 0, maxScroll));
    };

    const finishSettling = () => {
      if (!state.settling) return;
      if (state.settleTimerId) {
        window.clearTimeout(state.settleTimerId);
        state.settleTimerId = 0;
      }
      state.settling = false;
    };

    const resetForRoute = (isPopstate = false) => {
      cancelPending();
      state.lastY = getClampedScrollY();
      state.accumulatedDelta = 0;
      state.settling = true;
      setMobileNavHidden(false);
      // Guard against programmatic scrollTo and async browser popstate scroll restoration
      // while unlocking immediately on genuine user scroll input.
      const settleMs = isPopstate || (performance.now() - lastPopstateAt < 500) ? 350 : 220;
      state.settleTimerId = window.setTimeout(() => {
        state.settleTimerId = 0;
        state.lastY = getClampedScrollY();
        state.accumulatedDelta = 0;
        state.settling = false;
      }, settleMs);
    };

    resetForRoute(false);

    const handleScrollFrame = () => {
      state.scrollRafId = 0;
      const currentY = getClampedScrollY();

      if (state.settling) {
        state.lastY = currentY;
        state.accumulatedDelta = 0;
        setMobileNavHidden(false);
        return;
      }

      if (!window.matchMedia(MOBILE_NAV_MEDIA).matches || loginDialogOpen || accountMenuOpen || docsMenuOpen) {
        state.lastY = currentY;
        state.accumulatedDelta = 0;
        setMobileNavHidden(false);
        return;
      }

      const focusedInsideNav = Boolean(
        mobileNavRef.current?.contains(document.activeElement)
        && document.activeElement?.matches?.(":focus-visible"),
      );
      if (focusedInsideNav || currentY <= TOP_REVEAL_Y) {
        state.lastY = currentY;
        state.accumulatedDelta = 0;
        setMobileNavHidden(false);
        return;
      }

      const delta = currentY - state.lastY;
      state.lastY = currentY;
      if (delta === 0) return;

      if ((delta > 0 && state.accumulatedDelta < 0) || (delta < 0 && state.accumulatedDelta > 0)) {
        state.accumulatedDelta = delta;
      } else {
        state.accumulatedDelta += delta;
      }

      if (state.accumulatedDelta >= HIDE_THRESHOLD) {
        state.accumulatedDelta = 0;
        setMobileNavHidden(true);
      } else if (state.accumulatedDelta <= -SHOW_THRESHOLD) {
        state.accumulatedDelta = 0;
        setMobileNavHidden(false);
      }
    };

    const onScroll = () => {
      if (state.settling) {
        state.lastY = getClampedScrollY();
        state.accumulatedDelta = 0;
        setMobileNavHidden(false);
        return;
      }
      if (!state.scrollRafId) {
        state.scrollRafId = window.requestAnimationFrame(handleScrollFrame);
      }
    };

    const onUserScrollIntent = () => {
      finishSettling();
    };

    const onKeyDown = (event) => {
      if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Space", " "].includes(event.key)) {
        finishSettling();
      }
    };

    const onResize = () => {
      if (!window.matchMedia(MOBILE_NAV_MEDIA).matches) {
        setMobileNavHidden(false);
      }
      state.lastY = getClampedScrollY();
      state.accumulatedDelta = 0;
    };

    const onPopstate = () => {
      resetForRoute(true);
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("wheel", onUserScrollIntent, { passive: true });
    window.addEventListener("touchmove", onUserScrollIntent, { passive: true });
    window.addEventListener("keydown", onKeyDown, { passive: true });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("popstate", onPopstate);
    return () => {
      cancelPending();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", onUserScrollIntent);
      window.removeEventListener("touchmove", onUserScrollIntent);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("popstate", onPopstate);
    };
  }, [routeKey, loginDialogOpen, accountMenuOpen, docsMenuOpen]);

  useEffect(() => {
    setLoginDialogOpen(requiresRegistrationLogin);
  }, [requiresRegistrationLogin]);

  useEffect(() => {
    setTabletMenuOpen(false);
    setDocsMenuOpen(false);
  }, [page]);

  useLayoutEffect(() => {
    const updateIndicator = () => {
      const navEl = desktopNavRef.current;
      const itemEl = activeTabIndex >= 0 ? desktopNavRefs.current[activeTabIndex] : null;
      if (!navEl || !itemEl) {
        setDesktopIndicator((prev) => (prev.visible ? { ...prev, visible: false } : prev));
        return;
      }
      const navRect = navEl.getBoundingClientRect();
      const itemRect = itemEl.getBoundingClientRect();
      setDesktopIndicator({
        left: itemRect.left - navRect.left,
        width: itemRect.width,
        visible: itemRect.width > 0,
      });
    };
    updateIndicator();
    window.addEventListener("resize", updateIndicator);
    return () => window.removeEventListener("resize", updateIndicator);
  }, [activeTabIndex, page]);

  useEffect(() => {
    if (!accountMenuOpen && !tabletMenuOpen && !docsMenuOpen) return undefined;
    const closeOnOutsidePress = (event) => {
      if (accountMenuOpen && !accountRootRef.current?.contains(event.target)) {
        setAccountMenuOpen(false);
      }
      if (
        docsMenuOpen
        && !desktopDocsRef.current?.contains(event.target)
        && !mobileDocsRef.current?.contains(event.target)
      ) {
        setDocsMenuOpen(false);
      }
      if (tabletMenuOpen && !event.target.closest?.(".pc-header")) {
        setTabletMenuOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setAccountMenuOpen(false);
      setDocsMenuOpen(false);
      setTabletMenuOpen(false);
    };
    document.addEventListener("pointerdown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [accountMenuOpen, tabletMenuOpen, docsMenuOpen]);

  useEffect(() => {
    if (!loginDialogOpen) return undefined;
    const previousFocus = loginTriggerRef.current || document.activeElement;
    const focusFrame = window.requestAnimationFrame(() => dialogRef.current?.querySelector(".demo-account-choice")?.focus());
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        if (requiresRegistrationLogin) navigate("home");
        setLoginDialogOpen(false);
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", closeOnEscape);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [loginDialogOpen, requiresRegistrationLogin, navigate]);

  function keepFocusInsideDialog(event) {
    if (event.key !== "Tab") return;
    const focusable = dialogRef.current?.querySelectorAll("button:not([disabled]), a[href]");
    if (!focusable?.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function dismissLoginDialog() {
    setLoginDialogOpen(false);
    if (requiresRegistrationLogin) navigate("home");
  }

  function openLoginDialog(event) {
    loginTriggerRef.current = event.currentTarget;
    setLoginDialogOpen(true);
  }

  const navItems = [
    {
      key: "home",
      label: "หน้าแรก",
      icon: "home",
      onClick: () => {
        setLoginDialogOpen(false);
        setAccountMenuOpen(false);
        setDocsMenuOpen(false);
        lastMobileTabIndex = 0;
        if (page === "home") {
          window.scrollTo({ top: 0, behavior: "smooth" });
        } else {
          navigate("home");
        }
      },
    },
    {
      key: "results",
      label: "ผลสอบ",
      icon: "award",
      onClick: () => {
        setLoginDialogOpen(false);
        setAccountMenuOpen(false);
        setDocsMenuOpen(false);
        lastMobileTabIndex = 1;
        navigate("results");
      },
    },
    {
      key: "check-status",
      label: "ตรวจสอบสถานะ",
      icon: "search",
      onClick: () => {
        setLoginDialogOpen(false);
        setAccountMenuOpen(false);
        setDocsMenuOpen(false);
        lastMobileTabIndex = 2;
        navigate("check-status");
      },
    },
    {
      key: "edit-method",
      label: "แก้ไขใบสมัคร",
      icon: "edit",
      onClick: () => {
        setLoginDialogOpen(false);
        setAccountMenuOpen(false);
        setDocsMenuOpen(false);
        lastMobileTabIndex = 3;
        navigate("edit-method", "");
      },
    },
  ];

  const renderDocumentPopoverItems = () => EXTERNAL_DOCUMENT_LINKS.map((item) => {
    const content = (
      <>
        <span className="pc-docs-item-icon" aria-hidden="true">
          <Icon name={item.icon} size={16} />
        </span>
        <span className="pc-docs-item-copy">
          <strong>{item.label}</strong>
          <small>{item.description}</small>
        </span>
        <ExternalLink size={14} className="pc-docs-external-icon" aria-hidden="true" />
      </>
    );

    if (item.href) {
      return (
        <a
          key={item.key}
          role="menuitem"
          className="pc-docs-menu-item"
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setDocsMenuOpen(false)}
        >
          {content}
        </a>
      );
    }

    return (
      <button
        key={item.key}
        type="button"
        role="menuitem"
        className="pc-docs-menu-item"
        onClick={(event) => event.preventDefault()}
      >
        {content}
      </button>
    );
  });

  const hasActiveMobileTab = activeTabIndex >= 0;

  const mobileBottomNav = (
    <nav
      ref={mobileNavRef}
      className={`pc-mobile-bottom-nav${mobileNavHidden ? " is-hidden" : ""}`}
      data-nav-hidden={mobileNavHidden ? "true" : "false"}
      aria-label="เมนูหลักมือถือ"
      onFocus={() => setMobileNavHidden(false)}
    >
      <div
        className={`pc-mobile-nav-track${hasActiveMobileTab ? "" : " is-inactive"}`}
        style={{ "--active-tab": visualMobileTab, "--tab-count": navItems.length }}
      >
        <div className="pc-mobile-nav-bubble-slot" aria-hidden="true">
          <span className="pc-mobile-nav-bubble" />
        </div>
        <div className="pc-mobile-nav-pill-slot" aria-hidden="true">
          <span className="pc-mobile-nav-pill" />
        </div>
        {navItems.map((tab, index) => {
          const isActive = hasActiveMobileTab && visualMobileTab === index;
          const isCurrent = activeTabIndex === index;
          return (
            <button
              key={tab.key}
              type="button"
              className={`pc-mobile-nav-tab${isActive ? " is-active" : ""}`}
              aria-current={isCurrent ? "page" : undefined}
              onClick={() => {
                setMobileNavHidden(false);
                tab.onClick();
              }}
            >
              <span className="pc-mobile-nav-icon">
                <Icon name={tab.icon} size={18} />
              </span>
              <span className="pc-mobile-nav-label">{tab.label}</span>
            </button>
          );
        })}
        <div className="pc-mobile-nav-more" ref={mobileDocsRef}>
          <button
            type="button"
            className={`pc-mobile-nav-tab pc-mobile-nav-more-btn${docsMenuOpen ? " is-open" : ""}`}
            aria-haspopup="menu"
            aria-expanded={docsMenuOpen}
            aria-controls="pc-docs-menu-mobile"
            aria-label={docsMenuOpen ? "ปิดเมนูเอกสาร" : "เปิดเมนูเอกสาร"}
            onClick={() => {
              setMobileNavHidden(false);
              setDocsMenuOpen((open) => !open);
              setAccountMenuOpen(false);
            }}
          >
            <span className="pc-mobile-nav-icon">
              {docsMenuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            </span>
          </button>
          {docsMenuOpen ? (
            <div
              className="pc-docs-menu pc-docs-menu-up"
              id="pc-docs-menu-mobile"
              role="menu"
              aria-label="เอกสารและดาวน์โหลด"
            >
              {renderDocumentPopoverItems()}
            </div>
          ) : null}
        </div>
      </div>
    </nav>
  );

  return (
    <>
      <header className="pc-header">
        <div className="pc-header-inner">
          <a
            className="pc-brand"
            href="/"
            aria-label="OCEC Portal หน้าแรก"
            onClick={(event) => {
              event.preventDefault();
              navItems[0].onClick();
            }}
          >
            <BrandMark />
            <span className="pc-brand-divider" aria-hidden="true" />
            <span className="pc-brand-secondary">Portal</span>
          </a>

          <nav className="pc-desktop-nav" aria-label="เมนูหน้าเว็บ" ref={desktopNavRef}>
            {navItems.map((item, index) => (
              <button
                key={item.key}
                ref={(el) => { desktopNavRefs.current[index] = el; }}
                className="pc-nav-item"
                type="button"
                aria-current={activeTabIndex === index ? "page" : undefined}
                onClick={item.onClick}
              >
                {item.label}
              </button>
            ))}
            <div className="pc-nav-dropdown" ref={desktopDocsRef}>
              <button
                type="button"
                className={`pc-nav-item pc-nav-dropdown-trigger${docsMenuOpen ? " is-open" : ""}`}
                aria-haspopup="menu"
                aria-expanded={docsMenuOpen}
                aria-controls="pc-docs-menu-desktop"
                onClick={() => {
                  setDocsMenuOpen((open) => !open);
                  setAccountMenuOpen(false);
                }}
              >
                <span>เอกสาร</span>
                <ChevronDown size={15} className={`pc-nav-chevron${docsMenuOpen ? " is-open" : ""}`} aria-hidden="true" />
              </button>
              {docsMenuOpen ? (
                <div className="pc-docs-menu" id="pc-docs-menu-desktop" role="menu" aria-label="เอกสารและดาวน์โหลด">
                  {renderDocumentPopoverItems()}
                </div>
              ) : null}
            </div>
            <span
              className="pc-desktop-nav-indicator"
              aria-hidden="true"
              style={{
                opacity: desktopIndicator.visible ? 1 : 0,
                transform: `translate3d(${desktopIndicator.left}px, 0, 0)`,
                width: `${desktopIndicator.width}px`,
              }}
            />
          </nav>

          <div className="pc-header-actions" ref={accountRootRef}>
            {backendEnabled && !authChecked ? (
              <HeaderAuthSkeleton />
            ) : authProfile ? (
              <>
                <button
                  className="pc-account-trigger"
                  type="button"
                  aria-haspopup="true"
                  aria-expanded={accountMenuOpen}
                  aria-controls="account-menu-panel"
                  aria-label={`บัญชีผู้ใช้ ${authProfile.name} ${authProfile.email}`}
                  onClick={() => {
                    setAccountMenuOpen((open) => !open);
                    setDocsMenuOpen(false);
                  }}
                >
                  <ProfileAvatar className="pc-account-avatar" src={authProfile.picture} alt={`รูปโปรไฟล์ ${authProfile.name}`} />
                  <span className="pc-account-copy">
                    <strong>{authProfile.name}</strong>
                    <small>{authProfile.email}</small>
                  </span>
                  <Icon name="chevron" size={14} className="pc-account-chevron" />
                </button>
                {accountMenuOpen ? (
                  <div className="pc-account-menu" id="account-menu-panel" aria-label="เมนูบัญชีผู้ใช้">
                    <div className="pc-account-menu-head">
                      <ProfileAvatar className="pc-account-avatar" src={authProfile.picture} alt="" />
                      <span className="pc-account-menu-identity">
                        <strong>{authProfile.name}</strong>
                        <small>{authProfile.email}</small>
                      </span>
                    </div>
                    <button
                      className="pc-account-menu-item"
                      type="button"
                      onClick={() => {
                        setPersona?.("candidate");
                        navigate("applications");
                        setAccountMenuOpen(false);
                      }}
                    >
                      <Icon name="file" size={15} />
                      <span>ใบสมัครของฉัน</span>
                    </button>
                    <button
                      className="pc-account-menu-item pc-account-menu-danger"
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        onSignOut();
                      }}
                    >
                      <Icon name="close" size={15} />
                      <span>ออกจากระบบ</span>
                    </button>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <button
                  className="pc-login-btn"
                  type="button"
                  onClick={openLoginDialog}
                >
                  <Icon name="user" size={15} />
                  <span>เข้าสู่ระบบ</span>
                </button>
                <button
                  className="pc-icon-btn pc-compact-user-btn"
                  type="button"
                  aria-label="เข้าสู่ระบบ"
                  onClick={openLoginDialog}
                >
                  <Icon name="user" size={19} />
                </button>
              </>
            )}

            <button
              className="pc-icon-btn pc-tablet-menu-btn"
              type="button"
              aria-label={tabletMenuOpen ? "ปิดเมนู" : "เปิดเมนู"}
              aria-expanded={tabletMenuOpen}
              aria-controls="pc-tablet-drawer"
              onClick={() => {
                setTabletMenuOpen((open) => !open);
                setAccountMenuOpen(false);
                setDocsMenuOpen(false);
              }}
            >
              <Icon name={tabletMenuOpen ? "close" : "menu"} size={20} />
            </button>
          </div>
        </div>

        <div
          id="pc-tablet-drawer"
          className={`pc-tablet-drawer${tabletMenuOpen ? " is-open" : ""}`}
          aria-hidden={!tabletMenuOpen}
        >
          <div className="pc-tablet-drawer-inner">
            <nav className="pc-tablet-nav" aria-label="เมนูแท็บเล็ต">
              {navItems.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  className={`pc-tablet-nav-link${activeTabIndex === index ? " is-active" : ""}`}
                  aria-current={activeTabIndex === index ? "page" : undefined}
                  tabIndex={tabletMenuOpen ? 0 : -1}
                  onClick={() => {
                    setTabletMenuOpen(false);
                    item.onClick();
                  }}
                >
                  <span className="pc-tablet-nav-link-main">
                    <Icon name={item.icon} size={17} />
                    <span>{item.label}</span>
                  </span>
                  <Icon name="chevron" size={14} />
                </button>
              ))}
              <div className="pc-tablet-nav-divider" role="separator" />
              <p className="pc-tablet-nav-section-label">เอกสารและดาวน์โหลด</p>
              {EXTERNAL_DOCUMENT_LINKS.map((item) => (
                item.href ? (
                  <a
                    key={item.key}
                    className="pc-tablet-nav-link"
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={tabletMenuOpen ? 0 : -1}
                    onClick={() => setTabletMenuOpen(false)}
                  >
                    <span className="pc-tablet-nav-link-main">
                      <Icon name={item.icon} size={17} />
                      <span>{item.label}</span>
                    </span>
                    <ExternalLink size={15} className="pc-docs-external-icon" aria-hidden="true" />
                  </a>
                ) : (
                  <button
                    key={item.key}
                    type="button"
                    className="pc-tablet-nav-link"
                    tabIndex={tabletMenuOpen ? 0 : -1}
                    onClick={(event) => event.preventDefault()}
                  >
                    <span className="pc-tablet-nav-link-main">
                      <Icon name={item.icon} size={17} />
                      <span>{item.label}</span>
                    </span>
                    <ExternalLink size={15} className="pc-docs-external-icon" aria-hidden="true" />
                  </button>
                )
              ))}
            </nav>
          </div>
        </div>
      </header>

      {typeof document !== "undefined" ? createPortal(mobileBottomNav, document.body) : mobileBottomNav}

      {loginDialogOpen ? (
        <AuthDialog
          requiresRegistrationLogin={requiresRegistrationLogin}
          backendEnabled={backendEnabled}
          demoSignIn={demoSignIn}
          dialogRef={dialogRef}
          onKeyDown={keepFocusInsideDialog}
          onDismiss={dismissLoginDialog}
          onBackdropMouseDown={(event) => {
            if (!requiresRegistrationLogin && event.target === event.currentTarget) setLoginDialogOpen(false);
          }}
          onGoogleSignIn={() => {
            onSignIn(demoProfile);
            setLoginDialogOpen(false);
          }}
        />
      ) : null}
    </>
  );
}
