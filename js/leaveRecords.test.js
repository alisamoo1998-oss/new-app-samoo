import { test } from 'node:test';
import assert from 'node:assert/strict';
import { averageGapDays, maintenanceDueState, maintenanceNextDueDate, maintenanceStatus, maintenanceStatusPatch, pageRecords, recordYear, sortMaintenanceByDue } from './leaveRecords.js';

test('duty gaps use stored dates, including year boundaries', () => {
    assert.equal(averageGapDays(['2026-01-21', '2026-01-01', '2026-01-11']), 10);
    assert.equal(averageGapDays(['2025-12-31', '2026-01-02']), 2);
    assert.equal(averageGapDays(['2026-01-01']), null);
    assert.equal(recordYear('2026-10-19'), '2026');
});
test('completed maintenance is separate; existing unclassified records remain ongoing', () => {
    assert.equal(maintenanceStatus({ oilType: '5W30' }), 'ongoing');
    assert.equal(maintenanceStatus({ status: 'completed' }), 'completed');
});
test('archiving and restoring update status only, preserving all maintenance data', () => {
    const original = { date: '2026-10-19', maintenanceType: 'فرامل', oilType: '5W30', odometer: 50000 };
    const archived = { ...original, ...maintenanceStatusPatch(true, '2026-10-19T00:00:00Z') };
    assert.equal(archived.status, 'completed');
    assert.equal(archived.completedAt, '2026-10-19T00:00:00Z');
    const restored = { ...archived, ...maintenanceStatusPatch(false) };
    assert.equal(restored.status, 'ongoing');
    assert.equal(restored.completedAt, null);
    for (const key of Object.keys(original)) assert.equal(restored[key], original[key]);
});
test('pagination limits long records without losing entries', () => {
    const records = Array.from({length: 25}, (_, i) => i);
    assert.equal(pageRecords(records, 1).rows.length, 12);
    assert.deepEqual(pageRecords(records, 3).rows, [24]);
    assert.equal(pageRecords(records, 4).current, 3);
});
test('maintenance time due dates are calculated from the stored service date', () => {
    assert.equal(maintenanceNextDueDate('2026-01-01', 30), '2026-01-31');
    assert.equal(maintenanceNextDueDate('2026-01-01', null), null);
});
test('distance states are overdue, near within 500 km, sound, or unspecified', () => {
    assert.equal(maintenanceDueState({ nextOdometer: 10000 }, 10200, '2026-01-01').status, 'late');
    assert.equal(maintenanceDueState({ nextOdometer: 10400 }, 10000, '2026-01-01').status, 'near');
    assert.equal(maintenanceDueState({ nextOdometer: 11000 }, 10000, '2026-01-01').status, 'ok');
    assert.equal(maintenanceDueState({ nextOdometer: 11000 }, null, '2026-01-01').status, 'unknown');
    assert.equal(maintenanceDueState({ nextOdometer: 10000 }, 10000, '2026-01-01').status, 'near');
});
test('time states use calendar days and near means fourteen days or less', () => {
    assert.equal(maintenanceDueState({ nextDueDate: '2025-12-31' }, null, '2026-01-01').status, 'late');
    assert.equal(maintenanceDueState({ nextDueDate: '2026-01-15' }, null, '2026-01-01').status, 'near');
    assert.equal(maintenanceDueState({ nextDueDate: '2026-01-20' }, null, '2026-01-01').status, 'ok');
});
test('combined distance and time due uses whichever condition happens first', () => {
    const due = maintenanceDueState({ nextOdometer: 20000, nextDueDate: '2025-12-31' }, 10000, '2026-01-01');
    assert.equal(due.status, 'late');
    assert.equal(due.remainingKm, 10000);
    assert.equal(due.remainingDays, -1);
    assert.equal(maintenanceDueState({ nextOdometer: 20000, nextDueDate: '2026-02-01' }, null, '2026-01-01').status, 'unknown');
    assert.equal(maintenanceDueState({ nextOdometer: 20000, nextDueDate: '2026-01-10' }, null, '2026-01-01').status, 'near');
});
test('ongoing maintenance sorts overdue first, then nearest, with unspecified last', () => {
    const records = [
        { id: 'unknown' },
        { id: 'sound', nextOdometer: 20000 },
        { id: 'near-ten-days', nextDueDate: '2026-01-11' },
        { id: 'late', nextOdometer: 9000 },
        { id: 'near-100-km', nextOdometer: 10100 }
    ];
    assert.deepEqual(sortMaintenanceByDue(records, 10000, '2026-01-01').map(record => record.id),
        ['late', 'near-100-km', 'near-ten-days', 'sound', 'unknown']);
});