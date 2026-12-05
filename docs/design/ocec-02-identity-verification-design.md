# OCEC-02 Design — Identity Verification for Profile Editing & School Final Claim

Status: **Design Ready — Awaiting Process Owner Confirmation on School Representation Policy (`BR-OPEN-01`)**  
Date: 24 November 2026  
Related Review Items: `OCEC-02` (P0), `OCEC-12` (P1), `OCEC-21` (P2)

---

## 1. Problem Statement & Attack Surface

Currently, unauthenticated public routes rely on **English full name + last 4 digits of contact phone** (`candidateName` + `phoneLast4`):

| Current Route | Current Proof | Impact |
| --- | --- | --- |
| `POST /api/public/applications/edit-access` | English name + phone last 4 | Discloses full PII (`contactEmail`, full `contactPhone`, home `address`) |
| `PATCH /api/public/applications/:id/profile` | English name + phone last 4 | Allows mutating profile fields **including `contactEmail` and `contactPhone`** (account takeover of contact channel) |
| `POST /api/public/final-eligibility/verify` | English name + round + phone last 4 | Issues `ocec_final_verification` grant that binds to any Google account via OAuth |
| Rate limiter (`server/index.js`) | Per-process in-memory `Map` + `trustProxy: true` | Bypassable via `X-Forwarded-For` spoofing if edge proxy isn't stripped, and does not coordinate across replicas |

A 4-digit phone suffix has only 10,000 combinations (and far fewer when a school coordinator enters a shared school/teacher phone across dozens of students). Anyone who knows a student's published name and school phone number can read private contact details, alter email/phone, or claim the student's Final seat under a rogue Google account.

---

## 2. Process Owner Decisions Required Before Implementation (`BR-OPEN-01`)

Before coding the school representation flow, the Process Owner must confirm:

1. **When a school batch uses a shared phone number or shared email across multiple students, who is authorized to edit a student's profile or initiate a Final claim?**
   - **Option A (Recommended — Coordinator-Delegated + Student Channel Verification):**
     - The signed-in **School Coordinator** (owner of `school_batch_id`) can always edit approved student profiles before the edit deadline from "ใบสมัครของฉัน", and can generate a **single-use, student-scoped claim/edit invite link** (or trigger an email verification code) for an individual student.
     - If a student has a **distinct personal `contact_email`** on the application, the student can self-verify via a short-lived **6-digit OTP / magic link sent to that existing `contact_email`** (never revealing the full email on the lookup form; show masked hint like `s***@school.ac.th` only if explicitly approved, or generic "หากข้อมูลตรงกัน ระบบได้ส่งรหัสยืนยันไปยังอีเมลที่ลงทะเบียนแล้ว").
     - If the `contact_email` is shared across multiple students in the batch (e.g., coordinator email), **only the signed-in coordinator** can edit or issue a student-specific Final claim invite link — anonymous self-lookup is blocked to prevent cross-student access.
   - **Option B (Coordinator-Only for School Applications):**
     - All profile edits and Final handoffs for `source='school'` applications go through the signed-in coordinator's Google account (coordinator clicks "ส่งลิงก์ยืนยันสิทธิ์ Final ให้นักเรียน" or enters the student's Google email to pre-bind).
   - **Option C (Student Email + DOB + Coordinator Approval):**
     - Student verifies via OTP to registered `contact_email` + exact Date of Birth; shared emails automatically fall back to coordinator delegation.

2. **Public Profile Edit vs. Account-First Policy:**
   - Should `source='self'` applications require signing in with the owning Google account (`owner_user_id`) instead of allowing public edit access without login?
   - **Recommendation:** Yes — `self` and `final` applications already have a verified `owner_user_id`. Public unauthenticated profile edit should be retired for `self`/`final` apps (redirect to Google sign-in), and only supported via verified short-lived channel grant or coordinator delegation for `school` / `guest` applications.

3. **Changing `contact_email` or `contact_phone`:**
   - Should changing `contact_email` or `contact_phone` require step-up re-verification (e.g., fresh OTP or re-authentication) and send a security alert to the **previous** email address?
   - **Recommendation:** Yes — mandatory step-up check + notification email to old `contact_email` via outbox.

---

## 3. Target Security Architecture

### 3.1 Authorization Matrix (Coordinated with OCEC-01 & OCEC-12)

| Principal | Read Full PII | Edit Profile (Approved & Before Deadline) | Change Contact Email/Phone | Claim Final / Final X |
| --- | --- | --- | --- | --- |
| Signed-in Owner (`owner_user_id`) | Own apps (`self`, `final`) | Yes | Yes (with alert to old email) | Yes (Heat `self` -> Final; Final `final`/`self` -> Final X) |
| Signed-in Coordinator (`school_batch.coordinator_user_id`) | Students in own batch | Yes | Yes (logged + alert) | Cannot claim student's Final seat directly; can issue scoped claim invite link to student |
| Verified Channel Grant (OTP / Coordinator Invite) | Only the single scoped application (masked unless grant active) | Only if `action = 'edit_profile'` | Requires fresh OTP on old channel + confirmation | Only if `action = 'claim_final'`, then binds to student's chosen Google account via OAuth PKCE |
| Anonymous (`name + phoneLast4`) | **Denied (403)** — only public status (`pending`/`confirmed`/`rejected`) remains public | **Denied (403)** | **Denied (403)** | **Denied (403)** |

### 3.2 Short-Lived Scoped Verification Grants & Challenges

Replace `final_verification_grants` phone-last-4 issuance with a unified challenge + grant model:

```sql
CREATE TABLE verification_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  action text NOT NULL CHECK (action IN ('edit_profile', 'claim_final', 'change_contact')),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  final_invitation_id uuid REFERENCES final_invitations(id) ON DELETE CASCADE,
  delivery_channel text NOT NULL CHECK (delivery_channel IN ('email_otp', 'coordinator_invite')),
  delivery_target_hash text NOT NULL,
  code_hash text NOT NULL,              -- SHA-256(pepper || otp_or_token)
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  issued_by_user_id uuid REFERENCES users(id), -- set for coordinator_invite
  expires_at timestamptz NOT NULL,      -- 10 minutes for OTP, 24-72h for coordinator_invite
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scoped_action_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,      -- HttpOnly, SameSite=Lax, Secure cookie
  action text NOT NULL CHECK (action IN ('edit_profile', 'claim_final')),
  application_id uuid NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  final_invitation_id uuid REFERENCES final_invitations(id) ON DELETE CASCADE,
  bound_user_id uuid REFERENCES users(id),
  challenge_id uuid NOT NULL REFERENCES verification_challenges(id),
  expires_at timestamptz NOT NULL,      -- 10-15 minutes
  consumed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

**Security invariants:**
- **No PII before verification:** Lookup responses never return `contactEmail`, full `contactPhone`, or `address`. Challenge request always returns a generic `202 Accepted` message ("หากพบข้อมูลที่ตรงกัน ระบบได้ส่งรหัสยืนยันแล้ว") to prevent account enumeration.
- **Ambiguous / duplicate match lock:** If `(candidateName, roundId)` matches > 1 eligible applicant OR if the target email is shared across multiple active applications in a school batch, self-service OTP is refused generically and directs the user to contact their school coordinator (who uses the authenticated coordinator invite flow).
- **Single-use & strict binding:** A `scoped_action_grants` row is bound to exact `(action, application_id, final_invitation_id)` and marked `consumed_at = now()` inside the `PATCH /profile` or Final `POST /submit` transaction. Replays return `403`.
- **Contact-change guard:** Changing `contactEmail` or `contactPhone` via `edit_profile` grant requires a fresh `change_contact` challenge or signed-in session re-check, and queues a notification email to the previous `contact_email`.

### 3.3 Distributed Rate Limiting & Trusted Proxy Boundary

1. **Shared Rate Limiter (PostgreSQL-backed):**
   - Replace in-memory `publicLookupAttempts = new Map()` in `server/index.js` with a PostgreSQL-backed counter table `rate_limit_buckets(bucket_key text PRIMARY KEY, hits integer NOT NULL, reset_at timestamptz NOT NULL)` updated atomically via `INSERT ... ON CONFLICT (bucket_key) DO UPDATE ... RETURNING hits, reset_at`.
   - Enforce composite keys:
     - Per-IP limit (e.g., 20 requests / 15 min for verification endpoints)
     - Per-IP + normalized target identity hash (e.g., 5 requests / 15 min)
     - Per-application global limit across all IPs (e.g., 10 OTP sends / hour) to defeat distributed brute-force / email bombing.
2. **Trusted Proxy Configuration:**
   - Replace `trustProxy: true` in `server/index.js` with an explicit configuration driven by `TRUST_PROXY_HOPS` (default `1` on Railway behind a single edge proxy; `false` when directly exposed in local dev) or explicit CIDR list, verified on staging so spoofed `X-Forwarded-For` headers cannot reset rate-limit keys.

---

## 4. Proposed API Changes

| Endpoint | Change |
| --- | --- |
| `POST /api/public/applications/edit-access` | Deprecated/replaced by `POST /api/public/verification/request` (`action: 'edit_profile'`) + `POST /api/public/verification/confirm` -> sets HttpOnly `ocec_edit_grant` cookie; `GET /api/public/applications/edit-session` reads scoped application ONLY with valid grant cookie. |
| `PATCH /api/public/applications/:id/profile` | Requires valid `ocec_edit_grant` cookie bound to `:id` (rejects raw `candidateName + phoneLast4` with 403). Step-up required if `contactEmail` or `contactPhone` changes. |
| `POST /api/public/final-eligibility/verify` | Replaced by `POST /api/public/verification/request` (`action: 'claim_final'`) + `POST /api/public/verification/confirm` -> sets `ocec_final_verification` grant bound to exact `final_invitation_id`, then binds to Google user in OAuth callback (unchanged PKCE/nonce binding). |
| `POST /api/school/applications/:id/delegation-invite` | New authenticated coordinator endpoint (`requireUser` + batch ownership check) generating a single-use invite link for `edit_profile` or `claim_final` when school shares contact channels. |

---

## 5. Acceptance Test Matrix (To Execute Once `BR-OPEN-01` Is Signed Off)

- [ ] Name + phone last 4 alone **cannot** read PII (`contactEmail`, `contactPhone`, `address`), edit profile, or claim Final (`403`).
- [ ] Signed-in owner (`self` / `final`) edits own approved profile before deadline without OTP; another user receives `403`.
- [ ] Signed-in school coordinator edits student in own batch and issues scoped Final invite; coordinator from a different school receives `403`.
- [ ] Expired OTP/grant, wrong OTP (after `max_attempts`), replayed grant, and wrong-action grant (`edit_profile` token used on `claim_final`) all return `403`.
- [ ] Duplicate candidate name or shared-contact school batch refuses unauthenticated self-verification cleanly without leaking PII.
- [ ] Changing `contactEmail` or `contactPhone` triggers step-up verification and queues a security alert to the previous email.
- [ ] Distributed rate limit enforces limits across two Fastify instances sharing PostgreSQL and ignores spoofed `X-Forwarded-For` beyond configured proxy hop count.
