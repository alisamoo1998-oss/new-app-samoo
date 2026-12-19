import { fmtDate } from "./dateFormat.js";
import {
    maintenanceStatus,
    maintenanceStatusPatch,
    maintenanceDueState,
    maintenanceNextDueDate,
    sortMaintenanceByDue,
    pageRecords,
    escapeHtml
} from "./leaveRecords.js";
import { db, collection, addDoc, onSnapshot, doc, updateDoc, setDoc, deleteDoc, query, orderBy } from "./firebase-config.js";

const maintenanceCollection = collection(db, "vehicle_maintenance");
const odometerDocument = doc(db, "vehicle_settings", "current");
let records = [];
let view = "ongoing";
let currentPage = 1;
let saving = false;
let savingOdometer = false;
let currentOdometer = null;
let odometerUpdatedAt = null;
const updating = new Set();
const stateLabels = { late: "متأخر", near: "قريب", ok: "سليم", unknown: "غير محدد" };
const stateIcons = { late: "fa-triangle-exclamation", near: "fa-clock", ok: "fa-circle-check", unknown: "fa-circle-question" };

function todayISO() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

window.toggleMaintenanceForm = () => document.getElementById("addMaintenanceSection").classList.toggle("show");
window.selectMaintenanceView = status => { view = status; currentPage = 1; renderMaintenance(); };
window.changeMaintenancePage = step => { currentPage += step; renderMaintenance(); };

function renderOdometer() {
    const input = document.getElementById("currentOdometerInput");
    if (document.activeElement !== input) input.value = currentOdometer ?? "";
    document.getElementById("odometerUpdatedLabel").textContent = odometerUpdatedAt
        ? `آخر تحديث: ${fmtDate(odometerUpdatedAt)}`
        : "لم تسجل قراءة بعد";
    document.getElementById("odometerSave").disabled = savingOdometer;
}

window.saveCurrentOdometer = async () => {
    if (savingOdometer) return;
    const input = document.getElementById("currentOdometerInput");
    const value = input.value === "" ? null : Number(input.value);
    if (value === null || !Number.isFinite(value) || value < 0) {
        alert("الرجاء إدخال قراءة عداد صحيحة، رقمًا موجبًا أو صفرًا");
        return;
    }
    savingOdometer = true;
    renderOdometer();
    try {
        await setDoc(odometerDocument, {
            currentOdometer: value,
            odometerUpdatedAt: new Date().toISOString()
        }, { merge: true });
    } catch {
        alert("تعذر تحديث العداد، حاول مرة أخرى. لم يتم مسح القراءة المدخلة.");
    } finally {
        savingOdometer = false;
        renderOdometer();
    }
};

window.saveMaintenance = async () => {
    if (saving) return;
    const date = document.getElementById("maintDate").value;
    const maintenanceType = document.getElementById("maintType").value.trim();
    const numberValue = id => { const value = document.getElementById(id).value; return value === "" ? null : Number(value); };
    const odometer = numberValue("maintOdometer");
    const nextInterval = numberValue("maintInterval");
    const nextIntervalDays = numberValue("maintIntervalDays");
    if (!date || !maintenanceType) { alert("الرجاء ملء التاريخ ونوع الصيانة"); return; }
    if ([odometer, nextInterval, nextIntervalDays].some(v => v !== null && (!Number.isFinite(v) || v < 0))) {
        alert("العداد والفواصل يجب أن تكون أرقامًا موجبة أو صفرًا"); return;
    }
    if (nextIntervalDays !== null && (!Number.isInteger(nextIntervalDays) || nextIntervalDays < 1)) {
        alert("فاصل المدة يجب أن يكون عددًا صحيحًا من الأيام، أكبر من صفر"); return;
    }
    saving = true;
    const button = document.getElementById("maintSave");
    button.disabled = true;
    try {
        await addDoc(maintenanceCollection, {
            date, maintenanceType, odometer, nextInterval, nextIntervalDays,
            nextOdometer: odometer !== null && nextInterval !== null ? odometer + nextInterval : null,
            nextDueDate: maintenanceNextDueDate(date, nextIntervalDays),
            partName: document.getElementById("maintPart").value.trim(),
            notes: document.getElementById("maintNotes").value.trim(),
            oilType: document.getElementById("maintOilType").value.trim(),
            oilQuantity: document.getElementById("maintOilQty").value.trim(),
            filterChanged: document.getElementById("maintFilter").checked,
            status: "ongoing", createdAt: new Date().toISOString()
        });
        ["maintDate", "maintType", "maintOdometer", "maintInterval", "maintIntervalDays", "maintPart", "maintNotes", "maintOilType", "maintOilQty"].forEach(id => document.getElementById(id).value = "");
        document.getElementById("maintFilter").checked = false;
        document.getElementById("maintOilDetails").open = false;
        document.getElementById("addMaintenanceSection").classList.remove("show");
        view = "ongoing"; currentPage = 1; renderMaintenance();
    } catch { alert("تعذر حفظ الصيانة، حاول مرة أخرى. لم يتم مسح الحقول."); }
    finally { saving = false; button.disabled = false; }
};

window.setMaintenanceCompleted = async (id, completed) => {
    if (updating.has(id)) return;
    updating.add(id); renderMaintenance();
    try { await updateDoc(doc(db, "vehicle_maintenance", id), maintenanceStatusPatch(completed)); }
    catch { alert("تعذر تغيير الحالة. يرجى إعادة المحاولة."); }
    finally { updating.delete(id); renderMaintenance(); }
};
window.deleteMaintenance = async id => {
    if (!confirm("هل تريد حذف هذا السجل نهائيًا؟")) return;
    try { await deleteDoc(doc(db, "vehicle_maintenance", id)); }
    catch { alert("تعذر حذف السجل، يرجى إعادة المحاولة."); }
};

function maintenanceName(record) {
    return [record.partName, record.maintenanceType].filter(Boolean).join(" — ") || "صيانة";
}

function remainingParts(due) {
    const parts = [];
    if (due.hasDistance) {
        if (due.remainingKm === null) parts.push("حدّث العداد لحساب المسافة");
        else if (due.remainingKm < 0) parts.push(`تجاوز المسافة بـ ${Math.abs(due.remainingKm)} كم`);
        else parts.push(`متبقٍ ${due.remainingKm} كم`);
    }
    if (due.hasTime) {
        if (due.remainingDays === null) parts.push("تعذر حساب المدة");
        else if (due.remainingDays < 0) parts.push(`تجاوز الموعد بـ ${Math.abs(due.remainingDays)} يوم`);
        else parts.push(`متبقٍ ${due.remainingDays} يوم`);
    }
    if (!due.hasDistance && !due.hasTime) parts.push("أضف فاصل مسافة أو مدة لحساب الاستحقاق");
    return parts;
}

function buildCard(m) {
    const completed = maintenanceStatus(m) === "completed";
    const due = completed ? null : maintenanceDueState(m, currentOdometer, todayISO());
    const details = [
        m.odometer != null ? `عداد التغيير: ${escapeHtml(m.odometer)} كم` : "",
        m.nextOdometer != null ? `عداد الاستحقاق: ${escapeHtml(m.nextOdometer)} كم` : "",
        m.nextDueDate ? `تاريخ الاستحقاق: ${fmtDate(m.nextDueDate)}` : "",
        m.nextInterval != null ? `فاصل المسافة: ${escapeHtml(m.nextInterval)} كم` : "",
        m.nextIntervalDays != null ? `فاصل المدة: ${escapeHtml(m.nextIntervalDays)} يوم` : "",
        m.oilType ? `الزيت: ${escapeHtml(m.oilType)}` : "",
        m.oilQuantity ? `كمية الزيت: ${escapeHtml(m.oilQuantity)}` : "",
        m.filterChanged ? "تم تغيير الفلتر" : ""
    ].filter(Boolean);
    const dueBlock = due ? `<div class="maintenance-due"><span class="maintenance-state maintenance-state-${due.status}"><i class="fas ${stateIcons[due.status]}"></i> ${stateLabels[due.status]}</span><div class="maintenance-remaining">${remainingParts(due).map(part => `<span>${part}</span>`).join("")}</div></div>` : "";
    return `<article class="maintenance-record${due ? ` maintenance-${due.status}` : ""}">
        <div class="record-heading"><strong><i class="fas fa-wrench"></i> ${escapeHtml(m.maintenanceType)}</strong><time dir="ltr">${fmtDate(m.date)}</time></div>
        ${m.partName ? `<div class="record-note">${escapeHtml(m.partName)}</div>` : ""}
        ${details.length ? `<div class="maintenance-meta">${details.map(d => `<span>${d}</span>`).join("")}</div>` : ""}
        ${m.notes ? `<div class="record-note">${escapeHtml(m.notes)}</div>` : ""}
        ${dueBlock}
        <div class="maintenance-actions"><span class="maintenance-status">${completed ? "مكتمل" : "جارٍ"}${completed && m.completedAt ? ` · ${fmtDate(m.completedAt)}` : ""}</span>
        <button class="edit-btn" title="${completed ? "إعادة إلى الجاري" : "إكمال وأرشفة"}" onclick="setMaintenanceCompleted('${escapeHtml(m.id)}', ${!completed})" ${updating.has(m.id) ? "disabled" : ""}><i class="fas ${completed ? "fa-undo" : "fa-box-archive"}"></i> ${completed ? "استعادة" : "إكمال وأرشفة"}</button>
        <button class="delete-btn" title="حذف الصيانة" aria-label="حذف الصيانة" onclick="deleteMaintenance('${escapeHtml(m.id)}')"><i class="fas fa-trash"></i></button></div>
    </article>`;
}

function renderAlerts(ongoing) {
    const attention = sortMaintenanceByDue(ongoing, currentOdometer, todayISO())
        .map(record => ({ record, due: maintenanceDueState(record, currentOdometer, todayISO()) }))
        .filter(item => item.due.status === "late" || item.due.status === "near");
    const container = document.getElementById("maintenanceAlerts");
    if (!attention.length) { container.innerHTML = ""; return; }
    const lateCount = attention.filter(item => item.due.status === "late").length;
    const nearCount = attention.length - lateCount;
    container.innerHTML = `<div class="maintenance-alert${lateCount ? " is-late" : ""}" role="status" aria-label="تنبيهات استحقاق الصيانة">
        <div class="maintenance-alert-title"><i class="fas fa-bell"></i> تنبيه الصيانة: ${lateCount} متأخر و${nearCount} قريب</div>
        ${attention.slice(0, 3).map(({ record, due }) => `<div class="maintenance-alert-item"><strong>${escapeHtml(maintenanceName(record))}</strong><span>${stateLabels[due.status]} · ${remainingParts(due).join(" · ")}</span></div>`).join("")}
        ${attention.length > 3 ? `<div class="maintenance-alert-more">وهناك ${attention.length - 3} استحقاقات أخرى تحتاج إلى انتباهك.</div>` : ""}
    </div>`;
}

function renderMaintenance() {
    renderOdometer();
    for (const status of ["ongoing", "completed"]) {
        const button = document.getElementById(`maintView-${status}`);
        button.classList.toggle("active", view === status);
        button.setAttribute("aria-pressed", String(view === status));
        document.getElementById(`maintCount-${status}`).textContent = records.filter(r => maintenanceStatus(r) === status).length;
    }
    const ongoing = records.filter(r => maintenanceStatus(r) === "ongoing");
    renderAlerts(ongoing);
    const filtered = view === "ongoing"
        ? sortMaintenanceByDue(ongoing, currentOdometer, todayISO())
        : records.filter(r => maintenanceStatus(r) === "completed");
    const result = pageRecords(filtered, currentPage);
    currentPage = result.current;
    document.getElementById("maintenanceList").innerHTML = result.rows.map(buildCard).join("") || `<div class="loading"><i class="fas fa-${view === "completed" ? "box-archive" : "wrench"}"></i> ${view === "completed" ? "لا توجد صيانة مكتملة في الأرشيف" : "لا توجد صيانة جارية"}</div>`;
    document.getElementById("maintenancePagination").innerHTML = result.pages > 1 ? `<button class="record-action" title="السابق" aria-label="السابق" onclick="changeMaintenancePage(-1)" ${currentPage === 1 ? "disabled" : ""}><i class="fas fa-chevron-right"></i></button><span>${currentPage} / ${result.pages}</span><button class="record-action" title="التالي" aria-label="التالي" onclick="changeMaintenancePage(1)" ${currentPage === result.pages ? "disabled" : ""}><i class="fas fa-chevron-left"></i></button>` : "";
}

onSnapshot(odometerDocument, snapshot => {
    const data = snapshot.data() || {};
    const value = data.currentOdometer;
    currentOdometer = value !== null && value !== undefined && Number.isFinite(Number(value)) ? Number(value) : null;
    odometerUpdatedAt = data.odometerUpdatedAt || null;
    renderMaintenance();
}, () => {
    document.getElementById("odometerUpdatedLabel").textContent = "تعذر تحميل قراءة العداد";
});

onSnapshot(query(maintenanceCollection, orderBy("date", "desc")), snapshot => {
    records = snapshot.docs.map(s => ({ ...s.data(), id: s.id })); renderMaintenance();
}, () => { document.getElementById("maintenanceList").innerHTML = '<div class="loading">تعذر تحميل الصيانة، يرجى إعادة المحاولة.</div>'; });
