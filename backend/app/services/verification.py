"""
AI-Assisted Verification & Eligibility Engine (Phase 2 / Admin Portal Backend).

Safety & Policy Rule:
  - Performs OCR/field completeness simulation + deterministic registry/eligibility rule checks.
  - NEVER approves purely because an AI confidence score is high.
  - Unverified external checks or missing/mismatched fields ALWAYS route to `needs_review` or `failed`.
"""
from __future__ import annotations

from datetime import date
from typing import Any


def _parse_iso_date(raw: Any) -> date | None:
    if not raw or not isinstance(raw, str):
        return None
    try:
        return date.fromisoformat(raw.strip()[:10])
    except ValueError:
        return None


def evaluate_application_verification(
    subject_type: str,
    fields: dict[str, Any],
    existing_registrations: set[str] | None = None,
) -> dict[str, Any]:
    existing_regs = {r.upper() for r in (existing_registrations or set()) if r}
    checks: list[dict[str, Any]] = []
    today = date.today()

    if subject_type == "hospital":
        name = str(fields.get("hospital_name") or fields.get("name") or "").strip()
        reg_no = str(fields.get("registration_number") or "").strip().upper()
        address = str(fields.get("address") or "").strip()
        authority = str(fields.get("issuing_authority") or "").strip()
        rep = str(fields.get("admin_full_name") or fields.get("authorized_representative") or "").strip()
        cert_ref = str(fields.get("certificate_doc_ref") or "").strip()
        has_cert = bool(fields.get("certificate_uploaded", False)) or len(cert_ref) >= 3
        official_source_match = bool(fields.get("official_registry_verified", False))
        ed_beds = fields.get("emergency_beds")

        checks.append({"key": "hospital_identity", "label": "Hospital identity & address", "passed": len(name) >= 3 and len(address) >= 5, "detail": "Name and physical address complete" if name and address else "Incomplete hospital details"})
        checks.append({"key": "registration_format", "label": "Registration number & issuing authority", "passed": len(reg_no) >= 4 and len(authority) >= 2, "detail": f"{reg_no} ({authority or 'Authority unspecified'})" if reg_no else "Missing registration number or authority"})
        checks.append({"key": "duplicate_check", "label": "Duplicate registration check", "passed": bool(reg_no) and reg_no not in existing_regs, "detail": "Unique registration" if reg_no not in existing_regs else "Duplicate registration detected"})
        checks.append({"key": "certificate_ocr", "label": "Supporting document & authorized admin", "passed": has_cert and len(rep) >= 2, "detail": "License doc reference & authorized administrator present" if has_cert and rep else "Missing supporting certificate document or authorized administrator"})
        if ed_beds is not None:
            checks.append({"key": "ed_readiness_min", "label": "Emergency beds capacity check", "passed": int(ed_beds) >= 1, "detail": f"{int(ed_beds)} emergency beds declared"})
        checks.append({"key": "official_source", "label": "Official health registry verification", "passed": official_source_match, "detail": "Matched external registry adapter" if official_source_match else "No external official registry configured (human admin review required)"})

    elif subject_type in {"driver", "ambulance"}:
        full_name = str(fields.get("full_name") or "").strip()
        lic_no = str(fields.get("licence_number") or "").strip().upper()
        lic_exp = _parse_iso_date(fields.get("licence_expiry"))
        amb_reg = str(fields.get("ambulance_registration") or "").strip().upper()
        ins_exp = _parse_iso_date(fields.get("insurance_expiry"))
        fit_exp = _parse_iso_date(fields.get("fitness_expiry"))
        has_docs = bool(fields.get("documents_uploaded", False))
        official_match = bool(fields.get("official_rto_verified", False))

        checks.append({"key": "driver_identity", "label": "Driver identity & license number", "passed": len(full_name) >= 2 and len(lic_no) >= 6, "detail": lic_no or "Missing license number"})
        checks.append({"key": "licence_validity", "label": "Driving licence expiry", "passed": lic_exp is not None and lic_exp > today, "detail": f"Expires {lic_exp.isoformat()}" if lic_exp else "Missing or invalid license expiry"})
        checks.append({"key": "duplicate_ambulance", "label": "Duplicate vehicle registration check", "passed": bool(amb_reg) and amb_reg not in existing_regs, "detail": amb_reg if amb_reg not in existing_regs else "Duplicate ambulance registration"})
        checks.append({"key": "fitness_insurance", "label": "Vehicle fitness & insurance validity", "passed": (ins_exp is not None and ins_exp > today) and (fit_exp is not None and fit_exp > today), "detail": "Fitness & insurance valid" if (ins_exp and fit_exp and ins_exp > today and fit_exp > today) else "Expired or missing fitness/insurance dates"})
        checks.append({"key": "docs_ocr", "label": "Document OCR & completeness", "passed": has_docs, "detail": "Documents extracted" if has_docs else "Supporting documents missing"})
        checks.append({"key": "official_source", "label": "Official RTO / transport verification", "passed": official_match, "detail": "Verified against transport registry" if official_match else "External transport API unconfigured (human review required)"})

    else:
        total_items = int(fields.get("total_qty") or 0)
        checks.append({"key": "equipment_count", "label": "Equipment count check", "passed": total_items > 0, "detail": f"{total_items} units declared"})
        checks.append({"key": "inspection_record", "label": "Inspection record", "passed": bool(fields.get("inspection_verified", False)), "detail": "Inspection check"})

    passed_count = sum(1 for c in checks if c["passed"])
    confidence = round((passed_count / max(1, len(checks))) * 100.0, 2)

    hard_fail_keys = {"duplicate_check", "duplicate_ambulance", "licence_validity", "fitness_insurance", "ed_readiness_min"}
    has_hard_fail = any((c["key"] in hard_fail_keys and not c["passed"]) for c in checks)
    all_passed = all(c["passed"] for c in checks)

    if has_hard_fail:
        outcome = "failed"
    elif all_passed:
        outcome = "verified"
    else:
        # Even high confidence goes to needs_review when official verification source or docs are unconfirmed.
        outcome = "needs_review"

    return {
        "extracted_data": {k: v for k, v in fields.items()},
        "checks": checks,
        "ai_confidence": confidence,
        "outcome": outcome,
    }
