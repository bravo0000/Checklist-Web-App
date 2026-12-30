/**
 * ============================================================================
 * Travel Advisor Checklist — Google Apps Script Sync Backend
 * ============================================================================
 * วิธีติดตั้ง (ทำครั้งเดียว):
 * 1. สร้าง Google Sheet เปล่า ๆ 1 ไฟล์ ตั้งชื่อตามต้องการ (ไม่ต้องสร้างคอลัมน์เอง)
 * 2. ไปที่เมนู Extensions (ส่วนขยาย) -> Apps Script -> ลบโค้ดเดิมออกแล้ววางโค้ดนี้ทั้งหมด
 * 3. เปลี่ยนค่า SYNC_PIN ด้านล่างเป็นรหัสลับของคุณเอง แล้วกด Save
 * 4. กด Deploy -> New deployment -> เลือกชนิด "Web app"
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 5. คัดลอก Web app URL ไปใส่ในปุ่ม "ซิงก์" บนหน้าเว็บเช็คลิส พร้อมกรอก PIN เดียวกัน
 */

// 🔒 เปลี่ยนรหัส PIN นี้เป็นของคุณเอง (ต้องตรงกับที่กรอกบนหน้าเว็บ)
const SYNC_PIN = "CHANGE_ME";

// ชื่อชีตที่สคริปต์จะสร้างให้อัตโนมัติ
const SHEET_STATE = "TripSyncState";
const SHEET_SUMMARY = "ReadableSummary";

const STATE_HEADERS = ["tripId", "updatedAt", "stateJson"];
const SUMMARY_HEADERS = [
  "tripId",
  "tripTitle",
  "updatedAt",
  "doneCount",
  "skippedCount",
  "customCount",
  "notes"
];

/**
 * สร้าง Response JSON มาตรฐาน
 */
function jsonResponse(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * ดึงชีตหรือสร้างใหม่อัตโนมัติพร้อม Header
 */
function getOrCreateSheet(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight("bold");
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/**
 * ค้นหาหมายเลขแถว (1-based) ตาม tripId ในคอลัมน์ A
 */
function findRowByTripId(sheet, tripId) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const values = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(tripId)) {
      return i + 2;
    }
  }
  return -1;
}

/**
 * GET Endpoint: ทดสอบการเชื่อมต่อ (ping) และดึงสถานะล่าสุด (get)
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const pin = String(params.pin || "");
    if (pin !== SYNC_PIN) {
      return jsonResponse({ ok: false, error: "INVALID_PIN" });
    }

    const action = String(params.action || "ping");

    if (action === "ping") {
      return jsonResponse({
        ok: true,
        message: "เชื่อมต่อ Google Sheets สำเร็จ",
        serverTime: new Date().toISOString()
      });
    }

    if (action === "get") {
      const tripId = String(params.tripId || "").trim();
      if (!tripId) {
        return jsonResponse({ ok: false, error: "MISSING_TRIP_ID" });
      }

      const sheet = getOrCreateSheet(SHEET_STATE, STATE_HEADERS);
      const rowIndex = findRowByTripId(sheet, tripId);
      if (rowIndex === -1) {
        return jsonResponse({ ok: true, data: null });
      }

      const row = sheet.getRange(rowIndex, 1, 1, 3).getValues()[0];
      let parsedState = null;
      try {
        parsedState = JSON.parse(String(row[2] || "null"));
      } catch (parseErr) {
        parsedState = null;
      }

      return jsonResponse({
        ok: true,
        data: {
          tripId: String(row[0]),
          updatedAt: String(row[1]),
          state: parsedState
        }
      });
    }

    return jsonResponse({ ok: false, error: "UNKNOWN_ACTION" });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: String((err && err.message) || err)
    });
  }
}

/**
 * POST Endpoint: บันทึกสถานะทริปขึ้น Google Sheets (รับ text/plain เพื่อเลี่ยง CORS preflight)
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);

    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : "{}";
    const payload = JSON.parse(rawBody);

    if (String(payload.pin || "") !== SYNC_PIN) {
      return jsonResponse({ ok: false, error: "INVALID_PIN" });
    }

    const tripId = String(payload.tripId || "").trim();
    const state = payload.state;
    if (!tripId || !state || typeof state !== "object") {
      return jsonResponse({ ok: false, error: "INVALID_PAYLOAD" });
    }

    const updatedAt = String(state.updatedAt || payload.updatedAt || new Date().toISOString());
    const stateJson = JSON.stringify(state);

    // 1. บันทึกสถานะดิบใน TripSyncState
    const stateSheet = getOrCreateSheet(SHEET_STATE, STATE_HEADERS);
    const stateRow = findRowByTripId(stateSheet, tripId);
    if (stateRow === -1) {
      stateSheet.appendRow([tripId, updatedAt, stateJson]);
    } else {
      stateSheet.getRange(stateRow, 1, 1, 3).setValues([[tripId, updatedAt, stateJson]]);
    }

    // 2. อัปเดตตารางสรุปให้อ่านง่ายใน ReadableSummary
    const summarySheet = getOrCreateSheet(SHEET_SUMMARY, SUMMARY_HEADERS);
    const itemStates = state.itemStates || {};
    let doneCount = 0;
    let skippedCount = 0;
    Object.keys(itemStates).forEach(function (key) {
      if (itemStates[key] === "done") doneCount++;
      if (itemStates[key] === "skipped") skippedCount++;
    });
    const customCount = Array.isArray(state.customItems) ? state.customItems.length : 0;
    const tripTitle = String(payload.tripTitle || tripId);
    const notes = String(state.notes || "");

    const summaryValues = [
      tripId,
      tripTitle,
      updatedAt,
      doneCount,
      skippedCount,
      customCount,
      notes
    ];

    const summaryRow = findRowByTripId(summarySheet, tripId);
    if (summaryRow === -1) {
      summarySheet.appendRow(summaryValues);
    } else {
      summarySheet.getRange(summaryRow, 1, 1, summaryValues.length).setValues([summaryValues]);
    }

    return jsonResponse({
      ok: true,
      tripId: tripId,
      updatedAt: updatedAt,
      doneCount: doneCount,
      skippedCount: skippedCount
    });
  } catch (err) {
    return jsonResponse({
      ok: false,
      error: String((err && err.message) || err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      // ignore lock release errors
    }
  }
}
