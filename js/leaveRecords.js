// Pure helpers: stored ISO dates remain unchanged; display formatting is separate.
export const RECORD_PAGE_SIZE = 12;

export function recordYear(date) {
    return String(date || "").match(/^(\d{4})-/)?.[1] || "";
}

export function averageGapDays(dates) {
    const days = dates.map(date => Date.parse(String(date).slice(0, 10) + "T00:00:00Z"))
        .filter(Number.isFinite).sort((a, b) => a - b);
    if (days.length < 2) return null;
    return Math.round((days[days.length - 1] - days[0]) / 86400000 / (days.length - 1));
}

export function maintenanceStatus(record) {
    return record.status === "completed" ? "completed" : "ongoing";
}

export function maintenanceStatusPatch(completed, now = new Date().toISOString()) {
    return { status: completed ? "completed" : "ongoing", completedAt: completed ? now : null };
}

export const MAINTENANCE_NEAR_KM = 500;
export const MAINTENANCE_NEAR_DAYS = 14;
const DAY_MS = 86400000;
const MAINTENANCE_STATE_RANK = { late: 0, near: 1, ok: 2, unknown: 3 };

function finiteNumber(value) {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function utcDay(value) {
    const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isFinite(time) ? time : null;
}

export function maintenanceNextDueDate(date, intervalDays) {
    const start = utcDay(date);
    const days = finiteNumber(intervalDays);
    if (start === null || days === null || days < 0) return null;
    const due = new Date(start);
    due.setUTCDate(due.getUTCDate() + days);
    return due.toISOString().slice(0, 10);
}

export function maintenanceDueState(record, currentOdometer, today) {
    const nextOdometer = finiteNumber(record.nextOdometer);
    const current = finiteNumber(currentOdometer);
    const dueDay = utcDay(record.nextDueDate);
    const todayDay = utcDay(today);
    const hasDistance = nextOdometer !== null;
    const hasTime = dueDay !== null;
    const remainingKm = hasDistance && current !== null ? nextOdometer - current : null;
    const remainingDays = hasTime && todayDay !== null ? Math.round((dueDay - todayDay) / DAY_MS) : null;
    const remaining = [remainingKm, remainingDays].filter(value => value !== null);
    let status = "unknown";
    const nearDistance = remainingKm !== null && remainingKm <= MAINTENANCE_NEAR_KM;
    const nearTime = remainingDays !== null && remainingDays <= MAINTENANCE_NEAR_DAYS;
    if (remaining.some(value => value < 0)) status = "late";
    else if (nearDistance || nearTime) status = "near";
    else if ((hasDistance && remainingKm === null) || (hasTime && remainingDays === null)) status = "unknown";
    else if (remaining.length) status = "ok";
    const ratios = [];
    if (remainingKm !== null) ratios.push(remainingKm / MAINTENANCE_NEAR_KM);
    if (remainingDays !== null) ratios.push(remainingDays / MAINTENANCE_NEAR_DAYS);
    return {
        status,
        hasDistance,
        hasTime,
        remainingKm,
        remainingDays,
        score: ratios.length ? Math.min(...ratios) : Number.POSITIVE_INFINITY
    };
}

export function sortMaintenanceByDue(records, currentOdometer, today) {
    return records.map((record, index) => ({ record, index, due: maintenanceDueState(record, currentOdometer, today) }))
        .sort((a, b) => MAINTENANCE_STATE_RANK[a.due.status] - MAINTENANCE_STATE_RANK[b.due.status]
            || a.due.score - b.due.score || a.index - b.index)
        .map(item => item.record);
}

export function pageRecords(records, page) {
    const pages = Math.max(1, Math.ceil(records.length / RECORD_PAGE_SIZE));
    const current = Math.max(1, Math.min(page, pages));
    return { current, pages, rows: records.slice((current - 1) * RECORD_PAGE_SIZE, current * RECORD_PAGE_SIZE) };
}

export function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}