"""Parse the seminar-leave bitable and the attendance approvals into rows."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

FIELD_LEAVER = "请假人"
FIELD_REASON = "请假原因"
FIELD_WEEK = "_Week"


def _person_name(value: Any) -> str:
    if isinstance(value, list):
        names = []
        for item in value:
            if isinstance(item, dict) and item.get("name"):
                names.append(str(item["name"]).strip())
            elif item:
                names.append(str(item).strip())
        return ", ".join(name for name in names if name)
    if isinstance(value, dict):
        return str(value.get("name") or "").strip()
    return str(value or "").strip()


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts = []
        for item in value:
            if isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]).strip())
            elif item:
                parts.append(str(item).strip())
        return " ".join(part for part in parts if part)
    return str(value).strip()


def leave_rows(records: List[Dict[str, Any]], *, week: int) -> List[Dict[str, Any]]:
    """One row per leave request in the given week."""
    rows: List[Dict[str, Any]] = []
    for record in records:
        fields = record.get("fields") or {}
        raw_week = fields.get(FIELD_WEEK)
        if raw_week is not None:
            try:
                if int(str(raw_week).strip()) != week:
                    continue
            except ValueError:
                continue
        name = _person_name(fields.get(FIELD_LEAVER))
        if not name:
            continue
        rows.append(
            {
                "member_name": name,
                "reason": _text(fields.get(FIELD_REASON)) or None,
            }
        )
    logger.info("Week %d has %d seminar leaves", week, len(rows))
    return rows


def _parse_moment(value: Any) -> Optional[datetime]:
    text = str(value or "").strip()
    if not text:
        return None
    for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(text, pattern)
        except ValueError:
            continue
    return None


def _leave_type(leave: Dict[str, Any]) -> str:
    """The Chinese name of the leave type, e.g. 事假."""
    names = leave.get("i18n_names")
    if isinstance(names, dict):
        return str(names.get("ch") or "").strip()
    return ""


def approval_leave_rows(
    approvals: List[Dict[str, Any]],
    *,
    id_to_name: Dict[str, str],
    window_from: datetime,
    window_to: datetime,
) -> List[Dict[str, Any]]:
    """One row per member whose approved leave overlaps the seminar window.

    Feishu answers with one entry per member per effect date, each carrying the
    leave intervals of that date. An interval only excuses the seminar when it
    actually overlaps the window: a morning-only leave on the seminar day says
    nothing about the evening session.
    """
    rows: List[Dict[str, Any]] = []
    seen: set[str] = set()
    unmapped = 0
    for approval in approvals:
        user_id = str(approval.get("user_id") or "")
        name = id_to_name.get(user_id) or ""
        if not name:
            unmapped += 1
            continue
        for leave in approval.get("leaves") or []:
            start = _parse_moment(leave.get("start_time"))
            end = _parse_moment(leave.get("end_time"))
            if start is None or end is None:
                continue
            if start >= window_to or end <= window_from:
                continue
            if name in seen:
                continue
            seen.add(name)
            leave_type = _leave_type(leave)
            reason = str(leave.get("reason") or "").strip()
            if leave_type and reason:
                detail: Optional[str] = f"{leave_type} · {reason}"
            else:
                detail = leave_type or reason or None
            rows.append({"member_name": name, "reason": detail})
    if unmapped:
        logger.info("Skipped %d approvals without a known member", unmapped)
    logger.info("Found %d seminar leaves in the attendance approvals", len(rows))
    return rows
