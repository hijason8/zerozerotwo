// ============================================================
// ZEROZEROTWO UTILITIES & SECURITY HELPERS
// ============================================================

export function escapeHTML(str) {
  if (typeof str !== 'string') return str == null ? '' : String(str);
  return str.replace(/[&<>"']/g, function (match) {
    const escapeMap = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return escapeMap[match];
  });
}

// 用於 inline onclick="fn('...')" 內的字串：先跳脫 JS 字串，再跳脫 HTML 屬性
export function escapeJsAttr(str) {
  const js = String(str == null ? '' : str)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return escapeHTML(js);
}

export function safeSetLocal(key, value) {
  try {
    localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
  } catch (e) {
    // 空間不足時移除舊快取，避免留下過期資料；畫面照常以雲端資料顯示
    console.warn(`LocalStorage write failed for key "${key}":`, e);
    try { localStorage.removeItem(key); } catch (_) {}
  }
}

export function safeGetLocalJSON(key, fallback = {}) {
  try {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : fallback;
  } catch (e) {
    console.error(`Error parsing LocalStorage key "${key}":`, e);
    return fallback;
  }
}

export async function sha256(str) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str || ''));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export function parseTournamentDate(val) {
  if (!val) return null;
  let d = new Date(val);
  if (!isNaN(d.getTime())) return d;
  if (typeof val === "string") {
    const cleanStr = val.replace(/上午|下午/g, "").replace(/\//g, "-").trim();
    d = new Date(cleanStr);
    if (!isNaN(d.getTime())) return d;
    const match = val.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
    if (match) {
      d = new Date(parseInt(match[1]), parseInt(match[2]) - 1, parseInt(match[3]));
      if (!isNaN(d.getTime())) return d;
    }
  }
  return null;
}

export function formatTournamentDate(val, lang = "zh-TW") {
  const d = parseTournamentDate(val);
  if (!d) return "";
  const currentLang = (typeof window !== "undefined" && window.STATE && window.STATE.lang) || lang;
  return d.toLocaleDateString(currentLang === "zh-TW" ? "zh-TW" : "en-US", { year: "numeric", month: "short", day: "numeric" });
}

export function isTransientPlayer(name) {
  if (!name || typeof name !== "string") return false;
  const clean = name.trim();
  // 只認「增加臨打選手 / 隊伍」按鈕產生的名字：臨打 N、Guest N、隊伍 N、Team N
  return /^(臨打|Guest|隊伍|Team)\s*[0-9]+$/i.test(clean);
}

if (typeof window !== "undefined") {
  window.parseTournamentDate = parseTournamentDate;
  window.formatTournamentDate = formatTournamentDate;
  window.isTransientPlayer = isTransientPlayer;
}

/**
 * 把一段文字拆成選手名字（建立賽事、接龍報名、社團成員共用）
 * 支援換行／逗號／頓號分隔，會去掉「1.」「2、」這類序號；每個名字最多 10 字
 */
export function extractPlayerNames(rawText) {
  if (!rawText) return [];
  // 先把「1、」「2.」這類行首或空格後的序號換成換行，避免「1、小明 2、小華」被頓號拆錯
  const text = rawText.replace(/(^|[\s\u3000])\d+[\.\、．]\s*/g, "\n").trim();
  if (!text) return [];

  // 1. 若含有換行、逗號、頓號、分號，優先以此為分隔符 (可保留純英文姓名中間的空格如 "Jason Chu")
  if (/[\n\r,，、;；\t]/.test(text)) {
    return text
      .split(/[\n\r,，、;；\t]+/)
      .map(s => s.replace(/^\d+[\.\、\s\-]+/, "").trim().slice(0, 10))
      .filter(s => s.length > 0 && !/^\d+$/.test(s));
  }

  // 2. 若含有序號 (如 "1. 小明 2. 小華" 或 "1.Jason 2.Bob")
  if (/\d+[\.\、\s\-]/.test(text)) {
    return text
      .split(/(?=\d+[\.\、\s\-])/)
      .map(s => s.replace(/^\d+[\.\、\s\-]+/, "").trim().slice(0, 10))
      .filter(s => s.length > 0);
  }

  // 3. 空格/全形空白批量分割
  const tokens = text.split(/[\s\u3000]+/).map(s => s.trim()).filter(Boolean);

  // 若恰好為 2 個純英文字詞 (如 "Jason Chu")，視為單一英文全名 (上限10字)
  if (tokens.length === 2 && /^[A-Za-z]+$/.test(tokens[0]) && /^[A-Za-z]+$/.test(tokens[1])) {
    return [text.slice(0, 10)];
  }

  // 否則所有空格隔開的名字皆作為批量名字處理，每位選手嚴格限制上限10字
  return tokens.map(s => s.slice(0, 10)).filter(s => s.length > 0);
}
