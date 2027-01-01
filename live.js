// ============================================================
// ZEROZEROTWO LIVE TOURNAMENT & REGISTRATION LOBBY MODULE (live.js)
// ============================================================
import {
  ref,
  set,
  get,
  update,
  remove,
  onValue,
  runTransaction,
  increment
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-database.js";
import {
  escapeHTML,
  escapeJsAttr,
  safeSetLocal,
  safeGetLocalJSON,
  sha256,
  parseTournamentDate,
  formatTournamentDate,
  extractPlayerNames
} from "./utils.js?v=20261212-87";
import {
  getFullRoundRobinGames,
  generateSinglesSchedule,
  generateTeamRoundRobinSchedule,
  getValidTotalGames,
  getMaxTotalGames,
  generateRoundRobinSchedule
} from "./scheduler.js?v=20261212-87";

import {
  STATE,
  FUNCTIONS_BASE_URL,
  t,
  showToast,
  navigateTo,
  verifyClubAccess,
  encodeClubKey,
  saveToLocalTournaments,
  addMyTournamentId,
  deleteTournament
} from "./globals.js?v=20261212-87";

// PAGE D: LIVE TOURNAMENT CONTROLLER & REALTIME SYNC
// ----------------------------------------------------
async function loadLiveTournament(tId, pushHistory = true, keepAdmin = false) {
  STATE.currentTournamentId = tId;
  // 已經離開「從連結打開的那場」，之後進的賽事都不算從連結進來
  if (STATE.entryTournamentId && STATE.entryTournamentId !== tId) STATE.entryTournamentId = null;
  // 剛進到賽事計分頁面，默認一律為閱覽模式，需要新增場次、補入選手、結束賽事等進階操作才手動點選「進階操作」（改分不需要，見 canScoreTournament）
  STATE.isViewerMode = true;
  if (!keepAdmin) {
    STATE.activeTournamentAdmin = null;
  }
  addMyTournamentId(tId);
  navigateTo("live", false);
  // 每次進入賽事都從最上方開始
  window.scrollTo(0, 0);
  if (pushHistory) {
    window.history.pushState({}, "", `${window.location.pathname}?t=${tId}`);
  }

  document.getElementById("live-title").innerText = STATE.lang === "zh-TW" ? "賽事載入中..." : "Loading...";
  document.getElementById("live-id-badge").innerText = `ID: ${tId}`;

  if (STATE.db) {
    if (STATE.dbUnsubscribe) STATE.dbUnsubscribe();
    const tRef = ref(STATE.db, `tournaments/${tId}`);

    let followHintShown = false;
    STATE.dbUnsubscribe = onValue(tRef, (snapshot) => {
      if (snapshot.exists()) {
        STATE.tournamentData = snapshot.val();
        saveToLocalTournaments(STATE.tournamentData);
        renderLiveUI(STATE.tournamentData);
        // 網址帶 screen=局號：開大螢幕；已經開著就跟著資料重畫
        if (_tvFromUrl !== null) { const v = _tvFromUrl; _tvFromUrl = null; startTvScreen(v); }
        else if (_tv.active) renderTvScreen();
        // 每次打開賽事頁：從連結進來 → 自動關注；其他情況還沒關注就提醒一次（大螢幕不需要）
        if (!followHintShown) {
          followHintShown = true;
          if (_tv.active) { /* 大螢幕畫面不跳關注提示 */ }
          else if (STATE.entryTournamentId === tId) handleEntryAutoFollow();
          else showFollowHint(tId);
        }
      } else {
        const local = JSON.parse(localStorage.getItem("pb_tournaments") || "{}");
        delete local[tId];
        safeSetLocal("pb_tournaments", JSON.stringify(local));
        showToast(STATE.lang === "zh-TW" ? "此賽事已不存在或已被刪除" : "Event not found or deleted", "error");
        navigateTo("hub");
      }
    });
  } else {
    loadFromLocalCache(tId);
  }
}
window.loadLiveTournament = loadLiveTournament;

function showFollowHint(tId) {
  if (isFollowing(tId)) return;
  setTimeout(() => {
    if (STATE.currentTournamentId === tId && !isFollowing(tId)) {
      showToast(STATE.lang === "zh-TW" ? "點選 ☆ 號，加入「我的關注」" : "Tap ☆ to add it to Following", "success");
    }
  }, 800);
}

// 從賽事連結進來（網站一打開網址就帶著這場的編號）＝被邀請 → 已登入 LINE 就自動關注
// 等 LINE 登入確認、關注紀錄從雲端載入後才判斷（STATE.loginChecked），避免蓋掉在別支手機取消的紀錄
// 自己取消過的（紀錄 = 0）不再自動關注，改顯示一般提醒
function handleEntryAutoFollow() {
  const tId = STATE.entryTournamentId;
  const tData = STATE.tournamentData;
  if (!tId || !STATE.loginChecked || !tData || tData.id !== tId || STATE.currentTournamentId !== tId) return;
  STATE.entryTournamentId = null;
  if (!STATE.lineUserId) {
    showFollowHint(tId);
    return;
  }
  const rec = loadMyRecordsFromCache();
  const following = (rec && rec.following) || {};
  const unfollowedBefore = Object.prototype.hasOwnProperty.call(following, tId) && !(Number(following[tId]) > 0);
  if (unfollowedBefore) {
    showFollowHint(tId);
    return;
  }
  if (!isFollowing(tData)) setFollowing(tData, true);
  updateFollowButton(tData);
  showToast(STATE.lang === "zh-TW" ? "已加入關注，可在「我的關注」找到" : "Added to Following.", "success");
}
window.handleEntryAutoFollow = handleEntryAutoFollow;

function loadFromLocalCache(tId) {
  const local = JSON.parse(localStorage.getItem("pb_tournaments") || "{}");
  if (local[tId]) {
    STATE.tournamentData = local[tId];
    renderLiveUI(STATE.tournamentData);
    showFollowHint(tId);
  } else {
    navigateTo("hub");
  }
}

function addCreatedTournamentId(tId) {
  if (!tId) return;
  try {
    const list = JSON.parse(localStorage.getItem("pb_created_tournaments") || "[]");
    if (!list.includes(tId)) {
      list.push(tId);
      localStorage.setItem("pb_created_tournaments", JSON.stringify(list));
    }
  } catch (e) { }
  // 自己建立的球局自動關注（記在 LINE 帳號底下，換手機也找得到）
  setFollowing(tId, true);
}
window.addCreatedTournamentId = addCreatedTournamentId;

// ----------------------------------------------------
// 我的關注：users/{LINE ID}/following/{賽事ID} = 關注時間
// 建立賽事、用 LINE 一鍵報名會自動關注；其他球局在賽事頁右上角按 ⭐
// ----------------------------------------------------
function loadMyRecordsFromCache() {
  if (!STATE.myRecords && STATE.lineUserId) {
    try { STATE.myRecords = JSON.parse(localStorage.getItem(`pb_my_records_${STATE.lineUserId}`) || "null"); } catch (e) { }
  }
  return STATE.myRecords;
}

// 找出賽事資料（傳入賽事物件或賽事 ID 都可以）
function resolveTournament(tOrId) {
  if (tOrId && typeof tOrId === "object") return tOrId;
  if (STATE.tournamentData && STATE.tournamentData.id === tOrId) return STATE.tournamentData;
  const list = Array.isArray(STATE.allTournamentsCache) ? STATE.allTournamentsCache : [];
  return list.find(t => t && t.id === tOrId) || null;
}

// 我加入的社團的賽事：預設就算關注（除非自己取消）
function isMyClubTournament(t) {
  const c = ((t && t.clubName) || "").trim();
  return !!c && Array.isArray(STATE.myClubs) && STATE.myClubs.includes(c);
}

// 關注紀錄：值 > 0 = 關注；值 = 0 = 自己取消了（用於社團賽事）；沒有紀錄 = 依社團預設
function isFollowing(tOrId) {
  const t = resolveTournament(tOrId);
  const tId = (tOrId && typeof tOrId === "object") ? tOrId.id : tOrId;
  if (!STATE.lineUserId || !tId) return false;
  const rec = loadMyRecordsFromCache();
  const following = (rec && rec.following) || {};
  if (Object.prototype.hasOwnProperty.call(following, tId)) return Number(following[tId]) > 0;
  return isMyClubTournament(t);
}
window.isFollowing = isFollowing;

function setFollowing(tOrId, on) {
  const t = resolveTournament(tOrId);
  const tId = (tOrId && typeof tOrId === "object") ? tOrId.id : tOrId;
  if (!STATE.lineUserId || !tId) return;
  loadMyRecordsFromCache();
  if (!STATE.myRecords) STATE.myRecords = { following: {} };
  if (!STATE.myRecords.following) STATE.myRecords.following = {};
  // 取消關注一律記 0：社團賽事才不會因為社團預設又算回關注，從連結再進來也不會又被自動關注
  const value = on ? Date.now() : 0;
  if (value === null) delete STATE.myRecords.following[tId];
  else STATE.myRecords.following[tId] = value;
  try { localStorage.setItem(`pb_my_records_${STATE.lineUserId}`, JSON.stringify(STATE.myRecords)); } catch (e) { }
  if (STATE.db) {
    const r = ref(STATE.db, `users/${STATE.lineUserId}/following/${tId}`);
    (value === null ? remove(r) : set(r, value)).catch(e => console.warn("[Follow] save failed:", e));
  }
}
window.setFollowing = setFollowing;

function updateFollowButton(tData) {
  const btn = document.getElementById("btn-live-follow");
  if (!btn) return;
  const on = !!(tData && isFollowing(tData));
  btn.classList.toggle("text-amber-500", on);
  btn.classList.toggle("text-stone-400", !on);
  const svg = btn.querySelector("svg");
  if (svg) svg.setAttribute("fill", on ? "currentColor" : "none");
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.title = STATE.lang === "zh-TW" ? (on ? "取消關注" : "關注") : (on ? "Unfollow" : "Follow");
}

function toggleFollowCurrentTournament() {
  const tData = STATE.tournamentData;
  if (!tData || !tData.id) return;
  const isZh = STATE.lang === "zh-TW";
  if (!STATE.lineUserId) {
    if (typeof window.openLineLoginPromptModal === "function") window.openLineLoginPromptModal();
    else showToast(isZh ? "請先登入 LINE" : "Log in with LINE first", "warning");
    return;
  }
  const next = !isFollowing(tData);
  setFollowing(tData, next);
  updateFollowButton(tData);
  showToast(next
    ? (isZh ? "已加入關注，可在「我的關注」找到" : "Added to Following.")
    : (isZh ? "已取消關注" : "Unfollowed"), "success");
}
window.toggleFollowCurrentTournament = toggleFollowCurrentTournament;

function isTournamentAdmin(tData) {
  if (!tData) return false;
  // 若當前手動切換為「瀏覽模式」，一律回傳 false
  if (STATE.isViewerMode) return false;

  // 所有的完賽，包含社團，包含有密碼的，完賽後一律凍結（僅超級管理員可操作）
  const isFinished = isTournamentFinished(tData);
  if (isFinished) {
    if (STATE.isAdmin) return true;
    return false;
  }

  // 未完賽進行中：人人皆具操作記分權限
  return true;
}
window.isTournamentAdmin = isTournamentAdmin;

// 改分權限（−1／+1、完賽、修改、取消、左右互調）：不用開「進階操作」，未完賽的賽事人人可記分（全開放信任制）。
// 完賽後整場凍結，只有超級管理員可以改。「進階操作」才管新增場次、補入選手、結束賽事、刪除賽事。
function canScoreTournament(tData) {
  if (!tData) return false;
  if (isTournamentFinished(tData)) return !!STATE.isAdmin;
  return true;
}
window.canScoreTournament = canScoreTournament;

function isTournamentFinished(tData) {
  if (!tData) return false;
  return tData.status === "completed";
}
window.isTournamentFinished = isTournamentFinished;

async function toggleTournamentAdminMode() {
  const tData = STATE.tournamentData;
  if (!tData) return;

  const isZh = STATE.lang === "zh-TW";
  const isFinished = isTournamentFinished(tData);

  // 若目前處於唯讀瀏覽模式，欲解鎖切換至「操作模式」：
  if (STATE.isViewerMode) {
    // 1. 若為超級管理員，直接無條件解鎖
    if (STATE.isAdmin) {
      STATE.isViewerMode = false;
      STATE.activeTournamentAdmin = tData.id;
      renderLiveUI(tData);
      return;
    }

    // 所有的完賽，包含社團，包含有密碼的，完賽後皆全面凍結，無法切換至操作模式
    if (isFinished) {
      return;
    }

    // 2. 賽事計分全面採現場互信制，免輸社團密碼直接解鎖操作模式
    STATE.isViewerMode = false;
  } else {
    // 若當前已經是操作模式，切換回唯讀瀏覽模式（防誤觸）
    STATE.isViewerMode = true;
  }

  renderLiveUI(tData);
}
window.toggleTournamentAdminMode = toggleTournamentAdminMode;

function renderLiveUI(data) {
  if (!data) return;
  updateFollowButton(data);

  if (data.name) {
    document.title = `${data.name} · ZeroZeroTwo`;
  } else {
    document.title = "ZeroZeroTwo";
  }

  // Normalize players & matches against Firebase object serialization
  if (data.players) {
    data.players = (Array.isArray(data.players) ? data.players : Object.values(data.players))
      .map(p => (p || "").trim())
      .filter(Boolean);
  } else {
    data.players = [];
  }
  if (data.matches) {
    data.matches = (Array.isArray(data.matches) ? data.matches : Object.values(data.matches)).filter(Boolean);
  } else {
    data.matches = [];
  }

  const totalMatches = data.matches ? data.matches.length : 0;
  const doneMatches = data.matches ? data.matches.filter(m => m.completed || m.voided).length : 0;
  const isFinished = isTournamentFinished(data);

  // 核心防護：所有的完賽（包含社團、包含有密碼的），完賽後一律全面凍結（僅超級管理員例外）
  if (isFinished && !STATE.isAdmin) {
    STATE.isViewerMode = true;
    if (STATE.activeTournamentAdmin === data.id) {
      STATE.activeTournamentAdmin = null;
    }
  }

  const hasAdmin = isTournamentAdmin(data);
  const isFreeMode = data.tournamentMode === "free";
  const isSingles = (data.partnerType === "singles");
  const isTeamMode = !!(data.isTeamMode || data.partnerType === "fixed");
  const pCount = data.players ? data.players.length : 0;
  const validMatches = (data.matches || []).filter(m => !m.voided);
  const playersPerGame = (isSingles || isTeamMode) ? 2 : 4;
  const estGamesPerPlayer = pCount > 0 ? Math.round((validMatches.length * playersPerGame / pCount) * 10) / 10 : 0;

  document.getElementById("live-title").innerText = data.name;

  // Mode Badge
  const isZh = (STATE.lang === "zh-TW");
  const modeBadge = document.getElementById("live-mode-badge");
  if (modeBadge) {
    if (data.status === "registering") {
      modeBadge.innerText = isZh ? "📋 報名中" : "📋 Registering";
      modeBadge.className = "px-2 py-0.5 rounded-md text-[10px] font-bold border bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20";
    } else if (isSingles) {
      modeBadge.innerText = isZh ? "個人單打" : "Singles (1v1)";
      modeBadge.className = "px-2 py-0.5 rounded-md text-[10px] font-bold border bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20";
    } else if (isFreeMode) {
      modeBadge.innerText = t("modeFreeTitle");
      modeBadge.className = "px-2 py-0.5 rounded-md text-[10px] font-bold border bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
    } else {
      modeBadge.innerText = t("modeFairTitle");
      modeBadge.className = "px-2 py-0.5 rounded-md text-[10px] font-bold border bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20";
    }
  }

  // Club / Public Badge
  const clubBadge = document.getElementById("live-club-badge");
  if (clubBadge) {
    if (data.clubName && data.clubName.trim()) {
      clubBadge.innerHTML = `<i data-lucide="shield" class="w-2.5 h-2.5 text-amber-500 shrink-0"></i> <span>${escapeHTML(data.clubName.trim())}</span>`;
      clubBadge.className = "text-[10px] px-2 py-0.5 rounded-md font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 inline-flex items-center gap-1";
    } else if (data.isPrivate === true) {
      // 僅限連結的臨打賽事：不會出現在臨打活動列表
      clubBadge.innerHTML = `<i data-lucide="lock" class="w-2.5 h-2.5 shrink-0"></i> <span>${isZh ? '僅限連結' : 'Link only'}</span>`;
      clubBadge.className = "text-[10px] px-1.5 py-0.5 rounded-md font-bold bg-stone-500/10 text-stone-600 dark:text-slate-400 border border-stone-500/20 inline-flex items-center gap-0.5";
    } else {
      clubBadge.innerHTML = `<i data-lucide="zap" class="w-2.5 h-2.5 text-teal-500 shrink-0"></i> <span>${isZh ? '臨打' : 'Drop-in'}</span>`;
      clubBadge.className = "text-[10px] px-1.5 py-0.5 rounded-md font-bold bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/20 inline-flex items-center gap-0.5";
    }
  }

  // Notes Card (活動說明與備註)
  const notesCard = document.getElementById("live-notes-card");
  const notesText = document.getElementById("live-notes-text");
  if (notesCard && notesText) {
    if (data.notes && data.notes.trim()) {
      notesText.innerText = data.notes.trim();
      notesCard.classList.remove("hidden");
    } else {
      notesCard.classList.add("hidden");
    }
  }

  // Duration badge wrap (支援點擊直接彈窗編輯時間)
  const durWrap = document.getElementById("live-duration-wrap");
  if (durWrap) {
    if (isFreeMode) {
      durWrap.classList.add("hidden");
    } else {
      durWrap.classList.remove("hidden");
      if (data.status === "registering") {
        durWrap.onclick = openEditDurationModal;
        durWrap.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-lg card-inner border cursor-pointer hover:border-amber-500 hover:text-amber-500 transition shadow-sm active:scale-95 group";
        durWrap.title = isZh ? "點擊調整比賽時間" : "Click to adjust duration";
      } else {
        durWrap.onclick = null;
        durWrap.className = "flex items-center gap-1.5 px-2.5 py-1 rounded-lg card-inner border";
        durWrap.removeAttribute("title");
      }
    }
  }

  const unit = isTeamMode ? (isZh ? "隊" : "Teams") : (isZh ? "人" : "Players");
  const perUnit = isTeamMode ? (isZh ? "隊" : "team") : (isZh ? "人" : "p");

  if (data.status === "registering") {
    document.getElementById("live-players-count").innerText = isZh ? `${pCount} 人` : `${pCount} ${unit}`;
  } else {
    document.getElementById("live-players-count").innerText = isZh
      ? (isFreeMode ? `${pCount} ${unit}登記` : `${pCount} ${unit} (每${perUnit}約 ${estGamesPerPlayer} 場)`)
      : (isFreeMode ? `${pCount} ${unit}` : `${pCount} ${unit} (~${estGamesPerPlayer} games each)`);
  }
  document.getElementById("live-duration").innerText = data.durationHours || "2.0";

  const matchPct = totalMatches > 0 ? Math.round((doneMatches / totalMatches) * 100) : 0;

  // Admin Mode Toggle Button Styling (操作模式 vs 唯讀瀏覽模式)
  const adminBtn = document.getElementById("btn-toggle-live-admin");
  const adminText = document.getElementById("text-toggle-live-admin");
  const adminIcon = document.getElementById("icon-toggle-live-admin");
  // 圖示已被 Lucide 換成 <svg>，只改屬性不會變圖；需要換圖時重建 <i> 再只在這顆按鈕內產生圖示
  const setAdminIcon = (name) => {
    const cur = document.getElementById("icon-toggle-live-admin");
    if (!adminBtn || (cur && cur.getAttribute("data-lucide") === name && cur.tagName.toLowerCase() === "svg")) return;
    const i = document.createElement("i");
    i.id = "icon-toggle-live-admin";
    i.setAttribute("data-lucide", name);
    i.className = "w-3.5 h-3.5 text-amber-500";
    if (cur) cur.replaceWith(i); else adminBtn.prepend(i);
    if (window.lucide) lucide.createIcons({ root: adminBtn });
  };
  if (adminBtn && adminText) {
    const isFrozen = isFinished && !STATE.isAdmin;
    if (isFrozen) {
      // 完賽後整場鎖住：原本的「賽事已凍結」按鈕隱藏，由同位置的「AI 賽評」按鈕取代
      adminBtn.className = "hidden";
      adminText.innerText = isZh ? "賽事已凍結" : "Frozen";
      if (adminIcon) adminIcon.setAttribute("data-lucide", "lock");
    } else if (hasAdmin) {
      adminBtn.className = "flex-1 px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-sm active:scale-95 outline-none cursor-pointer";
      adminText.innerText = isZh ? "進階操作中" : "Advanced On";
      setAdminIcon("edit-3");
    } else {
      adminBtn.className = "flex-1 px-3 py-2 rounded-xl card-inner border hover:border-emerald-500/50 text-xs font-bold flex items-center justify-center gap-1.5 transition shadow-sm active:scale-95 outline-none text-stone-700 dark:text-slate-300 cursor-pointer";
      adminText.innerText = isZh ? "進階操作" : "Advanced";
      setAdminIcon("edit-3");
    }
  }

  const headerProgressBar = document.getElementById("live-header-progress-bar");
  if (headerProgressBar) {
    headerProgressBar.style.width = `${matchPct}%`;
  }
  const progressTextEl = document.getElementById("live-progress-text");
  if (progressTextEl) {
    progressTextEl.innerText = `${doneMatches}/${totalMatches} (${matchPct}%)`;
  }

  // 自由模式 / 練球 專屬「結束練球」按鈕 (僅在 0 場次純暢打時顯示，一旦新增場次則由「結束賽事」取代)
  const hasMatches = !!(data.matches && data.matches.length > 0);
  const isFreeOrPractice = !!(data.tournamentMode === "free" || data.isPracticeMode);
  const finishPracticeBtn = document.getElementById("btn-finish-practice");
  if (finishPracticeBtn) {
    if (hasAdmin && !isFinished && isFreeOrPractice && !hasMatches) {
      finishPracticeBtn.classList.remove("hidden");
      finishPracticeBtn.classList.add("flex");
    } else {
      finishPracticeBtn.classList.add("hidden");
      finishPracticeBtn.classList.remove("flex");
    }
  }

  // Complete & Return to Hub Button (一般賽事、或自由模式一旦新增場次後顯示)
  const completeBtn = document.getElementById("btn-complete-and-return");
  if (completeBtn) {
    if (hasAdmin && !isFinished && (!isFreeOrPractice || hasMatches)) {
      completeBtn.classList.remove("hidden");
      completeBtn.classList.add("flex");
    } else {
      completeBtn.classList.add("hidden");
      completeBtn.classList.remove("flex");
    }
  }

  // Delete Tournament Button (visible if hasAdmin and NOT finished, unless Master Admin)
  const deleteLiveBtn = document.getElementById("btn-live-delete-tournament");
  if (deleteLiveBtn) {
    if (hasAdmin && (!isFinished || STATE.isAdmin)) {
      deleteLiveBtn.classList.remove("hidden");
      deleteLiveBtn.classList.add("flex");
    } else {
      deleteLiveBtn.classList.add("hidden");
      deleteLiveBtn.classList.remove("flex");
    }
  }

  // 文字賽報：任何階段都能複製（內容依報名中／開打前／比賽中／結束自動調整）
  const copyReportBtn = document.getElementById("btn-live-copy-report");
  if (copyReportBtn) {
    copyReportBtn.classList.remove("hidden");
    copyReportBtn.classList.add("flex");
  }

  // AI 賽評：有比分之後才顯示（開賽前、還沒記分時隱藏）
  const aiReportBtn = document.getElementById("btn-live-ai-report");
  if (aiReportBtn) {
    // AI 賽評暫停（體驗不好）：賽事頁不顯示，位置讓給 DUPR 匯出
    const canAi = false;
    aiReportBtn.classList.toggle("hidden", !canAi);
    aiReportBtn.classList.toggle("flex", canAi);
  }

  // DUPR 匯出：賽事結束、且有記分的局才顯示（所有賽事都有，平常流程不變）
  const duprBtn = document.getElementById("btn-live-dupr-export");
  if (duprBtn) {
    const td = STATE.tournamentData;
    const canDupr = !!(td && td.status === "completed" && duprGames(td).length > 0);
    duprBtn.classList.toggle("hidden", !canDupr);
    duprBtn.classList.toggle("flex", canDupr);
    if (canDupr && _duprAutoOpen) {
      _duprAutoOpen = false;
      try {
        const u = new URL(window.location.href);
        u.searchParams.delete("dupr"); u.searchParams.delete("openExternalBrowser");
        window.history.replaceState(window.history.state, "", u.pathname + u.search);
      } catch (e) { /* 網址整理失敗不影響 */ }
      setTimeout(() => openDuprExport(), 300);
    }
  }

  // Add Match / Add Player Toolbar (visible if hasAdmin)
  const adminToolbar = document.getElementById("live-admin-toolbar");
  if (adminToolbar) {
    if (hasAdmin) {
      adminToolbar.classList.remove("hidden");
    } else {
      adminToolbar.classList.add("hidden");
    }
  }

  const liveAdminTitleEl = document.getElementById("t-live-admin-toolbar-title");
  if (liveAdminTitleEl) liveAdminTitleEl.innerText = isZh ? "操作面板" : "Operation Panel";
  const btnAddMatchToolbar = document.getElementById("t-btn-add-match-toolbar");
  if (btnAddMatchToolbar) btnAddMatchToolbar.innerText = t("btnAddMatchToolbar");
  const btnCompleteReturn = document.getElementById("t-btn-complete-and-return");
  if (btnCompleteReturn) btnCompleteReturn.innerText = t("finishAndReturnBtn");
  const finishPracticeText = document.getElementById("t-btn-finish-practice");
  if (finishPracticeText) finishPracticeText.innerText = isZh ? "結束練球" : "End Event";
  const btnLiveDelete = document.getElementById("t-btn-live-delete");
  if (btnLiveDelete) btnLiveDelete.innerText = t("deleteTournamentBtn");
  const liveCopyReportText = document.getElementById("text-live-copy-report");
  if (liveCopyReportText) liveCopyReportText.innerText = t("copyReportBtn");
  const shareBtnTextEl = document.getElementById("t-share-btn-text");
  if (shareBtnTextEl) shareBtnTextEl.innerText = t("shareBtnText");

  const addLivePlayerBtn = document.getElementById("t-btn-add-live-player");
  if (addLivePlayerBtn) {
    const isTeam = getTournamentIsTeamMode(data);
    addLivePlayerBtn.innerText = isTeam ? (STATE.lang === "zh-TW" ? "補入隊伍" : "Add Team") : (STATE.lang === "zh-TW" ? "補入選手" : "Add Player");
  }

  const isRegistering = (data.status === "registering");
  const regLobbyEl = document.getElementById("live-registration-lobby");
  const liveMainGridEl = document.getElementById("live-main-grid");
  const headerProgressWrap = document.getElementById("live-header-progress-wrap");
  const headerActionsWrap = document.getElementById("live-header-actions-wrap");

  if (isRegistering) {
    if (regLobbyEl) regLobbyEl.classList.remove("hidden");
    if (liveMainGridEl) liveMainGridEl.classList.add("hidden");
    if (adminToolbar) adminToolbar.classList.add("hidden");
    if (completeBtn) completeBtn.classList.add("hidden");
    if (copyReportBtn) copyReportBtn.classList.add("hidden");
    if (headerProgressWrap) headerProgressWrap.classList.add("hidden");
    if (headerActionsWrap) headerActionsWrap.classList.add("hidden");

    if (progressTextEl) {
      progressTextEl.innerText = isZh ? "報名中" : "Registering";
    }
    if (headerProgressBar) {
      headerProgressBar.style.width = "100%";
      headerProgressBar.className = "h-full rounded-full transition-all duration-500 bg-amber-500";
    }

    const btnLobbyEditDur = document.getElementById("btn-lobby-edit-duration");
    if (btnLobbyEditDur) btnLobbyEditDur.classList.remove("hidden");

    const regCountText = document.getElementById("lobby-registered-count-text");
    if (regCountText) {
      const maxLimit = data.maxPlayers ? Number(data.maxPlayers) : null;
      if (maxLimit) {
        const isFull = pCount >= maxLimit;
        regCountText.innerHTML = isZh
          ? `已報名 <span class="font-black ${isFull ? 'text-rose-500' : 'text-emerald-500'}">${pCount}</span> / 上限 ${maxLimit} 人 ${isFull ? '<span class="text-rose-500 font-bold">(已滿額)</span>' : ''}`
          : `Signed up <span class="font-black ${isFull ? 'text-rose-500' : 'text-emerald-500'}">${pCount}</span> / ${maxLimit} max ${isFull ? '<span class="text-rose-500 font-bold">(Full)</span>' : ''}`;
      } else {
        regCountText.innerText = isZh ? `共 ${pCount} 人` : `Total: ${pCount}`;
      }
    }

    const chipsEl = document.getElementById("lobby-registered-chips");
    if (chipsEl) {
      if ((data.players || []).length === 0) {
        chipsEl.innerHTML = `<span class="sub-text text-xs italic py-1">${isZh ? "目前尚無人報名，請在下方輸入姓名或點選成員加入！" : "No players registered yet. Enter name below or pick members to join!"}</span>`;
      } else {
        chipsEl.innerHTML = (data.players || []).map((p, idx) => {
          return `
                <div class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl card-inner border font-bold text-xs bg-stone-500/10 text-stone-800 dark:text-slate-200 shadow-sm">
                  <span class="text-[10px] text-amber-600 dark:text-amber-400 font-mono font-black">#${idx + 1}</span>
                  <span>${escapeHTML(p)}</span>
                  <button type="button" onclick="unregisterPlayerFromTournament('${escapeJsAttr(p)}')" title="${isZh ? '移除 / 取消報名' : 'Remove'}"
                    class="hover:text-rose-500 text-stone-400 dark:text-slate-500 transition ml-1 p-0.5 rounded active:scale-90">
                    <i data-lucide="x" class="w-3.5 h-3.5"></i>
                  </button>
                </div>
              `;
        }).join("");
      }
    }

    const clubSectionEl = document.getElementById("lobby-club-members-section");
    const clubChipsEl = document.getElementById("lobby-club-members-chips");
    if (clubSectionEl && clubChipsEl) {
      if (data.clubName) {
        const clubMembers = getClubMembersList(data.clubName);
        if (clubMembers.length > 0) {
          clubSectionEl.classList.remove("hidden");
          const currentRoster = data.players || [];
          clubChipsEl.innerHTML = clubMembers.map(m => {
            const isJoined = currentRoster.includes(m);
            if (isJoined) {
              return `
                    <span class="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                      <i data-lucide="check" class="w-3 h-3"></i> ${escapeHTML(m)}
                    </span>
                  `;
            } else {
              return `
                    <button type="button" onclick="registerPlayerToTournament('${escapeJsAttr(m)}')"
                      class="px-2.5 py-1 rounded-lg text-xs font-semibold card-inner border hover:border-teal-500 text-stone-700 dark:text-slate-300 hover:text-teal-600 dark:hover:text-teal-400 transition flex items-center gap-1 active:scale-95 shadow-sm">
                      <i data-lucide="plus" class="w-3 h-3"></i> ${escapeHTML(m)}
                    </button>
                  `;
            }
          }).join("");
        } else {
          clubSectionEl.classList.add("hidden");
        }
      } else {
        clubSectionEl.classList.add("hidden");
      }
    }

    // LINE 一鍵報名已移除：報名統一用下方輸入框（登入 LINE 時報名會自動關注）
    const liffBannerEl = document.getElementById("lobby-liff-profile-banner");
    if (liffBannerEl) liffBannerEl.classList.add("hidden");

    renderLobbySchedulePlans(data);

    lucide.createIcons();
    return;
  }

  if (regLobbyEl) regLobbyEl.classList.add("hidden");
  if (liveMainGridEl) liveMainGridEl.classList.remove("hidden");
  if (headerProgressWrap) headerProgressWrap.classList.remove("hidden");
  if (headerActionsWrap) headerActionsWrap.classList.remove("hidden");

  // Render Matches Schedule
  renderMatchesList(data.matches || [], hasAdmin, canScoreTournament(data));

  // Calculate & Render Leaderboard
  const leaderboardData = calculateLeaderboard(data.players || [], data.matches || []);
  renderLeaderboardTable(leaderboardData);

  lucide.createIcons();
}


// ----------------------------------------------------
// REGISTRATION LOBBY ACTIONS & CHECK-IN CONTROLLERS
// ----------------------------------------------------
async function registerPlayerToTournament(playerName) {
  const tData = STATE.tournamentData;
  if (!tData || !tData.id) return;
  if (tData.status !== "registering") {
    showToast(STATE.lang === "zh-TW" ? "該賽事已截止報名或已開賽！" : "Sign-up is closed!", "warning");
    return;
  }

  let name = (playerName || "").trim();
  if (!name) {
    showToast(STATE.lang === "zh-TW" ? "請輸入選手姓名！" : "Please enter player name!", "warning");
    return;
  }
  if (name.length > 10) {
    name = name.slice(0, 10);
  }

  const currentPlayers = Array.isArray(tData.players) ? [...tData.players] : [];
  if (currentPlayers.includes(name)) {
    showToast(STATE.lang === "zh-TW" ? `「${name}」已經在報名名單中了！` : `"${name}" is already registered!`, "info");
    return;
  }

  const maxLimit = (tData.maxPlayers && !isNaN(Number(tData.maxPlayers))) ? Number(tData.maxPlayers) : null;
  if (maxLimit && currentPlayers.length >= maxLimit) {
    showToast(
      STATE.lang === "zh-TW"
        ? `⚠️ 報名人數已達上限（${maxLimit} 人），名額已滿！`
        : `⚠️ Registration is full (${maxLimit} max)!`,
      "error"
    );
    return;
  }

  currentPlayers.push(name);
  tData.players = currentPlayers;

  // 訪客無痕離開，不保留本地追蹤；僅已登入會員保留輸入慣用名稱
  if (STATE.lineUserId) {
    localStorage.setItem("pb_my_player_name", name);
  }

  if (tData.clubName) {
    const clubMembers = getClubMembersList(tData.clubName);
    if (!clubMembers.includes(name)) {
      clubMembers.push(name);
      saveClubMembersList(tData.clubName, clubMembers);
    }
  }

  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      const playersRef = ref(STATE.db, `tournaments/${tData.id}/players`);
      const txResult = await runTransaction(playersRef, (serverPlayers) => {
        let list = Array.isArray(serverPlayers) ? [...serverPlayers] : [];
        if (list.includes(name)) return list; // 已存在不重複加入
        if (maxLimit && list.length >= maxLimit) {
          return; // 取消交易，名額滿了
        }
        list.push(name);
        return list;
      });

      if (!txResult.committed) {
        showToast(
          STATE.lang === "zh-TW"
            ? `⚠️ 報名失敗：名額剛好已滿（${maxLimit} 人）！`
            : `⚠️ Registration full (${maxLimit} max)!`,
          "error"
        );
        return;
      }
      tData.players = txResult.snapshot.val() || currentPlayers;
    } catch (err) {
      console.error("Firebase transaction error:", err);
      try {
        await update(ref(STATE.db, `tournaments/${tData.id}`), { players: currentPlayers });
      } catch (e) { }
    }
  }
  // 登入 LINE 的人按報名（不論幫自己或代打）：自動關注這場
  if (STATE.lineUserId && !isFollowing(tData)) setFollowing(tData, true);
  renderLiveUI(tData);
}
window.registerPlayerToTournament = registerPlayerToTournament;

async function unregisterPlayerFromTournament(playerName) {
  const tData = STATE.tournamentData;
  if (!tData || !tData.id) return;
  if (tData.status !== "registering") {
    showToast(STATE.lang === "zh-TW" ? "賽事已開打，無法取消報名！" : "This event has already started!", "warning");
    return;
  }

  let name = (playerName || "").trim();
  if (!confirm(STATE.lang === "zh-TW" ? `確定將「${name}」自報名名單中移除嗎？` : `Remove "${name}" from registration?`)) return;

  const currentPlayers = (tData.players || []).filter(p => p !== name);
  tData.players = currentPlayers;

  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      const playersRef = ref(STATE.db, `tournaments/${tData.id}/players`);
      const txResult = await runTransaction(playersRef, (serverPlayers) => {
        if (!Array.isArray(serverPlayers)) return [];
        return serverPlayers.filter(p => p !== name);
      });
      if (txResult.committed) {
        tData.players = txResult.snapshot.val() || currentPlayers;
      }
    } catch (err) {
      console.error("Firebase unregister transaction error:", err);
      try {
        await update(ref(STATE.db, `tournaments/${tData.id}`), { players: currentPlayers });
      } catch (e) { }
    }
  }
  renderLiveUI(tData);
}
window.unregisterPlayerFromTournament = unregisterPlayerFromTournament;

async function joinRegistrationFromInput() {
  const input = document.getElementById("lobby-player-input");
  let raw = input ? input.value.trim() : "";

  if (!raw) {
    showToast(STATE.lang === "zh-TW" ? "請輸入選手姓名！" : "Please enter player name!", "warning");
    if (input) input.focus();
    return;
  }

  // 與建立賽事共用同一套拆名字規則（會去掉「1.」「2、」等序號）
  const names = extractPlayerNames(raw);
  if (input) input.value = "";

  for (const name of names) {
    await registerPlayerToTournament(name);
  }
}
window.joinRegistrationFromInput = joinRegistrationFromInput;

// ----------------------------------------------------
// DUPR 賽後匯出：賽事結束後填每位選手的 DUPR 號碼 → 核對 → 下載 DUPR「Import Matches」CSV
// 號碼存放：
//   dupr_event/{賽事ID}/{名字key}：這一場的填寫進度（像接龍一樣大家陸續填、按儲存；臨打也有）
//   club_dupr/{社團key}/{名字key}：社團賽事另外記一份，下一場同社團自動帶入（臨打不存，名字太常見）
// 帶入順序：這場存過的 > 同社團存過的 > 空白；都可以修改
// ----------------------------------------------------
function duprKey(name) {
  return encodeURIComponent(name).replace(/\./g, "%2E");
}
function normalizeDuprId(raw) {
  return String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
}
// DUPR 號碼固定 6 碼英文字母與數字（例：8DPLX8），在 DUPR 個人頁名字下方
function isValidDuprId(id) {
  return /^[A-Z0-9]{6}$/.test(id);
}
// 同一個號碼填在兩個不同名字上（多半是填錯）
function duprDuplicateIds(names, ids) {
  const seen = {}, dup = new Set();
  names.forEach(n => {
    const id = ids[n];
    if (!isValidDuprId(id || "")) return;
    if (seen[id] && seen[id] !== n) { dup.add(id); }
    else seen[id] = n;
  });
  return dup;
}
// 固定搭檔的隊名（例如「小明 & 阿德」）拆成兩個人；拆不出來就維持原樣（之後會標成人數不對）
function duprSidePlayers(arr, isTeam) {
  const list = (arr || []).map(x => String(x || "").trim()).filter(Boolean);
  if (isTeam && list.length === 1) {
    const parts = list[0].split(/\s*(?:&|＆|\/|／|\+|＋|、|,|，)\s*/).map(x => x.trim()).filter(Boolean);
    if (parts.length === 2) return parts;
  }
  return list;
}
function duprGames(tData) {
  const isTeam = getTournamentIsTeamMode(tData);
  return (tData.matches || []).filter(m => m && m.completed && !m.voided
    && m.blueScore !== "" && m.blueScore != null && m.redScore !== "" && m.redScore != null)
    .map(m => ({ m, blue: duprSidePlayers(m.blue, isTeam), red: duprSidePlayers(m.red, isTeam), bs: Number(m.blueScore), rs: Number(m.redScore) }));
}
function duprGameProblem(g, ids, dupIds) {
  const isZh = STATE.lang === "zh-TW";
  const all = [...g.blue, ...g.red];
  if (g.blue.length !== g.red.length || (g.blue.length !== 1 && g.blue.length !== 2)) return isZh ? "人數不對（只收 1 對 1 或 2 對 2）" : "Must be 1v1 or 2v2";
  if (new Set(all).size !== all.length) return isZh ? "同一位選手重複出現在這局" : "Same player appears twice";
  if (!Number.isInteger(g.bs) || !Number.isInteger(g.rs) || g.bs < 0 || g.rs < 0) return isZh ? "比分不是正常數字" : "Invalid score";
  const missing = all.filter(p => !isValidDuprId(ids[p] || ""));
  if (missing.length) return (isZh ? "缺號碼或號碼格式不對：" : "Missing/invalid ID: ") + missing.join(isZh ? "、" : ", ");
  const dupHere = all.filter(p => dupIds && dupIds.has(ids[p]));
  if (dupHere.length) return (isZh ? "號碼和別人重複：" : "Duplicate ID: ") + dupHere.join(isZh ? "、" : ", ");
  const idsHere = all.map(p => ids[p]);
  if (new Set(idsHere).size !== idsHere.length) return isZh ? "這局有兩人號碼相同" : "Two players share an ID";
  if (g.bs === g.rs) return isZh ? "平手（DUPR 不收）" : "Tie";
  if (Math.max(g.bs, g.rs) < 6) return isZh ? "勝方未滿 6 分（DUPR 不計）" : "Winner under 6 points";
  return "";
}

let _duprState = null;
// 從 LINE 跳到手機瀏覽器時網址帶 dupr=1：賽事載入後自動打開 DUPR 視窗
let _duprAutoOpen = (() => { try { return new URLSearchParams(window.location.search).get("dupr") === "1"; } catch (e) { return false; } })();

async function openDuprExport() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const games = duprGames(tData);
  const names = [];
  games.forEach(g => [...g.blue, ...g.red].forEach(p => { if (!names.includes(p)) names.push(p); }));
  const club = (tData.clubName || "").trim();
  let eventIds = {}, clubIds = {};
  if (STATE.db) {
    try { eventIds = (await get(ref(STATE.db, `dupr_event/${tData.id}`))).val() || {}; } catch (e) { }
    if (club) { try { clubIds = (await get(ref(STATE.db, `club_dupr/${encodeClubKey(club)}`))).val() || {}; } catch (e) { } }
  }
  const ids = {};
  names.forEach(n => { const k = duprKey(n); ids[n] = eventIds[k] || clubIds[k] || ""; });
  // DUPR 上傳設定（只在這個視窗裡調整，不影響建立賽事與比賽流程）
  let d0 = new Date(tData.completedAt || tData.startedAt || tData.createdAt || Date.now());
  if (isNaN(d0.getTime()) || d0.getTime() > Date.now()) d0 = new Date();
  const ymd = x => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  const settings = {
    date: ymd(d0),
    scoreType: (() => {
      // 大螢幕每一局可選「落地得分／發球得分」：整場以用得最多的那種當預設（平手或都沒選就看賽事設定）；匯出視窗裡仍可自己改
      let so = 0, ra = 0;
      (tData.matches || []).forEach(m => { if (m && m.sm === "sideout") so++; else if (m && m.sm === "rally") ra++; });
      if (so > ra) return "SIDEOUT";
      if (ra > so) return "RALLY";
      return (tData.scoringType && tData.scoringType !== "rally") ? "SIDEOUT" : "RALLY";
    })(),
    event: (tData.name || "").trim() || "ZeroZeroTwo",
    // 建立賽事時沒有地點欄位，無法判斷；預設留空，只帶入這支手機上次為同一社團填過的地點
    location: (() => { try { return localStorage.getItem(`pb_dupr_loc_${club || "_"}`) || ""; } catch (e) { return ""; } })()
  };
  _duprState = { tId: tData.id, games, names, ids, settings, today: ymd(new Date()) };
  renderDuprModal();
  const modalEl = document.getElementById("modal-dupr-export");
  if (modalEl) modalEl.classList.remove("hidden");
}
window.openDuprExport = openDuprExport;

// ============================================================
// 場地表：把兩場賽事（例如 A 組、B 組）的局交錯排成一條順序（A1、B1、A2、B2…），
// 不標場號（未進行的局不知道會在哪個場，現場常人工調動，也不標黃框）。兩場互相記下對方號碼（pairedWith）；可複製整張表貼到 Excel／Word 列印。
// ============================================================
let _courtMerge = null; // { other: 另一場賽事資料 }

// 這場賽事的有效局（排除作廢）
function courtMatchList(t) {
  const ms = Array.isArray(t && t.matches) ? t.matches : Object.values((t && t.matches) || {});
  return ms.filter(m => m && !m.voided);
}

// 兩場賽事名稱的共同開頭去掉後當標籤（「火鍋盃 A 組」「火鍋盃 B 組」→「A 組」「B 組」）
function courtMergeLabels(nameA, nameB) {
  const a = String(nameA || ""), b = String(nameB || "");
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const la = a.slice(i).trim(), lb = b.slice(i).trim();
  return (la && lb) ? [la, lb] : [a, b];
}

// 綁定：兩場賽事互相記下對方的號碼（tournaments/{ID}/pairedWith），從哪一邊進去都直接看到場地表
async function fetchTournamentForCourt(id) {
  let t = null;
  if (STATE.db) {
    try { t = (await get(ref(STATE.db, `tournaments/${id}`))).val(); } catch (e) { }
  }
  if (!t) {
    let local = {};
    try { local = JSON.parse(localStorage.getItem("pb_tournaments") || "{}"); } catch (e) { }
    t = local[id] || (Array.isArray(STATE.allTournamentsCache) ? STATE.allTournamentsCache.find(x => x && x.id === id) : null) || null;
  }
  return t;
}

async function openCourtMerge() {
  const cur = STATE.tournamentData;
  const isZh = (STATE.lang === "zh-TW");
  if (!cur || courtMatchList(cur).length === 0) {
    showToast(isZh ? "這場賽事還沒有賽程" : "No schedule yet", "warning");
    return;
  }
  _courtMerge = { other: null, armed: false, rows: [], timer: null };
  if (cur.pairedWith) {
    const other = await fetchTournamentForCourt(cur.pairedWith);
    // 對方還在、也記著我，才算有效綁定；否則視為已解除（刪掉賽事、對方解除綁定）
    if (other && other.pairedWith === cur.id && courtMatchList(other).length > 0) {
      if (_courtMerge) { _courtMerge.other = { ...other, id: cur.pairedWith }; renderCourtMergeModal(); }
      return;
    }
    if (STATE.db) { try { await update(ref(STATE.db, `tournaments/${cur.id}`), { pairedWith: null }); } catch (e) { } }
    cur.pairedWith = null;
    showToast(isZh ? "原本綁定的賽事已解除，請重新輸入" : "The paired tournament is gone. Enter a new one.", "info");
  }
  renderCourtMergeModal();
}
window.openCourtMerge = openCourtMerge;

function closeCourtMerge() {
  if (_courtMerge && _courtMerge.timer) clearInterval(_courtMerge.timer);
  const el = document.getElementById("court-merge-modal");
  if (el) el.remove();
  _courtMerge = null;
}
window.closeCourtMerge = closeCourtMerge;

// 賽事號碼可以輸入 T-574368、t574368 或只有數字 574368
function normalizeTournamentId(raw) {
  const t = String(raw || "").trim();
  const m = t.match(/T-?(\d{3,})/i) || t.match(/^(\d{3,})$/);
  return m ? "T-" + m[1] : "";
}

// 輸入對方號碼、按確定：兩邊互相綁定
async function pickCourtMergeOther(raw) {
  const isZh = (STATE.lang === "zh-TW");
  const id = normalizeTournamentId(raw);
  const cur = STATE.tournamentData || {};
  if (!id) { showToast(isZh ? "請輸入賽事號碼，例如 T-574368" : "Enter a tournament number, e.g. T-574368", "warning"); return; }
  if (id === cur.id) { showToast(isZh ? "這就是目前這場，請輸入另一組的號碼" : "That is the current tournament", "warning"); return; }
  if (!STATE.db) { showToast(isZh ? "目前連不上資料庫，無法綁定" : "Offline: cannot pair", "error"); return; }
  const other = await fetchTournamentForCourt(id);
  if (!other) { showToast(isZh ? `找不到賽事 ${id}` : `Not found: ${id}`, "warning"); return; }
  if (courtMatchList(other).length === 0) { showToast(isZh ? "這場賽事還沒有賽程" : "That tournament has no schedule", "warning"); return; }
  // 對方原本綁著別場：先讓那一場解除（一次只綁一組）
  if (other.pairedWith && other.pairedWith !== cur.id) {
    try { await update(ref(STATE.db, `tournaments/${other.pairedWith}`), { pairedWith: null }); } catch (e) { }
  }
  const res = await Promise.allSettled([
    update(ref(STATE.db, `tournaments/${cur.id}`), { pairedWith: id }),
    update(ref(STATE.db, `tournaments/${id}`), { pairedWith: cur.id })
  ]);
  if (res[0].status !== "fulfilled") { showToast(isZh ? "綁定失敗，請再試一次" : "Pairing failed", "error"); return; }
  cur.pairedWith = id;
  if (res[1].status !== "fulfilled") showToast(isZh ? "對方賽事已結束，只綁定了這一邊" : "Other tournament is finished; paired on this side only", "warning");
  if (_courtMerge) { _courtMerge.other = { ...other, id, pairedWith: cur.id }; renderCourtMergeModal(); }
}
window.pickCourtMergeOther = pickCourtMergeOther;

async function refreshCourtMerge() {
  if (!_courtMerge || !_courtMerge.other) return;
  const id = _courtMerge.other.id;
  const other = await fetchTournamentForCourt(id);
  if (other && _courtMerge) { _courtMerge.other = { ...other, id }; renderCourtMergeModal(); }
}
window.refreshCourtMerge = refreshCourtMerge;

// 斷開：第一下變成「確定斷開？」，3 秒內再按一下才執行
async function unbindCourtMerge() {
  if (!_courtMerge || !_courtMerge.other) return;
  const isZh = (STATE.lang === "zh-TW");
  const btn = document.getElementById("court-unbind-btn");
  if (!_courtMerge.armed) {
    _courtMerge.armed = true;
    if (btn) btn.textContent = isZh ? "確定斷開？" : "Confirm?";
    setTimeout(() => { if (_courtMerge) { _courtMerge.armed = false; const b = document.getElementById("court-unbind-btn"); if (b) b.textContent = isZh ? "斷開" : "Unpair"; } }, 3000);
    return;
  }
  const cur = STATE.tournamentData || {};
  const otherId = _courtMerge.other.id;
  if (STATE.db) {
    await Promise.allSettled([
      update(ref(STATE.db, `tournaments/${cur.id}`), { pairedWith: null }),
      update(ref(STATE.db, `tournaments/${otherId}`), { pairedWith: null })
    ]);
  }
  cur.pairedWith = null;
  if (_courtMerge) { _courtMerge.other = null; _courtMerge.armed = false; }
  showToast(isZh ? "已斷開綁定" : "Unpaired", "success");
  renderCourtMergeModal();
}
window.unbindCourtMerge = unbindCourtMerge;

function renderCourtMergeModal() {
  if (!_courtMerge) return;
  const isZh = (STATE.lang === "zh-TW");
  const cur = STATE.tournamentData || {};
  let el = document.getElementById("court-merge-modal");
  if (!el) {
    el = document.createElement("div");
    el.id = "court-merge-modal";
    el.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:12px;background:rgba(0,0,0,.45);";
    el.addEventListener("click", (e) => { if (e.target === el) closeCourtMerge(); });
    document.body.appendChild(el);
  }
  const head = (title, extra) => `
    <div class="flex items-center justify-between gap-2" style="margin-bottom:12px">
      <h3 class="text-sm font-bold">${title}</h3>
      <div class="flex items-center gap-2">${extra || ""}
        <button type="button" onclick="closeCourtMerge()" class="card-inner border rounded-lg px-2 py-1 text-xs font-bold">${isZh ? "關閉" : "Close"}</button>
      </div>
    </div>`;
  const shell = (inner) => `<div class="glass-card rounded-2xl border w-full p-4" style="max-width:560px;max-height:88vh;overflow-y:auto">${inner}</div>`;

  // 步驟 1：輸入另一組的賽事號碼
  if (!_courtMerge.other) {
    el.innerHTML = shell(head(isZh ? "場地表" : "Court sheet") + `
      <p class="text-[11px] sub-text" style="margin-bottom:8px">${isZh ? `目前這場：${escapeHTML(cur.name || "")}（${escapeHTML(cur.id || "")}）。輸入同時進行的另一組的賽事號碼（賽事卡片上 T- 開頭的那串，例如 T-574368）。按確定後兩場會互相綁定，從哪一場進來都看得到場地表。` : "Enter the other group's tournament number (e.g. T-574368)."}</p>
      <div style="display:flex;gap:8px">
        <input id="court-merge-input" type="text" placeholder="T-123456" autocomplete="off" autocapitalize="characters"
          class="card-inner border rounded-xl text-sm font-mono" style="flex:1;min-width:0;padding:8px 10px"
          onkeydown="if(event.key==='Enter'){pickCourtMergeOther(this.value)}">
        <button type="button" onclick="pickCourtMergeOther(document.getElementById('court-merge-input').value)" class="rounded-xl text-sm font-bold" style="padding:8px 16px;background:#059669;color:#fff">${isZh ? "確定" : "OK"}</button>
      </div>`);
    return;
  }

  // 步驟 2：合併順序表
  const other = _courtMerge.other;
  if (!_courtMerge.timer) {
    // 兩個人同時操作時，每 10 秒自動重讀一次另一場的進度
    _courtMerge.timer = setInterval(() => { if (_courtMerge && _courtMerge.other) refreshCourtMerge(); }, 10000);
  }
  const [labA, labB] = courtMergeLabels(cur.name, other.name);
  const A = courtMatchList(cur), B = courtMatchList(other);
  const rows = [];
  for (let i = 0; i < Math.max(A.length, B.length); i++) {
    if (A[i]) rows.push({ t: 0, m: A[i] });
    if (B[i]) rows.push({ t: 1, m: B[i] });
  }
  _courtMerge.rows = rows;
  _courtMerge.labels = [labA, labB];
  const done = rows.filter(r => r.m.completed).length;
  const leftA = A.filter(m => !m.completed).length;
  const leftB = B.filter(m => !m.completed).length;
  const side = (arr) => (arr || []).map(x => escapeHTML(x)).join(" & ");
  const colors = ["#059669", "#0284c7"];
  const body = rows.map((r, i) => {
    const m = r.m;
    const isDone = !!m.completed;
    const rowStyle = isDone ? "opacity:.5;" : "";
    const nameStyle = isDone ? "color:#9ca3af;text-decoration:line-through double #9ca3af;" : "";
    return `<div class="flex items-center gap-2 px-2 py-1.5 rounded-lg" style="${rowStyle}">
      <span class="font-mono text-[11px] sub-text text-right shrink-0" style="width:24px">${i + 1}</span>
      <span class="text-[10px] font-bold rounded shrink-0 text-center" style="color:#fff;background:${colors[r.t]};min-width:46px;padding:2px 4px">${escapeHTML(r.t === 0 ? labA : labB)}</span>
      <span class="text-xs min-w-0 flex-1 truncate" style="${nameStyle}">${side(m.blue)} <span class="sub-text">vs</span> ${side(m.red)}</span>
    </div>`;
  }).join("");
  const hd = (txt, st) => `<span class="text-[10px] sub-text shrink-0 text-center" style="${st}">${txt}</span>`;
  const prevScroll = el.firstElementChild ? el.firstElementChild.scrollTop : 0;
  el.innerHTML = shell(head(isZh ? "場地表（兩組交錯）" : "Court sheet", `
      <button type="button" onclick="copyCourtMerge()" class="card-inner border rounded-lg px-2 py-1 text-xs font-bold">${isZh ? "複製" : "Copy"}</button>
      <button type="button" onclick="refreshCourtMerge()" class="card-inner border rounded-lg px-2 py-1 text-xs font-bold">${isZh ? "更新" : "Refresh"}</button>
      <button type="button" id="court-unbind-btn" onclick="unbindCourtMerge()" class="card-inner border rounded-lg px-2 py-1 text-xs font-bold" style="color:#e11d48">${isZh ? "斷開" : "Unpair"}</button>`) + `
    <div class="text-xs" style="margin-bottom:8px;display:flex;flex-wrap:wrap;gap:4px 12px">
      <span><b style="color:#059669">${escapeHTML(labA)}</b> ${isZh ? `剩 <b>${leftA}</b> 場` : `<b>${leftA}</b> left`}<span class="sub-text"> (${A.length - leftA}/${A.length})</span></span>
      <span><b style="color:#0284c7">${escapeHTML(labB)}</b> ${isZh ? `剩 <b>${leftB}</b> 場` : `<b>${leftB}</b> left`}<span class="sub-text"> (${B.length - leftB}/${B.length})</span></span>
      <span class="sub-text">${isZh ? `共已完賽 ${done} / ${rows.length}` : `${done} / ${rows.length} done`}</span>
    </div>
    <div class="flex items-center gap-2 px-2" style="margin-bottom:2px">
      ${hd(isZh ? "順序" : "#", "width:24px")}${hd(isZh ? "組別" : "Group", "min-width:46px")}<span class="text-[10px] sub-text flex-1">${isZh ? "對戰（藍 vs 紅）" : "Match (blue vs red)"}</span>
    </div>
    <div style="display:grid;gap:2px">${body}</div>
    <p class="text-[10px] sub-text" style="margin-top:12px">${isZh ? "已打完的局會劃掉；哪個場空了，就叫表上最前面還沒打的比賽（注意同一隊不要同時在兩個場）。" : "Finished games are struck through; call the first game not yet played."}</p>`);
  if (el.firstElementChild) el.firstElementChild.scrollTop = prevScroll;
}

// 複製整張順序表（用 Tab 分隔，貼到 Excel、Google 試算表、Word 表格都會自動分欄，方便排版列印）
async function copyCourtMerge() {
  const st = _courtMerge;
  if (!st || !st.rows || !st.rows.length) return;
  const isZh = (STATE.lang === "zh-TW");
  const [labA, labB] = st.labels || ["", ""];
  const clean = (x) => String(x == null ? "" : x).replace(/[\t\r\n]+/g, " ").trim();
  const lines = [["順序", "組別", "藍隊", "紅隊"].join("\t")].concat(
    st.rows.map((r, i) => [i + 1, clean(r.t === 0 ? labA : labB), clean((r.m.blue || []).join(" & ")), clean((r.m.red || []).join(" & "))].join("\t"))
  );
  const text = lines.join("\n");
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text; ta.style.cssText = "position:fixed;opacity:0;";
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    showToast(isZh ? `已複製 ${st.rows.length} 局，可貼到 Excel 或 Word 表格` : `Copied ${st.rows.length} games`, "success");
  } catch (e) {
    showToast(isZh ? "複製失敗，請換瀏覽器再試" : "Copy failed", "error");
  }
}
window.copyCourtMerge = copyCourtMerge;


// 畫出 DUPR 視窗（切換中英文時也呼叫，保留已填的設定與號碼）
function renderDuprModal() {
  if (!_duprState) return;
  const tData = STATE.tournamentData;
  if (!tData || tData.id !== _duprState.tId) return;
  const { names, ids } = _duprState;
  const club = (tData.clubName || "").trim();

  let modal = document.getElementById("modal-dupr-export");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "modal-dupr-export";
    modal.className = "fixed inset-0 z-50 bg-stone-900/60 backdrop-blur-sm hidden flex items-center justify-center p-4";
    modal.addEventListener("click", e => { if (e.target === modal) closeDuprExport(); });
    document.body.appendChild(modal);
  }
  const isZh = STATE.lang === "zh-TW";
  modal.innerHTML = `
    <div class="glass-card rounded-2xl max-w-md w-full p-5 space-y-4 max-h-[85vh] overflow-y-auto">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="text-sm font-bold font-display">${isZh ? "DUPR 上傳檔" : "DUPR upload file"}</h3>
          <p class="text-[11px] sub-text">${isZh ? "填好每位選手的 DUPR 號碼，核對後下載。" : "Enter each player's DUPR ID, check, then download."}</p>
        </div>
        <button type="button" onclick="closeDuprExport()" class="sub-text hover:text-rose-500 text-lg leading-none">✕</button>
      </div>
      <div class="space-y-1.5">
        <div class="text-xs font-bold">${isZh ? "上傳設定" : "Upload settings"}</div>
        ${(() => {
          const st = _duprState.settings;
          const row = (label, html) => `<div class="flex items-center gap-2"><span class="w-24 shrink-0 text-xs">${label}</span>${html}</div>`;
          const cls = "flex-1 min-w-0 input-bg border rounded-lg px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none";
          return [
            row(isZh ? "比賽日期" : "Date", `<input type="date" id="dupr-set-date" value="${st.date}" max="${_duprState.today}" onchange="onDuprSettingInput()" class="${cls}" />`),
            row(isZh ? "計分方式" : "Scoring", `<select id="dupr-set-score" onchange="onDuprSettingInput()" class="${cls}">
              <option value="RALLY" ${st.scoreType === "RALLY" ? "selected" : ""}>${isZh ? "落地得分（Rally）" : "Rally"}</option>
              <option value="SIDEOUT" ${st.scoreType === "SIDEOUT" ? "selected" : ""}>${isZh ? "傳統發球得分（Side-out）" : "Side-out"}</option>
            </select>`),
            row(isZh ? "活動名稱" : "Event", `<input type="text" id="dupr-set-event" maxlength="100" value="${escapeHTML(st.event)}" oninput="onDuprSettingInput()" class="${cls}" />`),
            row(isZh ? "地點" : "Location", `<input type="text" id="dupr-set-location" maxlength="100" value="${escapeHTML(st.location)}" placeholder="${isZh ? "選填" : "Optional"}" oninput="onDuprSettingInput()" class="${cls}" />`)
          ].join("");
        })()}
      </div>
      <div class="space-y-1.5">
        <div class="text-xs font-bold">${isZh ? "選手 DUPR 號碼" : "Player DUPR IDs"}</div>
        ${names.map((n, i) => `
          <div class="flex items-center gap-2">
            <span class="w-24 shrink-0 text-xs truncate">${escapeHTML(n)}</span>
            <input type="text" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${isZh ? "6 碼" : "6 chars"}" data-dupr-idx="${i}"
              value="${escapeHTML(ids[n])}" oninput="onDuprIdInput(this)"
              style="text-transform:uppercase;font-family:ui-monospace,monospace"
              class="flex-1 min-w-0 input-bg border rounded-lg px-2.5 py-1.5 text-xs focus:border-emerald-500 focus:outline-none" />
            <span id="dupr-id-tip-${i}" class="w-16 shrink-0 text-[10px] text-rose-500"></span>
          </div>`).join("")}
      </div>
      <div class="space-y-1">
        <div class="text-xs font-bold" id="dupr-export-summary"></div>
        <div id="dupr-export-games"></div>
      </div>
      <p class="text-[11px] sub-text">${isZh ? "由 DUPR 社團負責人到 DUPR 網頁版「Import Matches via CSV」上傳；選手需是該社團成員或受邀選手。" : "A DUPR club organizer uploads this file on the DUPR website (Import Matches via CSV). Players must be club members or invited."}</p>
      <p id="dupr-export-msg" class="hidden text-xs font-bold text-rose-500"></p>
      <div class="flex gap-2">
        <button type="button" id="dupr-export-save" onclick="saveDuprIds()" class="flex-1 py-2.5 card-inner border rounded-xl text-xs font-bold hover:border-emerald-500/50 active:scale-95 transition">${isZh ? "儲存號碼" : "Save IDs"}</button>
        <button type="button" id="dupr-export-download" onclick="downloadDuprCsv()" class="flex-1 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-bold rounded-xl text-xs shadow-sm active:scale-95 transition">${isZh ? "下載 CSV" : "Download CSV"}</button>
      </div>
    </div>`;
  renderDuprGames();
}
window.rerenderDuprExportIfOpen = () => {
  const m = document.getElementById("modal-dupr-export");
  if (m && !m.classList.contains("hidden")) { renderDuprModal(); m.classList.remove("hidden"); }
};

function closeDuprExport() {
  const modal = document.getElementById("modal-dupr-export");
  if (modal) modal.classList.add("hidden");
}
window.closeDuprExport = closeDuprExport;

function onDuprIdInput(el) {
  if (!_duprState) return;
  const n = _duprState.names[Number(el.dataset.duprIdx)];
  _duprState.ids[n] = normalizeDuprId(el.value);
  renderDuprGames();
}
window.onDuprIdInput = onDuprIdInput;

function onDuprSettingInput() {
  if (!_duprState) return;
  const st = _duprState.settings;
  const v = id => (document.getElementById(id)?.value || "").trim();
  st.date = v("dupr-set-date");
  st.scoreType = v("dupr-set-score") === "SIDEOUT" ? "SIDEOUT" : "RALLY";
  st.event = v("dupr-set-event");
  st.location = v("dupr-set-location");
  const dEl = document.getElementById("dupr-set-date");
  const badDate = !/^\d{4}-\d{2}-\d{2}$/.test(st.date) || st.date > _duprState.today;
  if (dEl) dEl.classList.toggle("border-rose-500", badDate);
  const eEl = document.getElementById("dupr-set-event");
  if (eEl) eEl.classList.toggle("border-rose-500", !st.event);
}
window.onDuprSettingInput = onDuprSettingInput;

function renderDuprGames() {
  if (!_duprState) return;
  const isZh = STATE.lang === "zh-TW";
  const { games, ids, names } = _duprState;
  const dupIds = duprDuplicateIds(names, ids);
  document.querySelectorAll("#modal-dupr-export input[data-dupr-idx]").forEach(el => {
    const n = names[Number(el.dataset.duprIdx)];
    const v = ids[n] || "";
    const bad = (el.value.trim() && !isValidDuprId(v)) || dupIds.has(v);
    el.classList.toggle("border-rose-500", !!bad);
    const tip = document.getElementById(`dupr-id-tip-${el.dataset.duprIdx}`);
    if (tip) tip.textContent = !el.value.trim() ? "" : (!isValidDuprId(v) ? (isZh ? "要 6 碼英數" : "6 letters/digits") : (dupIds.has(v) ? (isZh ? "號碼重複" : "Duplicate") : ""));
  });
  const rows = games.map(g => ({ g, problem: duprGameProblem(g, ids, dupIds) }));
  const okCount = rows.filter(r => !r.problem).length;
  const sum = document.getElementById("dupr-export-summary");
  if (sum) sum.textContent = isZh ? `對戰：可上傳 ${okCount} 局，共 ${games.length} 局` : `Games: ${okCount} of ${games.length} ready`;
  const box = document.getElementById("dupr-export-games");
  if (box) box.innerHTML = rows.map(({ g, problem }) => `
    <div class="text-xs py-1 border-b border-stone-200/60 ${problem ? "text-rose-500" : ""}">
      #${escapeHTML(String(g.m.id))}　${g.blue.map(escapeHTML).join(" & ")} <b>${g.bs}:${g.rs}</b> ${g.red.map(escapeHTML).join(" & ")}
      ${problem ? `<div class="text-[11px]">${isZh ? "不會上傳" : "Skipped"}：${escapeHTML(problem)}</div>` : ""}
    </div>`).join("");
  const btn = document.getElementById("dupr-export-download");
  if (btn) { btn.disabled = okCount === 0; btn.classList.toggle("opacity-50", okCount === 0); }
}

// 視窗裡也顯示訊息（不只靠右下角提示），避免使用者以為按了沒反應
function duprMsg(text, isError) {
  const el = document.getElementById("dupr-export-msg");
  if (el) {
    el.textContent = text || "";
    el.classList.toggle("hidden", !text);
    el.classList.toggle("text-rose-500", !!isError);
    el.classList.toggle("text-emerald-600", !isError);
  }
  if (text) showToast(text, isError ? "warning" : "success");
}
function isLineInAppBrowser() {
  return /\bLine\//i.test(navigator.userAgent || "");
}

// 檢查號碼格式與重複；有問題時在視窗顯示並回傳 null
function duprCheckIds() {
  const isZh = STATE.lang === "zh-TW";
  const { ids, names } = _duprState;
  const invalid = names.filter(n => ids[n] && !isValidDuprId(ids[n]));
  if (invalid.length) {
    duprMsg((isZh ? "號碼要 6 碼英數，請修正：" : "IDs must be 6 letters/digits: ") + invalid.join(isZh ? "、" : ", "), true);
    return null;
  }
  const dupIds = duprDuplicateIds(names, ids);
  if (dupIds.size) {
    const who = names.filter(n => dupIds.has(ids[n]));
    duprMsg((isZh ? "同一個號碼填在不同人身上，請修正：" : "Same ID on different players: ") + who.join(isZh ? "、" : ", "), true);
    return null;
  }
  return dupIds;
}

// 把填好的號碼存到「這一場」（臨打也存），社團賽事另外記到社團；只寫有填的，不會清掉別人存過的
// 回傳存了幾位，失敗回傳 -1
async function duprSaveIds(dupIds) {
  const tData = STATE.tournamentData;
  if (!STATE.db || !tData || !_duprState) return 0;
  const club = (tData.clubName || "").trim();
  const { ids, names } = _duprState;
  const updates = {};
  let count = 0;
  names.forEach(n => {
    if (!isValidDuprId(ids[n]) || dupIds.has(ids[n])) return;
    updates[`dupr_event/${tData.id}/${duprKey(n)}`] = ids[n];
    if (club) updates[`club_dupr/${encodeClubKey(club)}/${duprKey(n)}`] = ids[n];
    count++;
  });
  if (!count) return 0;
  try { await update(ref(STATE.db), updates); return count; }
  catch (e) { console.error("儲存 DUPR 號碼失敗:", e); return -1; }
}

async function saveDuprIds() {
  const tData = STATE.tournamentData;
  if (!tData || !_duprState || _duprState.tId !== tData.id) return;
  const isZh = STATE.lang === "zh-TW";
  const dupIds = duprCheckIds();
  if (!dupIds) return;
  const btn = document.getElementById("dupr-export-save");
  if (btn) btn.disabled = true;
  const n = await duprSaveIds(dupIds);
  if (btn) btn.disabled = false;
  if (n < 0) duprMsg(isZh ? "儲存失敗，請稍後再試" : "Save failed, please try again", true);
  else if (n === 0) duprMsg(isZh ? "還沒有填任何號碼" : "No IDs entered yet", true);
  else { duprMsg("", false); showToast(isZh ? `已儲存 ${n} 位選手` : `Saved ${n} players`, "success"); }
}
window.saveDuprIds = saveDuprIds;

function openDuprInBrowser() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const url = `${window.location.origin}/?t=${encodeURIComponent(tData.id)}&dupr=1`;
  // 在 LIFF 裡用 liff.openWindow；一般 LINE 內建瀏覽器加 openExternalBrowser=1，LINE 會改用手機預設瀏覽器開
  try {
    if (window.liff && typeof liff.isInClient === "function" && liff.isInClient()) {
      liff.openWindow({ url, external: true });
      return;
    }
  } catch (e) { /* 改用下面的方式 */ }
  window.location.href = `${url}&openExternalBrowser=1`;
}
window.openDuprInBrowser = openDuprInBrowser;

async function downloadDuprCsv() {
  const tData = STATE.tournamentData;
  if (!tData || !_duprState || _duprState.tId !== tData.id) return;
  const isZh = STATE.lang === "zh-TW";
  const { games, ids, names, settings } = _duprState;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(settings.date) || settings.date > _duprState.today) {
    duprMsg(isZh ? "比賽日期不對（不能是未來的日期）" : "Invalid date (cannot be in the future)", true);
    return;
  }
  if (!settings.event) {
    duprMsg(isZh ? "請填活動名稱" : "Please enter an event name", true);
    return;
  }
  const dupIds = duprCheckIds();
  if (!dupIds) return;
  // 下載時也順便儲存
  if (await duprSaveIds(dupIds) < 0) {
    showToast(isZh ? "號碼儲存失敗，但仍會產生檔案" : "Could not save IDs; the file will still be created", "warning");
  }

  const ok = games.filter(g => !duprGameProblem(g, ids, dupIds));
  if (!ok.length) {
    duprMsg(isZh ? "沒有可以上傳的局，請先補齊選手號碼" : "No valid games yet. Please fill in the IDs.", true);
    return;
  }
  const skipped = games.length - ok.length;
  if (skipped > 0 && !confirm(isZh
    ? `有 ${skipped} 局不符合 DUPR 規定，不會放進檔案（畫面上標紅的局）。\n確定只下載可上傳的 ${ok.length} 局嗎？`
    : `${skipped} games don't meet DUPR rules and will be left out.\nDownload the ${ok.length} valid games?`)) return;
  const date = settings.date;
  const q = v => {
    // 去掉開頭的 = + - @，避免被試算表當成公式
    const s = String(v == null ? "" : v).replace(/^[=+\-@\s]+/, "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // 依 DUPR「Import Matches」CSV 範本（27 欄）；ExternalId、第 2～5 局留空；日期、計分方式、名稱、地點來自視窗裡的上傳設定
  const header = ["matchType", "event", "date",
    "playerA1", "playerA1DuprId", "playerA1ExternalId", "playerA2", "playerA2DuprId", "playerA2ExternalId",
    "playerB1", "playerB1DuprId", "playerB1ExternalId", "playerB2", "playerB2DuprId", "playerB2ExternalId",
    "teamAGame1", "teamBGame1", "teamAGame2", "teamBGame2", "teamAGame3", "teamBGame3",
    "teamAGame4", "teamBGame4", "teamAGame5", "teamBGame5", "location", "scoreType"];
  try { safeSetLocal(`pb_dupr_loc_${(tData.clubName || "").trim() || "_"}`, settings.location || ""); } catch (e) { }
  const scoreType = settings.scoreType;
  const eventName = settings.event;
  const venue = settings.location;
  const rows = ok.map(g => {
    const p = (arr, i) => arr[i] ? [arr[i], ids[arr[i]], ""] : ["", "", ""];
    return [g.blue.length === 2 ? "D" : "S", eventName, date,
      ...p(g.blue, 0), ...p(g.blue, 1), ...p(g.red, 0), ...p(g.red, 1),
      g.bs, g.rs, "", "", "", "", "", "", "", "", venue, scoreType].map(q).join(",");
  });
  // 不加 BOM：DUPR 讀檔時第一欄名稱要剛好是 matchType
  const csv = [header.join(","), ...rows].join("\r\n");
  const fileName = `DUPR_${tData.id}_${date}.csv`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });

  // LINE 內建瀏覽器無法下載檔案（號碼已在上面存好）：直接用手機瀏覽器開啟這場，並自動打開 DUPR 視窗
  if (isLineInAppBrowser()) {
    duprMsg("", false);
    openDuprInBrowser();
    return;
  }

  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  duprMsg(isZh ? `已下載 ${ok.length} 局的 DUPR 上傳檔` : `Downloaded ${ok.length} games`, false);
}
window.downloadDuprCsv = downloadDuprCsv;

function renderLobbySchedulePlans(tData) {
  const wrap = document.getElementById("lobby-schedule-plans-wrap");
  const container = document.getElementById("lobby-schedule-plans-container");
  const badge = document.getElementById("lobby-plans-count-badge");
  const hiddenInput = document.getElementById("lobby-selected-total-games");
  const startBtn = document.getElementById("btn-lobby-start-tournament");
  const practiceBtn = document.getElementById("btn-lobby-start-practice");
  if (!wrap || !container) return;

  const isZh = (STATE.lang === "zh-TW");
  const players = (tData.players || []).map(p => p.trim()).filter(Boolean);
  const isSingles = (tData.partnerType === "singles");
  const isTeamMode = !!(tData.isTeamMode || tData.partnerType === "fixed");
  const minUnits = (isSingles || isTeamMode) ? 2 : 4;
  const unitLabel = isTeamMode ? (isZh ? "隊" : "teams") : (isZh ? "人" : "players");
  const n = players.length;

  // 自由模式 / 練球 按鈕狀態控制 (只要有 1 人以上簽到隨時可開練)
  if (practiceBtn) {
    if (n >= 1) {
      practiceBtn.disabled = false;
      practiceBtn.classList.remove("opacity-50", "cursor-not-allowed");
      practiceBtn.innerHTML = `<span>${isZh ? `自由模式 (不排賽程，以目前 ${n} 人直接開打)` : `Free Play (${n} ${unitLabel})`}</span>`;
    } else {
      practiceBtn.disabled = true;
      practiceBtn.classList.add("opacity-50", "cursor-not-allowed");
      practiceBtn.innerHTML = `<span>${isZh ? '自由模式 (等待人員報名簽到)' : 'Free Play (waiting for players)'}</span>`;
    }
  }

  // 若人數不足自動排賽開賽門檻
  if (n < minUnits) {
    wrap.classList.add("hidden");
    if (startBtn) {
      startBtn.disabled = true;
      startBtn.classList.add("opacity-60", "cursor-not-allowed");
      const diff = minUnits - n;
      startBtn.innerHTML = `<span>${isZh ? (isTeamMode ? `等待隊伍報名中 (目前 ${n} 隊，尚差 ${diff} 隊開賽)` : `等待選手報名中 (目前 ${n} 人，尚差 ${diff} 人開賽)`) : `Waiting for players (${n}/${minUnits})...`}</span>`;
    }
    lucide.createIcons();
    return;
  }

  // 人數已達門檻，展開排賽方案選擇區 (無論建立時選平均模式或自由模式皆可自由切換)
  wrap.classList.remove("hidden");
  if (startBtn) {
    startBtn.disabled = false;
    startBtn.classList.remove("opacity-60", "cursor-not-allowed");
  }

  const durationHours = parseFloat(tData.durationHours) || 2.0;
  const totalMinutes = Math.round(durationHours * 60);

  // 計算輪播參數
  function gcd(a, b) { return b === 0 ? a : gcd(b, a % b); }
  const playersPerGame = (isSingles || isTeamMode) ? 2 : 4;
  const g = gcd(playersPerGame, n);
  const blockSize = n / g;
  const gamesPerBlock = playersPerGame / g;

  // 方案計算
  const allValidPlans = [];
  const maxB = Math.max(15, Math.ceil(totalMinutes / (8 * blockSize)) + 2);

  for (let b = 1; b <= maxB; b++) {
    const totalGames = b * blockSize;
    if (totalGames > 45) break;

    const avgMins = parseFloat((totalMinutes / totalGames).toFixed(1));
    if (avgMins >= 8.0 && avgMins <= 25.0) {
      allValidPlans.push({
        block: b,
        totalGames,
        gamesEach: b * gamesPerBlock,
        restEach: totalGames - (b * gamesPerBlock),
        avgMins,
        diffFromIdeal: Math.abs(avgMins - 14.0)
      });
    }
  }

  let plans = allValidPlans;
  if (plans.length === 0) {
    for (let b = 1; b <= 4; b++) {
      const totalGames = b * blockSize;
      const avgMins = parseFloat((totalMinutes / totalGames).toFixed(1));
      plans.push({
        block: b,
        totalGames,
        gamesEach: b * gamesPerBlock,
        restEach: totalGames - (b * gamesPerBlock),
        avgMins,
        diffFromIdeal: Math.abs(avgMins - 14.0)
      });
    }
  }

  plans.sort((a, b) => a.diffFromIdeal - b.diffFromIdeal);
  plans = plans.slice(0, 3).sort((a, b) => a.totalGames - b.totalGames);

  // 加上完整全循環方案 (若未在清單內且合適)
  const fullGames = getFullRoundRobinGames(n, isTeamMode, isSingles);
  const fullGamesEach = (isTeamMode || isSingles) ? (n - 1) : Math.round((fullGames * 4) / n);
  if (fullGames <= 36 && !plans.some(p => p.totalGames === fullGames)) {
    const fullAvgMins = parseFloat((totalMinutes / fullGames).toFixed(1));
    plans.push({
      block: "full",
      isFullCycle: true,
      totalGames: fullGames,
      gamesEach: fullGamesEach,
      restEach: fullGames - fullGamesEach,
      avgMins: fullAvgMins,
      diffFromIdeal: 99
    });
    plans.sort((a, b) => a.totalGames - b.totalGames);
  }

  // 當前選中的總局數
  let selectedGames = parseInt(hiddenInput?.value);
  if (!selectedGames || !plans.some(p => p.totalGames === selectedGames)) {
    let best = plans[0];
    let minD = Infinity;
    plans.forEach(p => {
      if (!p.isFullCycle && p.diffFromIdeal < minD) {
        minD = p.diffFromIdeal;
        best = p;
      }
    });
    selectedGames = best.totalGames;
    if (hiddenInput) hiddenInput.value = selectedGames;
  }

  if (badge) {
    badge.innerText = isZh ? `報名 ${n} ${unitLabel} · 預估 ${durationHours}h` : `${n} ${unitLabel} · ${durationHours}h`;
  }

  let html = "";
  plans.forEach((p, idx) => {
    const isSelected = (p.totalGames === selectedGames);
    const planName = p.isFullCycle
      ? (isZh ? "完整全循環" : "Full Cycle")
      : (idx === 0 ? (isZh ? "最適推薦" : "Recommended") : (isZh ? `方案 ${idx + 1}` : `Plan ${idx + 1}`));

    html += `
          <button type="button" onclick="selectLobbySchedulePlan(${p.totalGames})"
            class="p-2.5 sm:p-3 rounded-xl border-2 text-left transition cursor-pointer active:scale-95 flex flex-col justify-between gap-1.5 ${isSelected ? 'border-emerald-500 bg-emerald-500/10 shadow-sm' : 'border-stone-200 dark:border-slate-800 hover:border-emerald-500/40'}">
            <div class="flex items-center justify-between">
              <span class="text-[11px] font-bold ${isSelected ? 'text-emerald-600 dark:text-emerald-400' : 'sub-text'} flex items-center gap-1">
                ${isSelected ? '<i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i>' : '<i data-lucide="circle" class="w-3.5 h-3.5 opacity-40"></i>'}
                ${planName}
              </span>
              <span class="text-xs font-black font-mono text-emerald-600 dark:text-emerald-400">${isZh ? `共 ${p.totalGames} 局` : `${p.totalGames} games`}</span>
            </div>
            <div class="space-y-0.5">
              <div class="text-xs font-bold text-stone-800 dark:text-stone-200">
                ${isZh ? `每${unitLabel}各打 <strong class="text-emerald-600 dark:text-emerald-400">${p.gamesEach}</strong> 場` : `<strong class="text-emerald-600 dark:text-emerald-400">${p.gamesEach}</strong> each`}
              </div>
              <div class="text-[10px] sub-text flex items-center justify-between">
                <span>${isZh ? `休 ${p.restEach} 場` : `rest ${p.restEach}`}</span>
                <span>${isZh ? `約 ${Math.round(p.avgMins)} 分/局` : `~${Math.round(p.avgMins)} min/game`}</span>
              </div>
            </div>
          </button>
        `;
  });

  container.innerHTML = html;

  // 更新開賽按鈕文字
  const currentPlan = plans.find(p => p.totalGames === selectedGames);
  if (startBtn && currentPlan) {
    startBtn.innerHTML = `<i data-lucide="rocket" class="w-4 h-4"></i> <span>${isZh ? `依【${currentPlan.totalGames} 局方案 (每${unitLabel} ${currentPlan.gamesEach} 場)】平均模式開賽！` : `Start: ${currentPlan.totalGames} games (${currentPlan.gamesEach} each)`}</span>`;
  }

  lucide.createIcons();
}
window.renderLobbySchedulePlans = renderLobbySchedulePlans;

function selectLobbySchedulePlan(totalGames) {
  const hiddenInput = document.getElementById("lobby-selected-total-games");
  if (hiddenInput) hiddenInput.value = totalGames;
  if (STATE.tournamentData) {
    renderLobbySchedulePlans(STATE.tournamentData);
  }
}
window.selectLobbySchedulePlan = selectLobbySchedulePlan;

let PENDING_LOBBY_START_MODE = "schedule";

function promptConfirmStartTournament(startMode = "schedule") {
  const tData = STATE.tournamentData;
  if (!tData) return;

  const isZh = (STATE.lang === "zh-TW");
  const players = (tData.players || []).map(p => p.trim()).filter(Boolean);
  const isSingles = (tData.partnerType === "singles");
  const isTeamMode = !!(tData.isTeamMode || tData.partnerType === "fixed");
  const minUnits = (isSingles || isTeamMode) ? 2 : 4;
  const unitLabel = isTeamMode ? (isZh ? "隊" : "teams") : (isZh ? "人" : "players");
  const n = players.length;

  // 檢查開賽門檻
  if (startMode === "practice") {
    if (n < 1) {
      showToast(isZh ? "至少需 1 位選手才能開始練球！" : "Add at least 1 player to start!", "warning");
      return;
    }
  } else {
    if (n < minUnits) {
      showToast(
        isZh
          ? (isSingles ? `個人單打至少需 ${minUnits} 位選手！目前僅 ${n} 人。` : (isTeamMode ? `固定搭檔至少需 ${minUnits} 隊！目前僅 ${n} 隊。` : `雙打輪轉至少需 ${minUnits} 位參賽單位！目前僅 ${n} 人。`))
          : `At least ${minUnits} players required! Currently: ${n}`,
        "warning"
      );
      return;
    }
  }

  PENDING_LOBBY_START_MODE = startMode;
  const modal = document.getElementById("modal-confirm-start-tournament");
  if (!modal) {
    const confirmMsg = startMode === "practice"
      ? (isZh ? `🏓 確定要以目前 ${n} 人開啟自由練球模式嗎？\n（開賽後將結束報名接龍）` : `Start free play with ${n} ${unitLabel}?\n(Sign-up will close)`)
      : (isZh ? `🎯 確認全員到齊，正式排賽開打？\n（共 ${n} ${unitLabel}，開賽後將正式生成對戰賽程並結束報名）` : `Start the event with ${n} ${unitLabel}?`);
    if (confirm(confirmMsg)) {
      startTournamentFromLobby(startMode, true);
    }
    return;
  }

  const iconBox = document.getElementById("confirm-start-icon-box");
  const iconEl = document.getElementById("confirm-start-icon");
  const titleEl = document.getElementById("confirm-start-title");
  const subtitleEl = document.getElementById("confirm-start-subtitle");
  const summaryCard = document.getElementById("confirm-start-summary-card");
  const warningText = document.getElementById("confirm-start-warning-text");
  const confirmBtnText = document.getElementById("btn-execute-start-text");
  const cancelBtnText = document.getElementById("btn-cancel-start-text");

  if (cancelBtnText) {
    cancelBtnText.innerText = t("btnWaitCancel") || (isZh ? "再等等 / 取消" : "Wait / Cancel");
  }

  if (startMode === "practice") {
    if (iconBox) iconBox.className = "w-10 h-10 rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0";
    if (iconEl) iconEl.setAttribute("data-lucide", "activity");
    if (titleEl) titleEl.innerText = isZh ? "確認開啟自由模式？" : "Start in Free Play?";
    if (subtitleEl) subtitleEl.innerText = isZh ? "不排對戰賽程，以現有名冊直接暢打" : "Start playing freely with current players";
    if (summaryCard) {
      summaryCard.innerHTML = `
            <div class="flex items-center justify-between border-b border-stone-200/60 dark:border-slate-800/60 pb-2">
              <span class="sub-text">${isZh ? "目前名單" : "Players"}</span>
              <span class="font-bold font-mono text-emerald-600 dark:text-emerald-400">${n} ${unitLabel}</span>
            </div>
            <div class="flex items-center justify-between pt-1">
              <span class="sub-text">${isZh ? "比賽模式" : "Mode"}</span>
              <span class="font-bold text-teal-600 dark:text-teal-400">${isZh ? "自由練球 / 隨機暢打" : "Free Play"}</span>
            </div>
          `;
    }
    if (warningText) {
      warningText.innerHTML = `
            <i data-lucide="alert-triangle" class="w-3.5 h-3.5 shrink-0 text-amber-500"></i>
            <span>${isZh ? "開賽後將結束接龍報名，以目前名單直接開打。" : "Registration will close immediately."}</span>
          `;
    }
    if (confirmBtnText) confirmBtnText.innerText = isZh ? "確認開始自由練球" : "Start Free Mode";
  } else {
    const selectedLobbyGames = parseInt(document.getElementById("lobby-selected-total-games")?.value) || 0;
    const totalGames = selectedLobbyGames || tData.customTotalGames || 0;
    const durationHours = parseFloat(tData.durationHours) || 2.0;

    if (iconBox) iconBox.className = "w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0";
    if (iconEl) iconEl.setAttribute("data-lucide", "rocket");
    if (titleEl) titleEl.innerText = isZh ? "確認全員到齊，排賽開打？" : "Ready to Start?";
    if (subtitleEl) subtitleEl.innerText = isZh ? "即將正式生成賽程並鎖定報名" : "Games will be scheduled and sign-up will close";

    const previewList = players.slice(0, 5).join("、") + (n > 5 ? ` 等共 ${n} ${isTeamMode ? "隊" : "人"}` : "");

    if (summaryCard) {
      summaryCard.innerHTML = `
            <div class="flex items-center justify-between border-b border-stone-200/60 dark:border-slate-800/60 pb-2">
              <span class="sub-text">${isZh ? "參賽人數" : "Players"}</span>
              <span class="font-bold font-mono text-emerald-600 dark:text-emerald-400">${n} ${unitLabel}</span>
            </div>
            <div class="flex items-center justify-between border-b border-stone-200/60 dark:border-slate-800/60 pb-2 pt-1">
              <span class="sub-text">${isZh ? "預計時長" : "Duration"}</span>
              <span class="font-bold font-mono">${durationHours} ${isZh ? "小時" : "hours"}</span>
            </div>
            <div class="flex items-center justify-between border-b border-stone-200/60 dark:border-slate-800/60 pb-2 pt-1">
              <span class="sub-text">${isZh ? "排賽方案" : "Schedule"}</span>
              <span class="font-bold text-emerald-600 dark:text-emerald-400">${totalGames > 0 ? (isZh ? `預計共 ${totalGames} 局` : `${totalGames} Games`) : (isZh ? "智慧循環排賽" : "Fair Cycle")}</span>
            </div>
            <div class="pt-1 text-[11px] sub-text truncate" title="${escapeHTML(players.join(', '))}">
              <span>👥 ${escapeHTML(previewList)}</span>
            </div>
          `;
    }
    if (warningText) {
      warningText.innerHTML = `
            <i data-lucide="alert-triangle" class="w-3.5 h-3.5 shrink-0 text-amber-500"></i>
            <span>${isZh ? "開賽後將關閉接龍報名，請確認全員皆已到齊！" : "Sign-up will close. Confirm all players have arrived!"}</span>
          `;
    }
    if (confirmBtnText) confirmBtnText.innerText = isZh ? "確認全員到齊，開賽！" : "Start Event";
  }

  modal.classList.remove("hidden");
  lucide.createIcons();
}
window.promptConfirmStartTournament = promptConfirmStartTournament;

function closeConfirmStartModal() {
  const modal = document.getElementById("modal-confirm-start-tournament");
  if (modal) modal.classList.add("hidden");
}
window.closeConfirmStartModal = closeConfirmStartModal;

async function executeStartTournamentConfirmed() {
  closeConfirmStartModal();
  await startTournamentFromLobby(PENDING_LOBBY_START_MODE, true);
}
window.executeStartTournamentConfirmed = executeStartTournamentConfirmed;

async function startTournamentFromLobby(startMode = 'schedule', confirmed = false) {
  if (!confirmed) {
    promptConfirmStartTournament(startMode);
    return;
  }
  const tData = STATE.tournamentData;
  if (!tData || !tData.id) return;

  const isZh = (STATE.lang === "zh-TW");
  const players = (tData.players || []).map(p => p.trim()).filter(Boolean);
  const isSingles = (tData.partnerType === "singles");
  const isTeamMode = !!(tData.isTeamMode || tData.partnerType === "fixed");
  const minUnits = (isSingles || isTeamMode) ? 2 : 4;

  // 1. 若點選「自由練球 / 暢打」
  if (startMode === 'practice') {
    if (players.length < 1) {
      showToast(isZh ? "至少需 1 位選手才能開始練球！" : "Add at least 1 player to start!", "warning");
      return;
    }

    tData.tournamentMode = "free";
    tData.isPracticeMode = true;
    tData.matches = [];
    tData.status = "active";
    tData.startedAt = new Date().toISOString();

    saveToLocalTournaments(tData);
    if (STATE.db) {
      await set(ref(STATE.db, `tournaments/${tData.id}`), tData);
    }

    renderLiveUI(tData);
    return;
  }

  // 2. 若點選「平均模式開賽」
  if (players.length < minUnits) {
    showToast(
      isZh
        ? (isSingles ? `個人單打至少需 ${minUnits} 位選手！目前僅 ${players.length} 人。` : (isTeamMode ? `固定搭檔至少需 ${minUnits} 隊！目前僅 ${players.length} 隊。` : `雙打輪轉至少需 ${minUnits} 位參賽單位！目前僅 ${players.length} 人。`))
        : `At least ${minUnits} players required! Currently: ${players.length}`,
      "warning"
    );
    return;
  }

  tData.tournamentMode = "fair";
  tData.isPracticeMode = false;

  const startBtn = document.getElementById("btn-lobby-start-tournament");
  const originalBtnHtml = startBtn ? startBtn.innerHTML : "開賽";
  if (startBtn) {
    startBtn.disabled = true;
    startBtn.classList.add("opacity-60", "cursor-not-allowed");
    startBtn.innerHTML = `<i data-lucide="loader-2" class="w-4 h-4 animate-spin"></i> <span>${STATE.lang === "zh-TW" ? "排賽計算中..." : "Scheduling..."}</span>`;
    lucide.createIcons();
  }

  try {
    let matches = [];
    let backendSuccess = false;
    const duration = tData.durationHours || 2.0;
    const selectedLobbyGames = parseInt(document.getElementById("lobby-selected-total-games")?.value) || 0;
    const customTotalGames = selectedLobbyGames || tData.customTotalGames || 0;
    tData.customTotalGames = customTotalGames;
    const effectiveMode = "fair";

    // 8 人雙打打滿 14 局：直接在網頁用完美排法（搭檔各 1 次、對手各 2 次），不經雲端
    const usePerfectEight = !isSingles && !isTeamMode && players.length === 8 && customTotalGames === 14;

    if (effectiveMode !== "free") {
      if (!usePerfectEight) try {
        const format = isSingles ? "singles" : (isTeamMode ? "team" : "doubles");
        const res = await fetch(`${FUNCTIONS_BASE_URL}/generateSchedule`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            players: players,
            format: format,
            durationHours: duration,
            scheduleMode: effectiveMode,
            customTotalGames: customTotalGames,
            estMinsPerGame: 15
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.success && Array.isArray(data.matches)) {
            matches = data.matches;
            backendSuccess = true;
            console.info("%c[Scheduler] 報名房開賽計算成功, 場次: " + matches.length, "color: #10b981; font-weight: bold; font-size: 13px;");
          }
        }
      } catch (backendErr) {
        console.warn("[Scheduler] 雲端排程失敗，啟用前端離線備援:", backendErr);
      }

      if (!backendSuccess) {
        if (isSingles) {
          matches = generateSinglesSchedule(players, duration, 15, effectiveMode, customTotalGames);
        } else if (isTeamMode) {
          matches = generateTeamRoundRobinSchedule(players, customTotalGames);
        } else {
          matches = generateRoundRobinSchedule(players, duration, 15, effectiveMode, customTotalGames);
        }
      }
    }

    tData.matches = matches;
    tData.status = "active";
    tData.startedAt = new Date().toISOString();
    // 正式開賽進入計分板時，默認維持閱覽模式（防止誤觸比分）
    STATE.isViewerMode = true;

    saveToLocalTournaments(tData);
    if (STATE.db) {
      await set(ref(STATE.db, `tournaments/${tData.id}`), tData);
    }

    renderLiveUI(tData);

  } catch (err) {
    console.error("Start Tournament Error:", err);
    showToast(STATE.lang === "zh-TW" ? `❌ 開賽失敗: ${err.message || err}` : `❌ Failed to start: ${err.message || err}`, "error");
  } finally {
    if (startBtn) {
      startBtn.disabled = false;
      startBtn.classList.remove("opacity-60", "cursor-not-allowed");
      startBtn.innerHTML = originalBtnHtml;
      lucide.createIcons();
    }
  }
}
window.startTournamentFromLobby = startTournamentFromLobby;

function openEditDurationModal() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const input = document.getElementById("edit-duration-input");
  if (input) input.value = tData.durationHours || 2.0;
  const modal = document.getElementById("modal-edit-duration");
  if (modal) modal.classList.remove("hidden");
  lucide.createIcons();
}
window.openEditDurationModal = openEditDurationModal;

function closeEditDurationModal() {
  const modal = document.getElementById("modal-edit-duration");
  if (modal) modal.classList.add("hidden");
}
window.closeEditDurationModal = closeEditDurationModal;

function setQuickDuration(val) {
  const input = document.getElementById("edit-duration-input");
  if (input) input.value = val;
}
window.setQuickDuration = setQuickDuration;

async function saveTournamentDuration() {
  const tData = STATE.tournamentData;
  if (!tData || !tData.id) return;
  const input = document.getElementById("edit-duration-input");
  const val = parseFloat(input?.value);
  if (isNaN(val) || val <= 0 || val > 12) {
    showToast(STATE.lang === "zh-TW" ? "請輸入有效的比賽時數 (0.5 ~ 12 小時)" : "Please enter valid duration", "warning");
    return;
  }
  tData.durationHours = val;
  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      await update(ref(STATE.db, `tournaments/${tData.id}`), { durationHours: val });
    } catch (err) {
      console.error("Firebase update duration error:", err);
    }
  }
  closeEditDurationModal();
  renderLiveUI(tData);
}
window.saveTournamentDuration = saveTournamentDuration;

async function cancelRegistrationTournament() {
  const tId = STATE.currentTournamentId;
  if (!tId) return;
  const tData = STATE.tournamentData;
  const tName = tData ? tData.name : tId;
  const isZh = (STATE.lang === "zh-TW");
  if (!confirm(isZh ? `確定要取消並刪除「${tName}」嗎？\n報名名單會一起刪除，無法復原。` : `Cancel and delete "${tName}"?\nThe sign-up list will be deleted. This cannot be undone.`)) {
    return;
  }
  await deleteTournament(tId, true);
}
window.cancelRegistrationTournament = cancelRegistrationTournament;

async function completeTournamentAndReturn() {
  const tData = STATE.tournamentData;
  if (!tData) return;

  // 結束賽事全開放信任制（按下去有確認視窗）；不需要開「進階操作」
  if (!canScoreTournament(tData)) return;

  const uncompletedMatches = (tData.matches || []).filter(m => !m.completed && !m.voided);
  const uncompletedCount = uncompletedMatches.length;

  let confirmMsg = "";
  if (uncompletedCount > 0) {
    confirmMsg = STATE.lang === "zh-TW"
      ? `目前尚有 ${uncompletedCount} 場比賽未完成，確定要提早結束並將賽事歸檔嗎？`
      : `${uncompletedCount} games not played yet. End early and archive?`;
  } else {
    confirmMsg = STATE.lang === "zh-TW"
      ? `⚠️ 完賽後分數凍結`
      : `⚠️ Scores freeze after finishing`;
  }

  if (!confirm(confirmMsg)) return;

  // 自動將所有未完賽且未取消的場次轉為「已取消 (voided)」
  if (uncompletedCount > 0) {
    (tData.matches || []).forEach(m => {
      if (!m.completed && !m.voided) {
        m.voided = true;
        m.completed = true;
        m.blueScore = null;
        m.redScore = null;
      }
    });
  }

  tData.status = "completed";
  tData.completedAt = Date.now();

  if (STATE.db) {
    try {
      const tRef = ref(STATE.db, `tournaments/${tData.id}`);
      await update(tRef, {
        status: "completed",
        completedAt: tData.completedAt,
        matches: tData.matches
      });
    } catch (err) {
      console.error("Complete tournament error:", err);
    }
  }
  saveToLocalTournaments(tData);
  navigateTo(STATE.lineUserId ? "activities" : "hub");
}
window.completeTournamentAndReturn = completeTournamentAndReturn;

// 進行中的局（還沒按「完賽」）：按 +1／−1 立刻同步給所有手機，但不標完賽，所以不影響排名與統計。
// 已完賽或已作廢的局：只改格子，要按「修改」才會送出（避免手滑改到已算進排名的結果）。
function stepMatchScore(matchId, side, delta) {
  const input = document.getElementById(`score-${side}-${matchId}`);
  if (!input || input.disabled) return;
  let prev = parseInt(input.value || "0", 10);
  if (isNaN(prev)) prev = 0;
  const val = Math.max(0, Math.min(99, prev + delta));
  input.value = val;
  if (val === prev) return;
  syncLiveScore(matchId, side, { delta: val - prev });
}
window.stepMatchScore = stepMatchScore;

// 直接在格子裡打數字（進行中的局）：離開格子時同步
function syncMatchScoreInput(matchId, side) {
  const input = document.getElementById(`score-${side}-${matchId}`);
  if (!input) return;
  let val = parseInt(input.value || "0", 10);
  if (isNaN(val)) val = 0;
  val = Math.max(0, Math.min(99, val));
  input.value = val;
  syncLiveScore(matchId, side, { value: val });
}
window.syncMatchScoreInput = syncMatchScoreInput;

// 把進行中的比分寫進資料庫。加減用資料庫的「累加」（兩支手機同時按 +1 也不會互相蓋掉），直接輸入則寫入該數字。
async function syncLiveScore(matchId, side, change) {
  const tObj = STATE.tournamentData;
  if (!tObj || !Array.isArray(tObj.matches) || !canScoreTournament(tObj)) return;
  const idx = tObj.matches.findIndex(m => m && m.id === matchId);
  if (idx === -1) return;
  const m = tObj.matches[idx];
  if (m.completed || m.voided) return; // 完賽或作廢的局不自動同步
  const field = side === "blue" ? "blueScore" : "redScore";
  const cur = m[field] != null ? Number(m[field]) : 0;
  const next = change.delta != null ? Math.max(0, Math.min(99, cur + change.delta)) : change.value;
  if (next === cur && m[field] != null) return;
  // 本機先更新，畫面不用等網路。只動被按的那一邊，另一邊留給另一支手機自己寫，才不會互相蓋掉
  m[field] = next;
  // 在主頁面手動改分數：大螢幕輔助記分的狀態作廢（清掉 sc），0 比 0 時才會重新出現三個記法按鈕
  const staleTv = !!m.sv || m.sc != null;
  if (staleTv) m.sc = null;
  qSave(tObj);
  if (!qDb()) return;
  try {
    const path = `tournaments/${tObj.id}/matches/${idx}/${field}`;
    const updates = { [path]: change.delta != null ? increment(change.delta) : next };
    if (staleTv) updates[`tournaments/${tObj.id}/matches/${idx}/sc`] = null;
    await update(ref(qDb()), updates);
  } catch (e) {
    console.error("Live score sync error:", e);
    showToast(STATE.lang === "zh-TW" ? "同步失敗，請檢查網路" : "Sync failed, check your network", "warning");
  }
}

// ==================== 左右互調 ====================
// 只調「顯示位置」（藍隊永遠是藍色），比分與隊伍資料不動，所以排名、文字賽報、DUPR 匯出都不受影響。
// 記在每一局的 flipped，操作者、場邊觀賽、大螢幕同步對調。
async function toggleMatchFlip(matchId) {
  const tObj = STATE.tournamentData;
  if (!tObj || !Array.isArray(tObj.matches)) return;
  if (!canScoreTournament(tObj)) {
    showToast(STATE.lang === "zh-TW" ? "賽事已完賽，無法修改" : "This event is finished", "warning");
    return;
  }
  const idx = tObj.matches.findIndex(m => m && m.id === matchId);
  if (idx === -1) return;
  const m = tObj.matches[idx];
  m.flipped = !(m.flipped === true);
  qSave(tObj);
  if (!tObj.local) renderLiveUI(tObj);
  if (_tv.active) renderTvScreen();
  if (!qDb()) return;
  try {
    await update(ref(qDb()), { [`tournaments/${tObj.id}/matches/${idx}/flipped`]: m.flipped });
  } catch (e) {
    console.error("Flip sync error:", e);
    showToast(STATE.lang === "zh-TW" ? "同步失敗，請檢查網路" : "Sync failed, check your network", "warning");
  }
}
window.toggleMatchFlip = toggleMatchFlip;

// ==================== 大螢幕（電視）模式 ====================
// 網址 ?t=賽事編號&screen=局號：全螢幕深色畫面，顯示這一局的隊名與超大比分。
// 平常畫面乾淨沒有按鈕；點一下畫面才浮出操作（−1／+1、完賽、左右互調、上一局／下一局），幾秒沒動作自動收起。
// 這一局完賽後先停 8 秒看結果，再自動跳到下一個還沒打完的局（自己手動切去看的局不會被自動跳走）。
let _tvFromUrl = (() => {
  try {
    const v = new URLSearchParams(window.location.search).get("screen");
    if (v === null) return null;
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : NaN; // NaN＝自動跟著目前這一局
  } catch (e) { return null; }
})();
const _tv = { active: false, pinId: null, doneId: null, doneAt: 0, timer: null, lock: null };

// 按「大螢幕」：電腦開新視窗（可拖到電視上）；手機（或視窗被擋住）直接在目前分頁切成大螢幕，再用手機投影
// ==================== 快速計分（純本機，不進資料庫） ====================
// 從「建立賽事」頁的「計分」進來：用一份只存在記憶體裡的假賽事（local: true）開大螢幕，
// 所有寫資料庫、存賽事列表的動作都跳過（qDb / qSave）。關掉大螢幕就消失，不留紀錄。
const qDb = () => (STATE.tournamentData && STATE.tournamentData.local ? null : STATE.db);
function qSave(tObj) { if (tObj && !tObj.local) saveToLocalTournaments(tObj); }
let _quickPrev = null;
function startQuickScore(blue, red) {
  const b = (blue || []).filter(Boolean), r = (red || []).filter(Boolean);
  if (!b.length || !r.length) return;
  _quickPrev = STATE.tournamentData || null;
  STATE.tournamentData = {
    id: "QUICK", name: STATE.lang === "zh-TW" ? "快速計分" : "Quick score", local: true, status: "live",
    players: [...b, ...r], matches: [{ id: 1, blue: b, red: r, blueScore: 0, redScore: 0, completed: false, voided: false }]
  };
  startTvScreen(1);
}
window.startQuickScore = startQuickScore;

// 「再來一局」：同樣兩隊、比分歸零、顯示左右對調（打完一局換邊），記法選擇沿用上一局
function tvNewGame() {
  const tObj = STATE.tournamentData;
  if (!tObj || !tObj.local) return;
  const ms = tObj.matches;
  const last = ms[ms.length - 1];
  const nm = { id: last.id + 1, blue: last.blue, red: last.red, blueScore: 0, redScore: 0, completed: false, voided: false, flipped: last.flipped !== true };
  if (last.sm) nm.sm = last.sm;
  if (last.sw != null) nm.sw = last.sw;
  if (last.tg != null) nm.tg = last.tg;
  if (last.sf != null) nm.sf = last.sf;
  ms.push(nm);
  _tv.pinId = nm.id; _tv.doneId = null;
  renderTvScreen();
}
window.tvNewGame = tvNewGame;

function openTvScreen(matchId) {
  tvTtOn = false;
  const tData = STATE.tournamentData;
  if (!tData) return;
  const url = `${window.location.origin}${window.location.pathname}?t=${encodeURIComponent(tData.id)}&screen=${encodeURIComponent(matchId)}`;
  const isPhone = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
  if (!isPhone) {
    let w = null;
    try { w = window.open(url, "zz-tv", "popup=yes,width=1280,height=720"); } catch (e) { w = null; }
    if (w) return;
  }
  try { window.history.replaceState(window.history.state, "", `${window.location.pathname}?t=${encodeURIComponent(tData.id)}&screen=${encodeURIComponent(matchId)}`); } catch (e) { /* 網址整理失敗不影響 */ }
  startTvScreen(matchId);
}
window.openTvScreen = openTvScreen;

async function requestTvWakeLock() {
  try { if (navigator.wakeLock && !_tv.lock) _tv.lock = await navigator.wakeLock.request("screen"); } catch (e) { _tv.lock = null; }
}
document.addEventListener("visibilitychange", () => {
  if (_tv.active && document.visibilityState === "visible") { _tv.lock = null; requestTvWakeLock(); }
});
window.addEventListener("resize", () => { if (_tv.active) renderTvScreen(); });
window.addEventListener("orientationchange", () => { if (_tv.active) setTimeout(renderTvScreen, 150); });

function startTvScreen(pinId) {
  const root = document.getElementById("tv-screen");
  if (!root) return;
  _tv.active = true;
  _tv.pinId = Number.isFinite(pinId) ? pinId : null;
  _tv.doneId = null;
  _tv.doneAt = 0;
  root.classList.remove("hidden");
  tvTryLandscape();
  requestTvWakeLock(); // 讓螢幕不要自動休眠
  renderTvScreen();
}

function closeTvScreen() {
  tvTtOn = false;
  tvHoldEnd();
  _tv.active = false;
  clearTimeout(_tv.timer);
  try { if (_tv.lock) _tv.lock.release(); } catch (e) { /* 忽略 */ }
  _tv.lock = null;
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) { /* 忽略 */ }
  document.getElementById("tv-screen")?.classList.add("hidden");
  try {
    const u = new URL(window.location.href);
    u.searchParams.delete("screen");
    window.history.replaceState(window.history.state, "", u.pathname + u.search);
  } catch (e) { /* 網址整理失敗不影響 */ }
  if (STATE.tournamentData && STATE.tournamentData.local) { STATE.tournamentData = _quickPrev; _quickPrev = null; return; } // 快速計分：丟掉假賽事，不留紀錄
  if (STATE.tournamentData) renderLiveUI(STATE.tournamentData);
}
window.closeTvScreen = closeTvScreen;

// 大螢幕的「完賽」鈕：用目前比分直接完賽（不用退出去賽程頁按）。0:0 時先問一次。
async function tvFinish() {
  const tObj = STATE.tournamentData;
  const { cur } = tvCurrentMatch();
  if (!tObj || !cur || cur.completed || !canScoreTournament(tObj)) return;
  const isZh = STATE.lang === "zh-TW";
  const bs = cur.blueScore != null ? Number(cur.blueScore) : 0;
  const rs = cur.redScore != null ? Number(cur.redScore) : 0;
  // 完賽後大螢幕就不能再記分，所以每次都先顯示比數確認
  if (!confirm(isZh ? `目前比分 ${bs} : ${rs}，確定要完賽嗎？` : `Score ${bs} : ${rs}. Finish this game?`)) return;
  const idx = tObj.matches.findIndex(m => m.id === cur.id);
  if (idx === -1) return;
  const m = tObj.matches[idx];
  m.blueScore = bs; m.redScore = rs; m.completed = true; m.voided = false; m.sc = null;
  qSave(tObj);
  renderTvScreen();
  if (!tObj.local) showToast(isZh ? "本局完賽" : "Game finished", "success");
  if (qDb()) {
    try {
      const base = `tournaments/${tObj.id}/matches/${idx}`;
      await update(ref(qDb()), { [`${base}/blueScore`]: bs, [`${base}/redScore`]: rs, [`${base}/completed`]: true, [`${base}/voided`]: false, [`${base}/sc`]: null });
    } catch (e) {
      console.error("Save score error:", e);
      showToast(isZh ? "雲端同步失敗，已存至本地" : "Cloud sync failed, saved locally", "warning");
    }
  }
}
window.tvFinish = tvFinish;

// 完賽後勾勾變成的右箭頭：馬上跳到下一個還沒打完的局（不用等自動跳）
function tvNext() {
  const { ms, cur } = tvCurrentMatch();
  const nxt = ms.find(m => !m.completed && (!cur || m.id !== cur.id));
  if (!nxt) return;
  _tv.pinId = nxt.id; _tv.doneId = null;
  renderTvScreen();
}
window.tvNext = tvNext;

// 進大螢幕時盡量全螢幕（橫放、直放都能用，所以不再鎖定方向）
function tvTryLandscape() {
  try {
    const el = document.documentElement;
    if (!el.requestFullscreen || document.fullscreenElement) return;
    const p = el.requestFullscreen();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* 忽略 */ }
}

// 目前大螢幕顯示的那一局
function tvCurrentMatch() {
  const ms = ((STATE.tournamentData && STATE.tournamentData.matches) || []).filter(m => m && !m.voided);
  let cur = ms.find(m => m.id === _tv.pinId);
  if (!cur) cur = ms.find(m => !m.completed) || ms[ms.length - 1];
  return { ms, cur };
}

function tvStep(side, delta) {
  const { cur } = tvCurrentMatch();
  if (!cur || cur.completed) return;
  const v = side === "blue" ? cur.blueScore : cur.redScore;
  if (delta < 0 && !(Number(v) > 0)) return; // 0 分不能再減（避免資料庫出現負數）
  if (delta > 0 && Number(v) >= 99) return;
  // 開局第一分用「直接填入」：記下這一局的記法，下一局才會沿用
  if (!cur.sm && tvScoreOf(cur, "blue") === 0 && tvScoreOf(cur, "red") === 0) {
    cur.sm = "manual";
    const tObj = STATE.tournamentData;
    const idx = tObj.matches.findIndex(x => x && x.id === cur.id);
    if (qDb() && idx !== -1) update(ref(qDb()), { [`tournaments/${tObj.id}/matches/${idx}/sm`]: "manual" }).catch(() => {});
  }
  syncLiveScore(cur.id, side, { delta });
  renderTvScreen(); // syncLiveScore 已先更新本機資料
}
window.tvStep = tvStep;

function tvFlip() {
  const { cur } = tvCurrentMatch();
  if (!cur || cur.completed) return;
  toggleMatchFlip(cur.id);
}
window.tvFlip = tvFlip;

// ==================== 大螢幕：落地得分／發球得分（輔助記分） ====================
// 只在大螢幕裡用，是「記憶輔助」：幫忙記得誰有球權、輪到誰發、現在幾比幾。App 本身的記分格子不變。
// 每一局開打前（0 比 0、還沒按先發球）可選三種記法，選擇存在這一局的 sm：
//   manual 手動（預設，沿用上一局的選擇）＝原本的 −1／+1；rally 落地得分；sideout 發球得分
// 進行中的狀態都存在這一局裡，所以重新整理或換一支手機看都接得上：
//   sv 有球權的隊（blue／red）、sn 第幾發球員（只有發球得分的雙打用，1 或 2）、si 目前發球的人（隊內第幾位）、
//   rb／rr 藍／紅隊「右半場」的人（隊內第幾位，預設第 2 位），hist 最近 10 步的紀錄（撤銷用，每步一串文字）
const TV_HIST_MAX = 10;
const tvOther = t => (t === "blue" ? "red" : "blue");
const tvNames = (m, t) => ((t === "blue" ? m.blue : m.red) || []).filter(Boolean);
const tvSize = (m, t) => (tvNames(m, t).length >= 2 ? 2 : 1);
const tvScoreOf = (m, t) => Number(t === "blue" ? m.blueScore : m.redScore) || 0;
// 這一局的輔助記分狀態還有效嗎？大螢幕每次動作都記下當時比分（sc）；如果之後有人在主頁面手動改了比分，
// 兩邊對不上，就視為狀態過期：改回 0 比 0 → 當成新的一局（重新顯示選記法與先發球）；改成別的分數 → 退回手動，避免誤報發球
const tvLive = m => !!m.sv && m.sc != null && m.sc === `${tvScoreOf(m, "blue")},${tvScoreOf(m, "red")}`;
function tvRc(m, t) { const v = t === "blue" ? m.rb : m.rr; return v === 0 || v === 1 ? v : 1; }
// 比分是雙數，發球的人站右半場；單數站左半場
function tvParityServer(m, t) { return tvSize(m, t) < 2 ? 0 : (tvScoreOf(m, t) % 2 === 0 ? tvRc(m, t) : 1 - tvRc(m, t)); }

// 乒乓（單打）：每發 2 球換發；打到 10 比 10 之後（總分 20 起）每球換發。誰發球只看第一個發球的隊與總分，所以「上一步」不會亂
function tvTtServer(m) {
  const first = m.sf === "red" ? "red" : "blue";
  const per = tvTtGoal(m) >= 21 ? 5 : 2;            // 每人連發幾球：11、15 分制 2 球；21 分制 5 球
  const dt = 2 * (tvTtGoal(m) - 1);                  // 雙方都到（目標−1）分之後每球換發
  const total = tvScoreOf(m, "blue") + tvScoreOf(m, "red");
  const idx = total >= dt ? (Math.floor(dt / per) + (total - dt)) % 2 : Math.floor(total / per) % 2;
  return idx === 0 ? first : tvOther(first);
}
const tvTtGoal = m => ([11, 15, 21].includes(Number(m.tg)) ? Number(m.tg) : 11);
// 每局幾分：沿用前面最近一個乒乓局的選擇，沒選過就是 11
function tvDefaultTg(cur, ms) {
  const i = ms.findIndex(m => m.id === cur.id);
  for (let k = i - 1; k >= 0; k--) if (ms[k] && ms[k].sm === "tt" && [11, 15, 21].includes(Number(ms[k].tg))) return Number(ms[k].tg);
  return 11;
}

// 沿用上一局的記法；前面都沒選過就是直接填入
function tvDefaultMode(cur, ms) {
  const i = ms.findIndex(m => m.id === cur.id);
  for (let k = i - 1; k >= 0; k--) if (ms[k] && ms[k].sm) return ms[k].sm;
  return "manual";
}
// 落地得分「得分後同隊換位」：沿用上一個落地得分那局的選擇，沒選過就是不換（0）
function tvDefaultSw(cur, ms) {
  const i = ms.findIndex(m => m.id === cur.id);
  for (let k = i - 1; k >= 0; k--) if (ms[k] && ms[k].sm === "rally" && ms[k].sw != null) return Number(ms[k].sw) === 1 ? 1 : 0;
  return 0;
}
const tvSnap = m => [tvScoreOf(m, "blue"), tvScoreOf(m, "red"), m.sv || "-", Number(m.sn) || 0, Number(m.si) || 0, tvRc(m, "blue"), tvRc(m, "red")].join(",");
function tvRestore(m, str) {
  const p = String(str).split(",");
  m.blueScore = Number(p[0]) || 0; m.redScore = Number(p[1]) || 0;
  m.sv = p[2] === "blue" || p[2] === "red" ? p[2] : undefined;
  m.sn = Number(p[3]) || 0; m.si = Number(p[4]) || 0;
  m.rb = Number(p[5]) === 0 ? 0 : 1; m.rr = Number(p[6]) === 0 ? 0 : 1;
}

// 改這一局的狀態：本機先改先畫，再一次寫進資料庫（比分與狀態同一筆，不會只寫一半）
function tvCommit(mutate, pushHist) {
  const tObj = STATE.tournamentData;
  const { cur } = tvCurrentMatch();
  if (!tObj || !cur || cur.completed || !canScoreTournament(tObj)) return;
  const idx = tObj.matches.findIndex(x => x && x.id === cur.id);
  if (idx === -1) return;
  const m = tObj.matches[idx];
  if (m.sv && !tvLive(m)) { m.sv = undefined; m.sn = 0; m.si = 0; m.hist = undefined; } // 比分被主頁面手動改過：舊的發球狀態作廢，重新開局
  const before = tvSnap(m);
  mutate(m);
  if (pushHist) {
    const h = Array.isArray(m.hist) ? m.hist.slice() : [];
    h.push(before);
    while (h.length > TV_HIST_MAX) h.shift();
    m.hist = h;
  }
  m.sc = `${tvScoreOf(m, "blue")},${tvScoreOf(m, "red")}`;
  qSave(tObj);
  renderTvScreen();
  if (!qDb()) return;
  const nz = v => (v === undefined || v === "" ? null : v);
  const base = `tournaments/${tObj.id}/matches/${idx}`;
  update(ref(qDb()), {
    [`${base}/blueScore`]: tvScoreOf(m, "blue"), [`${base}/redScore`]: tvScoreOf(m, "red"),
    [`${base}/sm`]: nz(m.sm), [`${base}/sw`]: nz(m.sw), [`${base}/sf`]: nz(m.sf), [`${base}/tg`]: nz(m.tg), [`${base}/sv`]: nz(m.sv), [`${base}/sn`]: nz(m.sn), [`${base}/si`]: nz(m.si),
    [`${base}/rb`]: nz(m.rb), [`${base}/rr`]: nz(m.rr), [`${base}/sc`]: m.sc,
    [`${base}/hist`]: Array.isArray(m.hist) && m.hist.length ? m.hist : null
  }).catch(e => {
    console.error("TV score sync error:", e);
    showToast(STATE.lang === "zh-TW" ? "同步失敗，請檢查網路" : "Sync failed, check your network", "warning");
  });
}

function tvPickMode(mode) {
  const { cur } = tvCurrentMatch();
  if (!cur || cur.completed || tvLive(cur)) return;
  tvCommit(m => { m.sm = mode; }, false);
}
window.tvPickMode = tvPickMode;

// 落地得分的下拉選項：得分後同隊要不要換位（只在開打前能改）
let tvSwOpen = false; // 下拉有沒有展開（只是畫面狀態，不存資料庫）
function tvToggleSw() { tvSwOpen = !tvSwOpen; renderTvScreen(); }
window.tvToggleSw = tvToggleSw;
// 乒乓：直接按 11／15／21 其中一顆＝選乒乓記法並設定每局幾分（只在開打前能改）
function tvPickTt(v) {
  const { cur } = tvCurrentMatch();
  if (!cur || cur.completed || tvLive(cur)) return;
  tvCommit(m => { m.sm = "tt"; m.tg = [11, 15, 21].includes(Number(v)) ? Number(v) : 11; }, false);
}
window.tvPickTt = tvPickTt;
function tvPickSwap(v) {
  tvSwOpen = false;
  const { cur } = tvCurrentMatch();
  if (!cur || cur.completed || tvLive(cur)) return;
  tvCommit(m => { m.sw = Number(v) === 1 ? 1 : 0; }, false);
}
window.tvPickSwap = tvPickSwap;

// 按「某隊先發球」：正式開打。發球得分的雙打，開局那一發算第 2 發球員（報 0-0-2）
function tvStart(team) {
  const { ms, cur } = tvCurrentMatch();
  if (!cur || cur.completed || tvLive(cur)) return;
  const mode = cur.sm || tvDefaultMode(cur, ms);
  if (mode === "manual") return;
  tvCommit(m => {
    m.sm = mode; m.sv = team;
    if (mode === "tt") { m.sf = team; m.tg = m.tg != null && [11, 15, 21].includes(Number(m.tg)) ? Number(m.tg) : tvDefaultTg(cur, ms); } // 乒乓：第一個發球的隊與每局幾分，之後誰發球由總分算出來
    if (mode === "rally") m.sw = m.sw != null ? (Number(m.sw) === 1 ? 1 : 0) : tvDefaultSw(cur, ms);
    m.sn = mode === "sideout" && tvSize(m, team) === 2 ? 2 : 0;
    m.si = tvSize(m, team) === 2 ? tvRc(m, team) : 0;
  }, true);
  tvLastSv = team;
  tvAnnounce();
}
window.tvStart = tvStart;

// 「得分 +1」。有球權的隊得分：同隊兩人換邊；落地得分裡沒球權的隊贏球：加一分並拿到球權
function tvScore(team) {
  tvCommit(m => {
    if (!m.sv) return;
    const serving = m.sv === team;
    if (!serving && m.sm === "sideout") return; // 發球得分：沒球權的隊不能直接加分
    const k = team === "blue" ? "blueScore" : "redScore";
    m[k] = Math.min(99, tvScoreOf(m, team) + 1);
    if (m.sm === "tt") {
      // 乒乓：每分都算；發球權由總分算。換發球員時，剛發完球的那隊換位（搭檔移到右半場準備接下一輪的球），
      // 新發球員是上一輪的接發球員（本來就站右半場）；發球與接發球都在右半場
      const old = m.sv, nv = tvTtServer(m);
      if (nv !== old) {
        if (tvSize(m, old) === 2) { const rk = old === "blue" ? "rb" : "rr"; m[rk] = 1 - tvRc(m, old); }
        m.sv = nv;
      }
      m.si = tvSize(m, m.sv) === 2 ? tvRc(m, m.sv) : 0;
      return;
    }
    if (serving) {
      // 發球得分一律換位；落地得分看選項：要換位＝兩人換邊、同一人繼續發；不換位＝沒人動，換成站在「單雙對應那一邊」的人發
      if (tvSize(m, team) === 2 && (m.sm === "sideout" || Number(m.sw) === 1)) { const rk = team === "blue" ? "rb" : "rr"; m[rk] = 1 - tvRc(m, team); }
      else if (tvSize(m, team) === 2) m.si = tvParityServer(m, team);
    } else {
      m.sv = team; m.sn = 0; m.si = tvParityServer(m, team);
    }
  }, true);
  tvAnnounce();
}
window.tvScore = tvScore;

// 發球得分：發球方輸了這一球。第 1 發球員輸 → 換同隊第 2 發球員；第 2 發球員輸（單打就是發球的人輸）→ 球權換對手
function tvFault() {
  tvCommit(m => {
    if (!m.sv || m.sm !== "sideout") return;
    const t = m.sv;
    if (tvSize(m, t) === 2 && Number(m.sn) === 1) { m.sn = 2; m.si = 1 - Number(m.si || 0); return; }
    const o = tvOther(t);
    m.sv = o; m.sn = tvSize(m, o) === 2 ? 1 : 0; m.si = tvSize(m, o) === 2 ? tvRc(m, o) : 0; // 換發後第一球一律右半場的人發
  }, true);
  tvAnnounce();
}
window.tvFault = tvFault;

// 「失分」：有球權的隊輸了這一球。落地得分＝對方加一分並拿到球權；發球得分＝換第二發球員或換邊（由報分與綠點呈現）
function tvLose() {
  const { cur } = tvCurrentMatch();
  if (!cur || !cur.sv) return;
  if (cur.sm === "rally" || cur.sm === "tt") tvScore(tvOther(cur.sv)); else tvFault();
}
window.tvLose = tvLose;

// 撤銷：退回最近一步（兩隊的撤銷都是同一件事）。退到開局前，三個記法按鈕與先發球按鈕會回來
function tvUndo() {
  const { cur } = tvCurrentMatch();
  if (!cur || !Array.isArray(cur.hist) || !cur.hist.length) return;
  const h = cur.hist.slice();
  const last = h.pop();
  tvCommit(m => { tvRestore(m, last); m.hist = h; }, false);
  tvLastSv = null; // 退一步後不判斷「換發」，避免亂報
  tvAnnounce();
}
window.tvUndo = tvUndo;

// 站位對不上現場時，點兩位選手中間的圖示，這一隊的左右（或上下）互換。不算一步，撤銷不會動到它
function tvSwapPlayers(team) {
  tvCommit(m => { const rk = team === "blue" ? "rb" : "rr"; m[rk] = 1 - tvRc(m, team); }, false);
}
window.tvSwapPlayers = tvSwapPlayers;

// 開打前的三個記法按鈕
// 隱藏的「乒乓」：長按左上角「第 N 局」3 秒才出現（再長按 3 秒收回），出現時蓋掉落地得分與發球得分兩個按鈕。
// 沒真的選它就只存在這次畫面，離開再進來就沒了；選了乒乓的局會記在 sm，所以那一局（與沿用它的下一局）一直看得到
let tvTtOn = false, tvHoldTimer = null, tvAudio = null;
// 切換成功的「儀式感」：震動（Android）、短短兩聲提示音、記法按鈕列閃一下，另外在 iPhone 上試著觸發 Safari 的開關觸感。
// iPhone 的網頁不能用 vibrate，提示音要在手指按下的那一刻先喚醒（瀏覽器規定要有點擊動作才能出聲）
function tvUnlockAudio() {
  // iPhone 的聲音環境放一陣子或被別的聲音打斷後會變成「interrupted」，只在 suspended 時喚醒會漏掉，
  // 第二次就沒聲音。所以每次按下都換一個新的、並收掉舊的（舊的不收，iPhone 最多只讓開幾個）
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    if (tvAudio) { try { tvAudio.close(); } catch (e) { /* 忽略 */ } }
    tvAudio = new C();
    tvAudio.resume();
    const buf = tvAudio.createBuffer(1, 1, 22050), src = tvAudio.createBufferSource(); // 播一格無聲的，iPhone 才算解鎖
    src.buffer = buf; src.connect(tvAudio.destination); src.start(0);
  } catch (e) { /* 忽略 */ }
}
function tvCeremony(on) {
  try { if (navigator.vibrate) navigator.vibrate(on ? [80, 40, 80, 40, 80, 40, 220] : [120, 60, 120]); } catch (e) { /* 忽略 */ }
  try { // 開啟：「遊戲升級」——快速琶音一路爬到高音，最後閃閃發亮的和弦（約 2 秒）；關閉：往下兩個音
    const ac = tvAudio;
    const tone = (f, t0, dur, type, vol) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.value = f; o.connect(g); g.connect(ac.destination);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.02);
    };
    const chord = (fs, t0, dur, type, vol) => fs.forEach(f => tone(f, t0, dur, type, vol / fs.length * 1.8));
    const play = () => {
      const t = ac.currentTime + 0.05;
      if (on) {
        [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760, 2093].forEach((f, j) => tone(f, t + j * 0.075, 0.14, "triangle", 0.09));
        [2093, 2637, 3136, 2637, 3136, 4186].forEach((f, j) => tone(f, t + 0.9 + j * 0.09, 0.5, "sine", 0.05));
        chord([523, 659, 784, 1047], t + 0.9, 1.2, "triangle", 0.12);
      } else {
        tone(784, t, 0.18, "triangle", 0.12);
        tone(523, t + 0.14, 0.25, "triangle", 0.12);
      }
    };
    if (ac) { if (ac.state === "running") play(); else ac.resume().then(play).catch(play); }
  } catch (e) { /* 忽略 */ }
  try { // iPhone Safari：點一下隱藏的開關會有觸感（不保證每台都有）
    let l = document.getElementById("tv-haptic");
    if (!l) {
      l = document.createElement("label");
      l.id = "tv-haptic";
      l.style.cssText = "position:fixed;left:-99px;top:-99px;opacity:0;pointer-events:none";
      l.innerHTML = '<input type="checkbox" switch>';
      document.body.appendChild(l);
    }
    l.click();
  } catch (e) { /* 忽略 */ }
  try { // 全螢幕：琥珀色閃光、三圈往外擴的光環、中間大字彈出
    const root = document.getElementById("tv-screen");
    if (root) {
      const fx = document.createElement("div");
      fx.className = "tv-fx";
      const isZh = STATE.lang === "zh-TW";
      fx.innerHTML = `<i></i><i></i><i></i><i></i><i></i><b>${on ? "ALLY MODE" : "PICKLEBALL"}</b>`;
      root.appendChild(fx);
      setTimeout(() => fx.remove(), 3800);
    }
  } catch (e) { /* 忽略 */ }
}
function tvHoldStart() {
  clearTimeout(tvHoldTimer);
  tvUnlockAudio();
  tvHoldTimer = setTimeout(() => {
    const { cur } = tvCurrentMatch();
    let on;
    if (cur && cur.sm === "tt" && !tvLive(cur) && !cur.completed) { tvTtOn = false; on = false; tvPickMode("manual"); } // 已選了乒乓：長按退回手動（三個記法按鈕回來）
    else { tvTtOn = !tvTtOn; on = tvTtOn; }
    renderTvScreen();
    tvCeremony(on);
    const m = document.querySelector("#tv-screen .tv-modes");
    if (m) { m.classList.add("tv-flash"); setTimeout(() => m.classList.remove("tv-flash"), 800); }
  }, 3000);
}
function tvHoldEnd() { clearTimeout(tvHoldTimer); }
window.tvHoldStart = tvHoldStart; window.tvHoldEnd = tvHoldEnd;
function tvModeBarHTML(mode, isZh, sw, tg) {
  if (tvTtOn || mode === "tt") { // 乒乓：不要有「手動」，直接 11／15／21 三顆
    return `<div class="tv-modes">${[11, 15, 21].map(v => `<button type="button" class="tv-mbtn${mode === "tt" && tg === v ? " on" : ""}" onclick="tvPickTt(${v})">${v}</button>`).join("")}</div>`;
  }
  const items = [["manual", isZh ? "手動" : "Manual"], ["rally", isZh ? "落地得分" : "Rally"], ["sideout", isZh ? "發球得分" : "Side-out"]];
  return `<div class="tv-modes">${items.map(([k, t]) => `<button type="button" class="tv-mbtn${k === mode ? " on" : ""}" onclick="tvPickMode('${k}')">${t}</button>`).join("")}</div>${mode === "rally" ? tvSwapOptHTML(sw, isZh) : ""}`;
}

// 落地得分的下拉：平常只有一行（得分後同隊換位：不換 ▾），點開後兩個選項，選中的用黃框，點選後收起
// 下拉：平常一行「標題：目前選項 ▾」，點開後是黃框選項按鈕，點選後收起
function tvOptHTML(lab, opts, sel, open, toggleFn, pickFn) {
  const cur = (opts.find(([v]) => v === sel) || opts[0])[1];
  const head = `<button type="button" class="tv-optbtn" onclick="${toggleFn}()"><span>${lab}</span><b>${cur}</b><i data-lucide="${open ? "chevron-up" : "chevron-down"}" class="w-4 h-4"></i></button>`;
  const list = open ? `<div class="tv-modes tv-optlist">${opts.map(([v, t]) => `<button type="button" class="tv-mbtn${sel === v ? " on" : ""}" onclick="${pickFn}(${v})">${t}</button>`).join("")}</div>` : "";
  return `<div class="tv-opt">${head}</div>${list}`;
}
function tvSwapOptHTML(sw, isZh) {
  return tvOptHTML(isZh ? "得分後同隊換位" : "Swap after point", [[0, isZh ? "不換" : "No"], [1, isZh ? "要換" : "Yes"]], sw ? 1 : 0, tvSwOpen, "tvToggleSw", "tvPickSwap");
}
// 一隊的選手：兩人照球場站位排（各隊自己的左／右半場），發球的人名字前有綠點，兩人中間是互換圖示
function tvPlayersHTML(cur, team, boardIdx, portrait, started) {
  const names = tvNames(cur, team);
  // 綠點的位置每個名字前面都留著，只有發球的人亮起來：換發球員時只有綠點在動，文字不會跟著跳
  const dot = i => `<i class="tv-dot${started && cur.sv === team && Number(cur.si) === i ? "" : " off"}"></i>`;
  // 綠點放在名字靠球網的那一側（左邊那隊在名字右邊，右邊那隊在名字左邊）：iPhone 橫拿時左右外緣會被瀏海擋住
  const dotFirst = !portrait && boardIdx === 1;
  const pn = i => `<span class="tv-pn">${dotFirst ? dot(i) : ""}<span class="tv-pt">${escapeHTML(names[i] || "")}</span>${dotFirst ? "" : dot(i)}</span>`;
  if (names.length < 2) return `<div class="tv-pls">${pn(0)}</div>`;
  const rc = tvRc(cur, team);
  const rightFirst = portrait ? boardIdx === 0 : boardIdx === 1; // 直放：上面那隊面向下，右手邊在螢幕左；橫放：左邊那隊面向右，右手邊在下
  const order = rightFirst ? [rc, 1 - rc] : [1 - rc, rc];
  const icon = portrait ? "arrow-left-right" : "arrow-up-down";
  return `<div class="tv-pls">${pn(order[0])}<button type="button" class="tv-swp" onclick="tvSwapPlayers('${team}')" aria-label="swap"><i data-lucide="${icon}" class="w-4 h-4"></i></button>${pn(order[1])}</div>`;
}

// 開打前（選先發球）與進行中的整塊版面；報分那一行放在版面下方
function tvV2BoardHTML(cur, mode, started, isZh, portrait) {
  const order = cur.flipped === true ? ["red", "blue"] : ["blue", "red"];
  const label = t => (isZh ? (t === "blue" ? "藍隊" : "紅隊") : (t === "blue" ? "Blue" : "Red"));
  const sideHTML = (team, bi) => {
    // 進行中：按鈕只在有球權的那一隊（得分／失分）；另一隊留空位，避免畫面跳動。「上一步」在右上角
    let acts;
    if (!started) {
      acts = `<button type="button" class="tv-abtn main" onclick="tvStart('${team}')">${isZh ? "發球" : "Serve"}</button>`;
    } else if (cur.sv === team) {
      acts = `<button type="button" class="tv-abtn main" onclick="tvScore('${team}')">${isZh ? "得分" : "Score"}</button><button type="button" class="tv-abtn main" onclick="tvLose()">${isZh ? "失分" : "Lose"}</button>`;
    } else {
      acts = `<button type="button" class="tv-abtn main" tabindex="-1" aria-hidden="true" style="visibility:hidden">&nbsp;</button>`;
    }
    return `<div class="tv-side ${team}${bi === 1 ? " second" : ""}">
      ${tvPlayersHTML(cur, team, bi, portrait, started)}
      <div class="tv-mid2"><div class="tv-score">${tvScoreOf(cur, team)}</div><div class="tv-acts">${acts}</div></div>
    </div>`;
  };
  return `<div class="tv-board">${sideHTML(order[0], 0)}<div class="tv-net"></div>${sideHTML(order[1], 1)}</div>`;
}

// 標準報分：發球方分數-接球方分數（發球得分的雙打再加第幾發球員）
function tvCallText(cur, mode) {
  const t = cur.sv, o = tvOther(t);
  let s = `${tvScoreOf(cur, t)}-${tvScoreOf(cur, o)}`;
  if (mode === "sideout" && tvSize(cur, t) === 2 && Number(cur.sn)) s += `-${Number(cur.sn)}`;
  return s;
}

// ===== 語音播報（瀏覽器內建的語音合成，不連網、不花錢）=====
// 開關存在這支手機（localStorage pb_tv_voice）；預設關閉。iPhone 規定要先點一下才能出聲，所以第一次打開時順便念一句試音
let tvLastSv = null; // 上一次播報時有球權的隊，用來判斷發球得分有沒有「換發」
const tvVoiceOn = () => { try { return localStorage.getItem("pb_tv_voice") === "1"; } catch (e) { return false; } };
function tvSpeak(text) {
  try {
    const ss = window.speechSynthesis;
    if (!ss) return;
    ss.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = STATE.lang === "zh-TW" ? "zh-TW" : "en-US";
    ss.speak(u);
  } catch (e) { /* 這支瀏覽器不支援就算了 */ }
}
const TV_ZH_DIG = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
function tvZhNum(n) {
  n = Math.max(0, Math.min(99, Number(n) || 0));
  if (n < 10) return TV_ZH_DIG[n];
  const t = Math.floor(n / 10), o = n % 10;
  return (t === 1 ? "" : TV_ZH_DIG[t]) + "十" + (o ? TV_ZH_DIG[o] : "");
}
// 念：發球方分數比接發方分數。發球得分的雙打加「一號發球／二號發球」，落地得分加「左邊發球／右邊發球」
// （發球的人站哪一半場；單打看分數單雙），球權換隊時前面加「換邊發球」。
// 不用「一發」「左側發」：語音會把「發」念成三聲、「側」念錯，都改成「發球」「邊」連著念才準
function tvAnnounce() {
  if (!tvVoiceOn()) return;
  const { cur } = tvCurrentMatch();
  if (!cur || !cur.sv || !tvLive(cur) || (cur.sm !== "rally" && cur.sm !== "sideout" && cur.sm !== "tt")) return;
  const isZh = STATE.lang === "zh-TW";
  const t = cur.sv, a = tvScoreOf(cur, t), b = tvScoreOf(cur, tvOther(t));
  const withSn = cur.sm === "sideout" && tvSize(cur, t) === 2 && Number(cur.sn);
  const changed = !!tvLastSv && tvLastSv !== t; // 球權換隊（發球得分、落地得分都報）
  tvLastSv = t;
  let right = a % 2 === 0;
  if (tvSize(cur, t) === 2) right = Number(cur.si || 0) === tvRc(cur, t);
  const tail = cur.sm === "rally" ? (isZh ? (right ? "，右邊發球" : "，左邊發球") : (right ? ", right side" : ", left side"))
    : withSn ? (isZh ? `，${tvZhNum(cur.sn)}號發球` : `, server ${cur.sn}`) : "";
  const tt = cur.sm === "tt";
  // 乒乓：分數、（換發時）「換發球」，最後念發球的人的名字
  const nm = tt ? String(tvNames(cur, t)[Number(cur.si) || 0] || "") : "";
  const txt = tt
    ? (isZh ? `${changed ? "交換，" : ""}${tvZhNum(a)}比${tvZhNum(b)}${nm ? `，${nm}發球` : ""}`
      : `${changed ? "Switch, " : ""}${a} to ${b}${nm ? `, ${nm} serving` : ""}`)
    : (isZh ? `${changed ? "換邊發球，" : ""}${tvZhNum(a)}比${tvZhNum(b)}${tail}`
      : `${changed ? "Side out. " : ""}${a} to ${b}${tail}`);
  tvSpeak(txt);
}
function tvToggleVoice() {
  const on = !tvVoiceOn();
  try { localStorage.setItem("pb_tv_voice", on ? "1" : "0"); } catch (e) {}
  if (on) tvSpeak(STATE.lang === "zh-TW" ? "播報已開啟" : "Voice on");
  else { try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {} }
  renderTvScreen();
}
window.tvToggleVoice = tvToggleVoice;

// 快速計分左上角顯示目前的記法（不寫第幾局）
function tvModeName(mode, isZh) {
  if (mode === "rally") return isZh ? "落地得分" : "Rally";
  if (mode === "sideout") return isZh ? "發球得分" : "Side-out";
  if (mode === "tt") return isZh ? "乒乓" : "Table tennis";
  return isZh ? "手動計分" : "Manual";
}

function renderTvScreen() {
  const root = document.getElementById("tv-screen");
  const tData = STATE.tournamentData;
  if (!_tv.active || !root || !tData) return;
  clearTimeout(_tv.timer);
  const isZh = STATE.lang === "zh-TW";
  const ms = (tData.matches || []).filter(m => m && !m.voided);
  let cur = ms.find(m => m.id === _tv.pinId);

  if (!cur) cur = ms.find(m => !m.completed) || ms[ms.length - 1];
  if (cur) _tv.pinId = cur.id; // 釘住這一局：完賽後停在結果，按右箭頭才換局（不自動跳）

  if (!cur) {
    root.innerHTML = `<div class="tv-wrap"><div class="tv-top"><span>${escapeHTML(tData.name || "")}</span><span></span>${tvButtonsHTML(0, 0, false, false)}</div>
      <div class="tv-empty">${isZh ? "還沒有賽程" : "No games yet"}</div></div>`;
    lucide.createIcons({ root });
    return;
  }

  const bs = cur.blueScore != null ? Number(cur.blueScore) : 0;
  const rs = cur.redScore != null ? Number(cur.redScore) : 0;
  const blueWon = !!cur.completed && bs > rs;
  const redWon = !!cur.completed && rs > bs;
  const canScore = !cur.completed;
  const side = (key, cls, arr, score, won) => `
    <div class="tv-side ${cls}${won ? " win" : ""}${canScore ? "" : " done"}">
      <div class="tv-names">${(arr || []).filter(Boolean).map(n => `<div>${escapeHTML(n)}</div>`).join("")}</div>
      <div class="tv-score">${score}</div>
      ${won ? `<div class="tv-win">WIN</div>` : ""}
      ${canScore ? `<div class="tv-ctrl tv-step">
        <button type="button" onclick="tvStep('${key}',-1)" class="tv-cbtn">−1</button>
        <button type="button" onclick="tvStep('${key}',1)" class="tv-cbtn plus">+1</button>
      </div>` : ""}
    </div>`;
  const blueHTML = side("blue", "blue", cur.blue, bs, blueWon);
  const redHTML = side("red", "red", cur.red, rs, redWon);

  // 記法：開打前（0 比 0、還沒按先發球）顯示三個選項；選落地／發球得分就換成輔助記分版面，直接填入維持原樣
  const started = canScore && tvLive(cur);
  const pregame = canScore && !started && bs === 0 && rs === 0;
  let mode = started ? (cur.sm || "rally") : (cur.sm || tvDefaultMode(cur, ms));
  if (!started && tvTtOn && mode !== "tt") mode = "manual"; // 乒乓按鈕出現時，沿用來的落地／發球得分不顯示，先當手動
  const isV2 = (started || pregame) && mode !== "manual";
  const portrait = !!(window.matchMedia && window.matchMedia("(orientation: portrait)").matches);
  const modeBar = pregame ? tvModeBarHTML(mode, isZh, cur.sw != null ? Number(cur.sw) === 1 : tvDefaultSw(cur, ms) === 1, [11, 15, 21].includes(Number(cur.tg)) ? Number(cur.tg) : tvDefaultTg(cur, ms)) : "";

  const nxt = ms.find(m => !m.completed && m.id !== cur.id);
  const joinNames = team => (team || []).filter(Boolean).join(" & ");
  let nextText = "";
  if (tData.local) nextText = "";
  else if (nxt) nextText = `${isZh ? "下一局" : "Next"}：${escapeHTML(joinNames(nxt.blue))}  vs  ${escapeHTML(joinNames(nxt.red))}`;
  else if (cur.completed) nextText = isZh ? "所有局數已完賽" : "All games finished";
  else nextText = isZh ? "最後一局" : "Last game";

  const curIdx = ms.findIndex(m => m.id === cur.id);
  root.innerHTML = `
    <div class="tv-wrap${isV2 ? " tv-v2" : ""}${modeBar && !isV2 ? " tv-pre" : ""}">
      <div class="tv-top">
        <span class="tv-title">${escapeHTML(tData.name || "")}</span>
        <span class="tv-game" onpointerdown="tvHoldStart()" onpointerup="tvHoldEnd()" onpointerleave="tvHoldEnd()" onpointercancel="tvHoldEnd()" oncontextmenu="return false">${tData.local ? tvModeName(mode, isZh) : `${isZh ? `第 ${Number(cur.id)} 局` : `Game ${Number(cur.id)}`}${cur.completed ? `<em>${isZh ? "本局結束" : "Final"}</em>` : ""}`}</span>
        ${tvButtonsHTML(curIdx, ms.length, true, canScore, isV2 && started, isV2, !!nxt, !!tData.local)}
      </div>
      ${modeBar}
      ${isV2 ? tvV2BoardHTML(cur, mode, started, isZh, portrait) : `<div class="tv-board">${cur.flipped === true ? redHTML + blueHTML : blueHTML + redHTML}</div>`}
      ${isV2 && started ? `<div class="tv-call">${tvCallText(cur, mode)}</div>` : ""}
      <div class="tv-next">${nextText}</div>
    </div>`;
  lucide.createIcons({ root });
}

function tvButtonsHTML(curIdx, total, showNav, canScore, showUndo, showVoice, hasNext, isLocal) {
  const undo = showUndo ? `
    <button type="button" onclick="tvUndo()" class="tv-btn" title="${STATE.lang === "zh-TW" ? "上一步" : "Undo"}" aria-label="${STATE.lang === "zh-TW" ? "上一步" : "Undo"}"><i data-lucide="undo-2" class="w-5 h-5"></i></button>` : "";
  const swap = canScore ? `
    <button type="button" onclick="tvFlip()" class="tv-btn" title="${STATE.lang === "zh-TW" ? "左右互調" : "Swap sides"}"><i data-lucide="arrow-left-right" class="w-5 h-5"></i></button>` : "";
  const von = tvVoiceOn();
  const voice = showVoice ? `
    <button type="button" onclick="tvToggleVoice()" class="tv-btn" title="${STATE.lang === "zh-TW" ? (von ? "關閉播報" : "開啟播報") : "Voice"}" aria-label="voice"><i data-lucide="${von ? "volume-2" : "volume-x"}" class="w-5 h-5"></i></button>` : "";
  return `<span class="tv-btns">${voice}${undo}${swap}
${canScore ? `<button type="button" onclick="tvFinish()" class="tv-btn" title="${STATE.lang === "zh-TW" ? "完賽" : "Finish"}" aria-label="${STATE.lang === "zh-TW" ? "完賽" : "Finish"}"><i data-lucide="check" class="w-5 h-5"></i></button>` : isLocal ? `<button type="button" onclick="tvNewGame()" class="tv-btn" title="${STATE.lang === "zh-TW" ? "再來一局" : "New game"}" aria-label="${STATE.lang === "zh-TW" ? "再來一局" : "New game"}"><i data-lucide="rotate-ccw" class="w-5 h-5"></i></button>` : hasNext ? `<button type="button" onclick="tvNext()" class="tv-btn" title="${STATE.lang === "zh-TW" ? "下一局" : "Next game"}" aria-label="${STATE.lang === "zh-TW" ? "下一局" : "Next game"}"><i data-lucide="arrow-right" class="w-5 h-5"></i></button>` : ""}
    <button type="button" onclick="closeTvScreen()" class="tv-btn" title="Close"><i data-lucide="x" class="w-5 h-5"></i></button>
  </span>`;
}

// ==================== 參賽代碼（A. 名字） ====================
// 開打後名單只會在後面新增（不會刪除或重排），所以用名單順序給字母，代號永遠不變。
// 第 27 人起接 AA、AB…
function playerCodeAt(i) {
  const L = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  return i < 26 ? L[i] : L[Math.floor(i / 26) - 1] + L[i % 26];
}

// 進階操作裡的「參賽代碼」按鈕：跳出視窗列出代碼與用代碼寫的對戰，附「複製」「關閉」（樣式同文字賽報）
function openRosterCodes() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const isZh = STATE.lang === "zh-TW";
  const players = tData.players || [];
  const codeOf = n => { const i = players.indexOf(n); return i < 0 ? n : playerCodeAt(i); };
  const side = arr => (arr || []).filter(Boolean).map(codeOf).join("+");
  const lines = [isZh ? `【參賽代碼】（${players.length}）` : `[PLAYER CODES] (${players.length})`];
  players.forEach((n, i) => lines.push(`${playerCodeAt(i)}. ${n}`));
  const ms = (tData.matches || []).filter(m => m);
  if (ms.length) {
    lines.push("", isZh ? "【對戰】" : "[GAMES]");
    ms.forEach(m => {
      const b = side(m.blue), r = side(m.red);
      if (m.voided) lines.push(` #${m.id}  ${b}  vs  ${r}${isZh ? "（取消）" : " (voided)"}`);
      else if (m.completed && m.blueScore != null && m.redScore != null) lines.push(` #${m.id}  ${b}  ${m.blueScore}:${m.redScore}  ${r}`);
      else lines.push(` #${m.id}  ${b}  vs  ${r}`);
    });
  }
  const text = lines.join("\n");
  if (typeof window.openReportModal === "function") {
    window.openReportModal({ title: isZh ? "參賽代碼" : "Player Codes", icon: "list-ordered", text, copyText: text, copiedMsg: isZh ? "代碼已複製！" : "Codes copied!" });
  }
}
window.openRosterCodes = openRosterCodes;

// 對戰卡片的隊名（第一位；第二位另外一行）。代碼改在「進階操作 > 參賽代碼」視窗看
function nameOrTeamCodes(team) {
  return escapeHTML(((team || []).filter(Boolean))[0] || "");
}

// 賽程列表一次只有一局進入記分（有 −1／+1、取消、完賽），其他局收成一行摘要，點一下才展開。
// 預設全部不選；點某一局選取，點其他地方（見下方的全頁監聽）或完賽／取消後取消選取。
const _expanded = { tid: null, id: null };
function expandMatchCard(matchId) {
  _expanded.tid = STATE.tournamentData && STATE.tournamentData.id;
  _expanded.id = matchId;
  if (STATE.tournamentData) renderLiveUI(STATE.tournamentData);
}
function collapseMatchCard() { expandMatchCard(-1); }
function resetExpandedMatch() { _expanded.id = null; } // 完賽／取消之後，取消選取，回到乾淨的比分卡
window.expandMatchCard = expandMatchCard;
window.collapseMatchCard = collapseMatchCard;

// 點到賽程卡片以外的地方：取消選取（用捕獲階段，趕在卡片自己的 onclick 重畫之前判斷，才不會誤判）
document.addEventListener("click", (e) => {
  if (_expanded.id == null || _expanded.id === -1) return;
  if (e.target.closest && e.target.closest("#matches-container, #tv-screen, .modal-overlay, [id^='modal-']")) return;
  _expanded.id = -1;
  if (STATE.tournamentData && document.getElementById("matches-container")) renderLiveUI(STATE.tournamentData);
}, true);

function renderMatchesList(matches, hasAdmin = false, canScore = false) {
  const container = document.getElementById("matches-container");
  const validMatches = (matches || []).filter(m => !m.voided);
  const doneCount = validMatches.filter(m => m.completed).length;
  document.getElementById("completed-count").innerText = `${doneCount} / ${validMatches.length} ${t("completedGamesBadge")}`;

  if (matches.length === 0) {
    const isPractice = STATE.tournamentData && (STATE.tournamentData.isPracticeMode || STATE.tournamentData.tournamentMode === "free");
    if (isPractice) {
      const isZh = STATE.lang === 'zh-TW';
      container.innerHTML = `
            <div class="glass-card rounded-2xl p-6 sm:p-8 text-center space-y-2 border">
              <p class="font-bold text-sm sm:text-base text-stone-900 dark:text-white">${isZh ? '自由模式進行中' : 'Free Play in Progress'}</p>
              <p class="sub-text text-xs">${isZh ? '點擊上方「進階操作」，可彈性加賽與結束今日練球' : 'Tap Advanced above to add games or end the event.'}</p>
            </div>
          `;
      lucide.createIcons();
      return;
    }

    container.innerHTML = `
          <div class="glass-card rounded-2xl p-6 sm:p-8 text-center space-y-2.5 border">
            <div class="w-12 h-12 rounded-2xl card-inner sub-text flex items-center justify-center mx-auto text-emerald-500 border shadow-sm">
              <i data-lucide="swords" class="w-6 h-6"></i>
            </div>
            <p class="font-bold text-sm sm:text-base">${STATE.lang === 'zh-TW' ? '尚未有賽程' : 'No games yet'}</p>
            <p class="sub-text text-xs">${hasAdmin ? (STATE.lang === 'zh-TW' ? '點擊上方「➕ 新增場次」開始開局記分！' : 'Tap "➕ Add Game" above to start!') : (STATE.lang === 'zh-TW' ? '請等待管理員開局...' : 'Waiting for host to start games...')}</p>
          </div>
        `;
    lucide.createIcons();
    return;
  }

  // 預設沒有任何一局被選到（單純看比分的人看到的是乾淨的比分卡）；點某一局才進入記分，點其他地方就取消選取
  let expandedId = -1;
  if (canScore) {
    const sameT = STATE.tournamentData && _expanded.tid === STATE.tournamentData.id;
    if (sameT && _expanded.id != null && matches.some(x => x.id === _expanded.id)) expandedId = _expanded.id;
  }

  const matchesHTML = matches.map((m, idx) => {
    const isDone = m.completed;
    const isVoided = m.voided;
    const flipped = m.flipped === true; // 左右互調：只改顯示位置
    const bScore = m.blueScore != null ? Number(m.blueScore) : null;
    const rScore = m.redScore != null ? Number(m.redScore) : null;
    const blueWon = isDone && bScore !== null && rScore !== null && bScore > rScore;
    const redWon = isDone && bScore !== null && rScore !== null && rScore > bScore;

    // 操作模式下：只有被選到的那一局顯示操作按鈕，其他局顯示成唯讀比分卡（跟觀賽模式一樣），點一下就切換過去
    const showAdmin = canScore && m.id === expandedId;

    // Score display: Editable inputs in Admin Mode with steppers, read-only scoreboard in Viewer Mode
    let scoreHTML = '';
    if (showAdmin) {
      // 左右互調只是顯示位置對調（藍隊永遠是藍色），資料不動，所以排名、賽報、DUPR 都不受影響
      const blueSide = `
              <!-- Blue Side -->
              <div class="p-3 sm:p-3.5 rounded-2xl bg-gradient-to-b from-blue-500/15 to-blue-500/5 border border-blue-500/30 space-y-2 flex flex-col justify-between shadow-sm">
                <div class="space-y-1 text-sm sm:text-base font-bold text-stone-900 dark:text-white tracking-wide">
                  <div class="truncate">${nameOrTeamCodes(m.blue)}</div>
                  ${m.blue[1] ? `<div class="truncate codes-hide">${escapeHTML(m.blue[1])}</div>` : ''}
                </div>
                <!-- Stepper Controls -->
                <div class="flex items-center justify-center gap-1.5 pt-1.5">
                  <button type="button" onclick="stepMatchScore(${Number(m.id)}, 'blue', -1)"  class="w-8 h-8 rounded-xl card-inner border flex items-center justify-center text-xs font-black sub-text hover:text-rose-500 hover:border-rose-500/40 active:scale-90 transition select-none shadow-sm">−1</button>
                  <input type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="99" id="score-blue-${Number(m.id)}" ${(!isDone && !isVoided) ? `onchange="syncMatchScoreInput(${Number(m.id)}, 'blue')"` : ''} value="${m.blueScore != null ? escapeHTML(m.blueScore) : ''}" placeholder="0" class="w-14 sm:w-16 input-bg border border-blue-500/40 rounded-xl py-1.5 text-center font-mono text-xl sm:text-2xl font-black focus:outline-none focus:border-blue-400 scoreboard-num shadow-inner" />
                  <button type="button" onclick="stepMatchScore(${Number(m.id)}, 'blue', 1)"  class="w-8 h-8 rounded-xl card-inner border flex items-center justify-center text-xs font-black sub-text hover:text-emerald-500 hover:border-emerald-500/40 active:scale-90 transition select-none shadow-sm">+1</button>
                </div>
              </div>
            `;
      const redSide = `
              <!-- Red Side -->
              <div class="p-3 sm:p-3.5 rounded-2xl bg-gradient-to-b from-rose-500/15 to-rose-500/5 border border-rose-500/30 space-y-2 flex flex-col justify-between shadow-sm">
                <div class="space-y-1 text-sm sm:text-base font-bold text-stone-900 dark:text-white tracking-wide">
                  <div class="truncate">${nameOrTeamCodes(m.red)}</div>
                  ${m.red[1] ? `<div class="truncate codes-hide">${escapeHTML(m.red[1])}</div>` : ''}
                </div>
                <!-- Stepper Controls -->
                <div class="flex items-center justify-center gap-1.5 pt-1.5">
                  <button type="button" onclick="stepMatchScore(${Number(m.id)}, 'red', -1)"  class="w-8 h-8 rounded-xl card-inner border flex items-center justify-center text-xs font-black sub-text hover:text-rose-500 hover:border-rose-500/40 active:scale-90 transition select-none shadow-sm">−1</button>
                  <input type="number" inputmode="numeric" pattern="[0-9]*" min="0" max="99" id="score-red-${Number(m.id)}" ${(!isDone && !isVoided) ? `onchange="syncMatchScoreInput(${Number(m.id)}, 'red')"` : ''} value="${m.redScore != null ? escapeHTML(m.redScore) : ''}" placeholder="0" class="w-14 sm:w-16 input-bg border border-rose-500/40 rounded-xl py-1.5 text-center font-mono text-xl sm:text-2xl font-black focus:outline-none focus:border-rose-400 scoreboard-num shadow-inner" />
                  <button type="button" onclick="stepMatchScore(${Number(m.id)}, 'red', 1)"  class="w-8 h-8 rounded-xl card-inner border flex items-center justify-center text-xs font-black sub-text hover:text-emerald-500 hover:border-emerald-500/40 active:scale-90 transition select-none shadow-sm">+1</button>
                </div>
              </div>
            `;
      scoreHTML = `
            <!-- Teams Grid (Admin Mode - Editable with Quick Stepper) -->
            <div class="grid grid-cols-2 gap-2 sm:gap-3">
              ${flipped ? redSide : blueSide}
              ${flipped ? blueSide : redSide}
            </div>
          `;
    } else {
      // Viewer Mode - Read Only Digital Scoreboard
      const hasBlueScore = m.blueScore != null;
      const hasRedScore = m.redScore != null;
      const isScored = isDone && hasBlueScore && hasRedScore;
      // 進行中的局（有人已經在記分、還沒完賽）：比分用藍／紅色清楚顯示，讓場邊的人看得到即時比分
      const isLive = !isDone && !isVoided && (hasBlueScore || hasRedScore);

      const blueSide = `
              <!-- Blue Side -->
              <div class="p-3 sm:p-3.5 rounded-2xl ${blueWon ? 'winner-card-blue bg-blue-500/20' : 'bg-blue-500/10'} border ${blueWon ? 'border-blue-500' : 'border-blue-500/25'} space-y-2 flex flex-col justify-between transition-all">
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-1">
                    <div class="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                      ${nameOrTeamCodes(m.blue)}
                    </div>
                    ${blueWon ? `<span class="text-[9px] px-1.5 py-0.5 rounded-full font-black bg-blue-500 text-white shrink-0 shadow-sm">WIN</span>` : ''}
                  </div>
                  ${m.blue[1] ? `
                  <div class="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate codes-hide">
                    ${escapeHTML(m.blue[1])}
                  </div>` : ''}
                </div>
                <div class="pt-1 text-center font-mono text-3xl sm:text-4xl font-black scoreboard-num ${blueWon ? 'text-blue-600 dark:text-blue-400 drop-shadow-sm scale-105' : isLive ? 'text-blue-600 dark:text-blue-400' : isScored ? 'sub-text opacity-70' : 'sub-text opacity-30'} transition-transform">
                  ${hasBlueScore ? escapeHTML(m.blueScore) : '0'}
                </div>
              </div>
            `;
      const redSide = `
              <!-- Red Side -->
              <div class="p-3 sm:p-3.5 rounded-2xl ${redWon ? 'winner-card-red bg-rose-500/20' : 'bg-rose-500/10'} border ${redWon ? 'border-rose-500' : 'border-rose-500/25'} space-y-2 flex flex-col justify-between transition-all">
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-1">
                    <div class="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate">
                      ${nameOrTeamCodes(m.red)}
                    </div>
                    ${redWon ? `<span class="text-[9px] px-1.5 py-0.5 rounded-full font-black bg-rose-500 text-white shrink-0 shadow-sm">WIN</span>` : ''}
                  </div>
                  ${m.red[1] ? `
                  <div class="text-sm sm:text-base font-bold text-stone-900 dark:text-white truncate codes-hide">
                    ${escapeHTML(m.red[1])}
                  </div>` : ''}
                </div>
                <div class="pt-1 text-center font-mono text-3xl sm:text-4xl font-black scoreboard-num ${redWon ? 'text-rose-600 dark:text-rose-400 drop-shadow-sm scale-105' : isLive ? 'text-rose-600 dark:text-rose-400' : isScored ? 'sub-text opacity-70' : 'sub-text opacity-30'} transition-transform">
                  ${hasRedScore ? escapeHTML(m.redScore) : '0'}
                </div>
              </div>
            `;
      scoreHTML = `
            <!-- Teams Grid (Viewer Mode - Digital Scoreboard with Winner Highlight) -->
            <div class="grid grid-cols-2 gap-2 sm:gap-3 ${isVoided ? 'opacity-50' : ''}">
              ${flipped ? redSide : blueSide}
              ${flipped ? blueSide : redSide}
            </div>
          `;
    }

    // Action / Status Footer
    let footerHTML = '';
    if (showAdmin) {
      // 已取消的局與已儲存的局相同：「取消」＋「修改」，分數可直接調整後按「修改」恢復
      const showEdit = isDone || isVoided;
      {
        footerHTML = `
              <div class="flex items-center justify-end gap-2 pt-1 border-t border-stone-200 dark:border-slate-800/60 text-[11px]">
                <div class="flex items-center gap-1.5 shrink-0">
                  <button onclick="toggleVoidMatch(${Number(m.id)})" class="px-3.5 py-1.5 font-bold rounded-xl text-xs transition flex items-center gap-1.5 active:scale-95 text-rose-500 hover:bg-rose-500/10 border border-rose-500/20" title="Void Game">
                    ${t("voidMatchBtn")}
                  </button>
                  <button onclick="saveMatchScore(${Number(m.id)})" class="px-3.5 py-1.5 font-bold rounded-xl text-xs transition flex items-center gap-1.5 shadow-sm active:scale-95 ${showEdit ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 border border-amber-500/30' : 'bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white dark:text-slate-950'}">
                    <i data-lucide="${showEdit ? 'edit-2' : 'check'}" class="w-3.5 h-3.5"></i> ${showEdit ? t("editScoreBtn") : t("saveScoreBtn")}
                  </button>
                </div>
              </div>
            `;
      }
    } else {
      // Viewer footer
      // 進行中的局不顯示狀態（沒有底部那一行）
      let statusBadge = '';
      if (isVoided) {
        statusBadge = `<span class="px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 font-bold border border-rose-500/20 text-[11px]">${t("voidedBadge")}</span>`;
      } else if (isDone) {
        statusBadge = `<span class="px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-bold border border-emerald-500/20 text-[11px]">${t("finishedBadge")}</span>`;
      }
      footerHTML = statusBadge ? `
            <div class="flex items-center justify-end gap-2 pt-1 border-t border-stone-200 dark:border-slate-800/60 text-[11px]">
              <div class="shrink-0 whitespace-nowrap">${statusBadge}</div>
            </div>
          ` : '';
    }

    return `
          <div ${(canScore && !showAdmin) ? `onclick="expandMatchCard(${Number(m.id)})" ` : ''}class="glass-card hover-lift rounded-2xl p-3.5 sm:p-4 border ${(canScore && !showAdmin) ? 'cursor-pointer ' : ''}${showAdmin ? '' : isVoided ? 'border-rose-500/30 bg-rose-500/5' : (isDone && !canScore) ? 'border-emerald-500/40 shadow-sm' : ''} transition space-y-3"${showAdmin ? ' style="border:2px solid #10b981;box-shadow:0 0 0 4px rgba(16,185,129,.2),0 12px 28px rgba(16,185,129,.28);transform:translateY(-3px)"' : ''}>
            <!-- Game Header -->
            <div class="flex items-center justify-between">
              <span ${showAdmin ? `onclick="collapseMatchCard()" style="padding:10px 28px 10px 4px;margin:-10px 0 -10px -4px" ` : ''}class="text-xs sm:text-sm font-display font-extrabold flex items-center gap-1.5 ${showAdmin ? 'cursor-pointer' : ''}">
                <span class="w-6 h-6 rounded-lg card-inner text-emerald-600 dark:text-emerald-400 text-xs flex items-center justify-center font-mono border font-black">${Number(m.id)}</span>
                ${STATE.lang === 'zh-TW' ? `第 ${Number(m.id)} 局` : `Game ${Number(m.id)}`}
                ${showAdmin ? '<i data-lucide="chevron-up" class="w-4 h-4 sub-text"></i>' : ''}
              </span>
              ${showAdmin ? `
              <div class="flex items-center gap-1.5">
                ${showAdmin ? `<button type="button" onclick="toggleMatchFlip(${Number(m.id)})" title="${STATE.lang === 'zh-TW' ? '左右互調（換場時按）' : 'Swap sides'}" class="card-inner border rounded-lg px-2 py-1 flex items-center active:scale-95 transition ${flipped ? 'text-emerald-600' : 'sub-text'}"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i></button>` : ''}
                <button type="button" onclick="event.stopPropagation(); openTvScreen(${Number(m.id)})" title="${STATE.lang === 'zh-TW' ? '大螢幕' : 'Screen'}" aria-label="${STATE.lang === 'zh-TW' ? '大螢幕' : 'Screen'}" class="card-inner border rounded-lg px-2 py-1 sub-text flex items-center active:scale-95 transition"><i data-lucide="monitor" class="w-3.5 h-3.5"></i></button>
              </div>` : ''}
            </div>

            ${scoreHTML}
            ${footerHTML}
          </div>
        `;
  }).join("");

  // 當所有有效場次已完成且尚未結算時，在列表底部呈現專屬的醒目完賽引導卡片
  let completionCardHTML = "";
  const isFinished = isTournamentFinished(STATE.tournamentData);
  const allScored = validMatches.length > 0 && validMatches.every(m => m.completed && m.blueScore !== null && m.redScore !== null);
  if (allScored && !isFinished && canScore) {
    const isZh = STATE.lang === "zh-TW";
    completionCardHTML = `
      <div class="glass-card rounded-2xl p-3 sm:p-4 border-2 border-amber-500/60 bg-gradient-to-r from-amber-500/15 via-amber-500/5 to-transparent flex items-center justify-between gap-3 shadow-lg">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-500 border border-amber-500/40 flex items-center justify-center shrink-0 shadow-sm">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" class="text-amber-500">
              <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
              <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
              <path d="M4 22h16"/>
              <path d="M10 14.66V17c0 .55-.45 1-1 1H7v4h10v-4h-2c-.55 0-1-.45-1-1v-2.34"/>
              <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" fill="#f59e0b" fill-opacity="0.3"/>
            </svg>
          </div>
          <h4 class="font-bold text-sm text-stone-900 dark:text-white leading-snug">${isZh ? "所有場次比分已登錄完成！" : "All games have been scored!"}</h4>
        </div>
        <button type="button" onclick="completeTournamentAndReturn()" class="shrink-0 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-md active:scale-95 transition cursor-pointer whitespace-nowrap">
          <i data-lucide="check-circle-2" class="w-4 h-4"></i> ${isZh ? "結束賽事" : "End Event"}
        </button>
      </div>
    `;
  }

  container.innerHTML = matchesHTML + completionCardHTML;

  lucide.createIcons();
}

async function toggleVoidMatch(matchId) {
  const tData = STATE.tournamentData;
  if (!tData || !tData.matches) return;
  if (!canScoreTournament(tData)) {
    showToast(STATE.lang === "zh-TW" ? "賽事已完賽，無法修改" : "This event is finished", "warning");
    return;
  }

  const match = tData.matches.find(m => m.id === matchId);
  if (!match) return;

  if (match.voided) {
    // 已經是取消狀態：要恢復請輸入分數後按「修改」
    showToast(STATE.lang === "zh-TW" ? "此局已取消，輸入分數後按「修改」即可恢復" : "Already voided. Enter scores and tap Edit to restore.", "success");
    return;
  }

  // 不跳確認視窗，直接取消，右下角提示
  match.voided = true;
  match.completed = true;
  match.blueScore = null;
  match.redScore = null;
  resetExpandedMatch();

  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      const matchIdx = tData.matches.findIndex(m => m.id === matchId);
      if (matchIdx !== -1) {
        const updates = {};
        updates[`tournaments/${tData.id}/matches/${matchIdx}/voided`] = match.voided;
        updates[`tournaments/${tData.id}/matches/${matchIdx}/completed`] = match.completed;
        updates[`tournaments/${tData.id}/matches/${matchIdx}/blueScore`] = match.blueScore;
        updates[`tournaments/${tData.id}/matches/${matchIdx}/redScore`] = match.redScore;
        await update(ref(STATE.db), updates);
      }
    } catch (e) {
      console.error("Firebase sync error:", e);
    }
  }

  renderLiveUI(tData);
  showToast(STATE.lang === "zh-TW" ? "已取消該場賽事" : "Game voided", "success");
}
window.toggleVoidMatch = toggleVoidMatch;

// ----------------------------------------------------
// LIVE VIEW: ADD MATCH (加打一局 / 增加場次)
// ----------------------------------------------------
// Helper: 判斷賽事是否為「固定隊伍 / 隊伍對抗賽」模式（每隊1單位，但不包括個人單打）
function getTournamentIsTeamMode(tData) {
  if (!tData) return false;
  if (tData.partnerType === "singles") return false;
  if (tData.partnerType === "fixed") return true;
  if (tData.isTeamMode !== undefined) return tData.isTeamMode;
  if (tData.matches && tData.matches.length > 0) {
    const firstMatch = tData.matches.find(m => !m.voided) || tData.matches[0];
    if (firstMatch && firstMatch.blue) {
      return firstMatch.blue.length === 1;
    }
  }
  return false;
}
window.getTournamentIsTeamMode = getTournamentIsTeamMode;

// Helper: 判斷每方是否僅有 1 個出賽欄位（單打 1v1 或 隊伍對抗 1v1）
function isSinglePlayerPerSide(tData) {
  if (!tData) return false;
  if (tData.partnerType === "singles") return true;
  return getTournamentIsTeamMode(tData);
}
window.isSinglePlayerPerSide = isSinglePlayerPerSide;

function setAddMatchFormat(format) {
  STATE.addMatchFormat = format;
  const isSingles = (format === "singles");

  const btnDoubles = document.getElementById("modal-btn-format-doubles");
  const btnSingles = document.getElementById("modal-btn-format-singles");
  const blue2 = document.getElementById("add-blue-2");
  const red2 = document.getElementById("add-red-2");

  const activeCls = "px-2.5 py-1 rounded-md text-xs font-semibold bg-white dark:bg-slate-700 text-amber-600 dark:text-amber-400 shadow-sm transition";
  const inactiveCls = "px-2.5 py-1 rounded-md text-xs font-semibold text-stone-500 dark:text-slate-400 hover:text-stone-800 dark:hover:text-slate-200 transition";

  if (btnDoubles) btnDoubles.className = isSingles ? inactiveCls : activeCls;
  if (btnSingles) btnSingles.className = isSingles ? activeCls : inactiveCls;

  if (blue2) {
    if (isSingles) {
      blue2.value = "";
      blue2.classList.add("hidden");
    } else {
      blue2.classList.remove("hidden");
    }
  }
  if (red2) {
    if (isSingles) {
      red2.value = "";
      red2.classList.add("hidden");
    } else {
      red2.classList.remove("hidden");
    }
  }

  renderAddMatchRosterChips();
}
window.setAddMatchFormat = setAddMatchFormat;

// 暫停排賽：保留歷史戰績，只是不被自動 / 隨機配對挑中
function getPausedPlayers(tData) {
  return Array.isArray(tData?.pausedPlayers) ? tData.pausedPlayers.filter(Boolean) : [];
}

function savePausedPlayers(tData, list) {
  tData.pausedPlayers = list;
  saveToLocalTournaments(tData);
  if (STATE.db && tData.id) {
    set(ref(STATE.db, `tournaments/${tData.id}/pausedPlayers`), list.length ? list : null)
      .catch(e => console.error("Firebase sync error:", e));
  }
}

function unpausePlayers(tData, names) {
  const paused = getPausedPlayers(tData);
  const next = paused.filter(p => !names.includes(p));
  if (next.length !== paused.length) savePausedPlayers(tData, next);
}

function toggleAddMatchPause(name) {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const paused = getPausedPlayers(tData);
  if (paused.includes(name)) {
    savePausedPlayers(tData, paused.filter(p => p !== name));
  } else {
    savePausedPlayers(tData, [...paused, name]);
    ["add-blue-1", "add-blue-2", "add-red-1", "add-red-2"].forEach(id => {
      const el = document.getElementById(id);
      if (el && el.value === name) el.value = "";
    });
  }
  renderAddMatchRosterChips();
}
window.toggleAddMatchPause = toggleAddMatchPause;

function renderAddMatchRosterChips() {
  const container = document.getElementById("modal-roster-chips");
  if (!container) return;

  const tData = STATE.tournamentData;
  if (!tData) return;

  const players = tData.players || [];
  const gamesCount = {};
  players.forEach(p => { gamesCount[p] = 0; });
  (tData.matches || []).filter(m => !m.voided).forEach(m => {
    (m.blue || []).concat(m.red || []).forEach(p => {
      if (gamesCount[p] !== undefined) gamesCount[p]++;
    });
  });

  const b1 = document.getElementById("add-blue-1")?.value || "";
  const b2 = document.getElementById("add-blue-2")?.value || "";
  const r1 = document.getElementById("add-red-1")?.value || "";
  const r2 = document.getElementById("add-red-2")?.value || "";

  const isZh = (STATE.lang === "zh-TW");
  const seated = {};
  if (b1) seated[b1] = { side: "blue", label: isZh ? "藍1" : "B1" };
  if (b2 && STATE.addMatchFormat !== "singles") seated[b2] = { side: "blue", label: isZh ? "藍2" : "B2" };
  if (r1) seated[r1] = { side: "red", label: isZh ? "紅1" : "R1" };
  if (r2 && STATE.addMatchFormat !== "singles") seated[r2] = { side: "red", label: isZh ? "紅2" : "R2" };

  const paused = getPausedPlayers(tData);
  const ordered = players.filter(p => !paused.includes(p)).concat(players.filter(p => paused.includes(p)));

  const html = ordered.map(p => {
    const count = gamesCount[p] || 0;
    const seatInfo = seated[p];
    const isPaused = paused.includes(p);
    let cls, inner;
    if (isPaused) {
      cls = "border-dashed border-stone-400/60 opacity-60 sub-text";
      inner = `<i data-lucide="pause" class="w-3 h-3"></i>
            <span style="text-decoration: line-through; text-decoration-style: double;">${escapeHTML(p)}</span>`;
    } else if (seatInfo) {
      cls = seatInfo.side === "blue"
        ? "bg-blue-500/20 text-blue-600 dark:text-blue-400 border-blue-500/40"
        : "bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/40";
      inner = `<span>${escapeHTML(p)}</span>
            <span class="text-[10px] font-mono opacity-80">${count}${isZh ? '場' : 'g'}</span>`;
    } else {
      cls = "card-inner sub-text hover:border-amber-500/60";
      inner = `<span>${escapeHTML(p)}</span>
            <span class="text-[10px] font-mono opacity-60">${count}${isZh ? '場' : 'g'}</span>`;
    }
    return `<button type="button" onclick="toggleAddMatchPause('${escapeJsAttr(p)}')"
            aria-pressed="${isPaused}"
            class="px-2 py-1 rounded-lg text-xs font-medium border transition flex items-center gap-1 active:scale-95 ${cls}">
            ${inner}
          </button>`;
  }).join("");

  container.innerHTML = html;
  lucide.createIcons({ root: container });
}
window.renderAddMatchRosterChips = renderAddMatchRosterChips;


// 下拉選單手動選人：選到暫停中的人就自動恢復
function onAddMatchSlotChange() {
  const tData = STATE.tournamentData;
  if (tData) {
    const chosen = ["add-blue-1", "add-blue-2", "add-red-1", "add-red-2"]
      .map(id => document.getElementById(id)?.value).filter(Boolean);
    unpausePlayers(tData, chosen);
  }
  renderAddMatchRosterChips();
}
window.onAddMatchSlotChange = onAddMatchSlotChange;

function clearAddMatchPlayers() {
  ["add-blue-1", "add-blue-2", "add-red-1", "add-red-2"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });
  renderAddMatchRosterChips();
}
window.clearAddMatchPlayers = clearAddMatchPlayers;


function randomPickAddMatchPlayers() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const paused = getPausedPlayers(tData);
  const players = (tData.players || []).filter(p => !paused.includes(p));
  const isSingles = (STATE.addMatchFormat === "singles");
  const minRequired = isSingles ? 2 : 4;
  if (players.length < minRequired) {
    showToast(STATE.lang === "zh-TW" ? `參賽單位不足 ${minRequired} 個！` : `Need at least ${minRequired} units!`, "warning");
    return;
  }

  for (let i = players.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [players[i], players[j]] = [players[j], players[i]];
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val || "";
  };

  if (isSingles) {
    setVal("add-blue-1", players[0]);
    setVal("add-blue-2", "");
    setVal("add-red-1", players[1]);
    setVal("add-red-2", "");
  } else {
    setVal("add-blue-1", players[0]);
    setVal("add-blue-2", players[1]);
    setVal("add-red-1", players[2]);
    setVal("add-red-2", players[3]);
  }
  renderAddMatchRosterChips();
}
window.randomPickAddMatchPlayers = randomPickAddMatchPlayers;

function autoPickAddMatchPlayers() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  const paused = getPausedPlayers(tData);
  const players = (tData.players || []).filter(p => !paused.includes(p));
  const isSingles = (STATE.addMatchFormat === "singles");
  const minRequired = isSingles ? 2 : 4;
  if (players.length < minRequired) {
    renderAddMatchRosterChips();
    return;
  }

  // 場次少優先（陸續到場也公平）：
  // 1) 總場數少的先上（含已排未打），中途加入的人會優先上場補回場數
  // 2) 同場數時，連打越久的越先休息；再來是休息最久的先上
  // 3) 雙打分隊：避開各自上一場的搭檔，並選同隊次數最少的組合
  const matches = (tData.matches || []).filter(m => m && !m.voided);
  const sideOf = m => (m.blue || []).concat(m.red || []);
  const gamesCount = {}, restCount = {}, streakCount = {};
  players.forEach(p => { gamesCount[p] = 0; restCount[p] = matches.length; streakCount[p] = 0; });
  matches.forEach(m => sideOf(m).forEach(p => { if (gamesCount[p] !== undefined) gamesCount[p]++; }));
  players.forEach(p => {
    for (let i = matches.length - 1; i >= 0; i--) {
      if (sideOf(matches[i]).includes(p)) { restCount[p] = matches.length - 1 - i; break; }
    }
    for (let i = matches.length - 1; i >= 0; i--) {
      if (!sideOf(matches[i]).includes(p)) break;
      streakCount[p]++;
    }
  });

  const need = isSingles ? 2 : 4;
  const tieBreak = new Map(players.map(p => [p, Math.random()]));
  players.sort((a, b) =>
    (gamesCount[a] - gamesCount[b]) ||
    (streakCount[a] - streakCount[b]) ||
    (restCount[b] - restCount[a]) ||
    (tieBreak.get(a) - tieBreak.get(b)));

  const picked = players.slice(0, need);
  players.length = 0;
  players.push(...picked);

  if (!isSingles) {
    const pairKey = (x, y) => [x, y].sort().join("\u0000");
    const pairCount = {}, lastPartner = {};
    matches.forEach(m => [m.blue || [], m.red || []].forEach(team => {
      if (team.length === 2) {
        const k = pairKey(team[0], team[1]);
        pairCount[k] = (pairCount[k] || 0) + 1;
        lastPartner[team[0]] = team[1];
        lastPartner[team[1]] = team[0];
      }
    }));
    const [a, b, c, d] = picked;
    const options = [[[a, b], [c, d]], [[a, c], [b, d]], [[a, d], [b, c]]];
    const cost = opt => opt.reduce((s, [x, y]) =>
      s + (pairCount[pairKey(x, y)] || 0) * 10 +
      (lastPartner[x] === y ? 100 : 0), 0);
    const scored = options.map(o => ({ o, c: cost(o), r: Math.random() }))
      .sort((p, q) => (p.c - q.c) || (p.r - q.r));
    const best = scored[0].o;
    players.length = 0;
    players.push(best[0][0], best[0][1], best[1][0], best[1][1]);
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.value = val || "";
  };

  if (isSingles) {
    setVal("add-blue-1", players[0]);
    setVal("add-blue-2", "");
    setVal("add-red-1", players[1]);
    setVal("add-red-2", "");
  } else {
    setVal("add-blue-1", players[0]);
    setVal("add-blue-2", players[1]);
    setVal("add-red-1", players[2]);
    setVal("add-red-2", players[3]);
  }
  renderAddMatchRosterChips();
}
window.autoPickAddMatchPlayers = autoPickAddMatchPlayers;

// 配對方式切換（場次少優先 / 隨機抽籤），按「產生」才填入座位
function setAddMatchPickMode(mode) {
  STATE.addMatchPickMode = (mode === "random") ? "random" : "fair";
  const isRandom = (STATE.addMatchPickMode === "random");
  const base = "py-2 px-3 rounded-xl border-2 text-xs font-bold transition flex items-center justify-center active:scale-95 shadow-sm";
  const fairBtn = document.getElementById("modal-btn-auto-pick");
  const randomBtn = document.getElementById("modal-btn-random-pick");
  if (fairBtn) fairBtn.className = `${isRandom ? "mode-btn-inactive" : "mode-btn-active"} ${base}`;
  if (randomBtn) randomBtn.className = `${isRandom ? "mode-btn-active" : "mode-btn-inactive"} ${base}`;
}
window.setAddMatchPickMode = setAddMatchPickMode;

function generateAddMatchPlayers() {
  if (STATE.addMatchPickMode === "random") randomPickAddMatchPlayers();
  else autoPickAddMatchPlayers();
}
window.generateAddMatchPlayers = generateAddMatchPlayers;

function openAddMatchModal() {
  const modal = document.getElementById("modal-add-match");
  if (!modal) return;

  const tData = STATE.tournamentData;
  if (!tData) return;

  if (!isTournamentAdmin(tData)) {
    showToast(STATE.lang === "zh-TW" ? "請先點擊「進階操作」！" : "Please enable Advanced first!", "warning");
    return;
  }

  const players = tData.players || [];
  const isTeam = getTournamentIsTeamMode(tData);
  const minRequired = 2;

  if (players.length < minRequired) {
    showToast(STATE.lang === "zh-TW" ? `參賽單位不足 ${minRequired} 個，請先點擊「補入參賽名單」！` : `Need at least ${minRequired} units! Please add units first.`, "warning");
    return;
  }

  const isZh = (STATE.lang === "zh-TW");
  const formatWrap = document.getElementById("modal-format-toggle-wrap");
  const unitLabel = isTeam ? (isZh ? "隊伍" : "Team") : (isZh ? "選手" : "Player");
  const selectPlaceholder = isZh ? `-- 選擇${unitLabel} --` : `-- Select ${unitLabel} --`;

  ["add-blue-1", "add-blue-2", "add-red-1", "add-red-2"].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.innerHTML = `<option value="">${selectPlaceholder}</option>` +
        players.map(p => `<option value="${escapeHTML(p)}">${escapeHTML(p)}</option>`).join("");
    }
  });

  if (isTeam) {
    if (formatWrap) formatWrap.classList.add("hidden");
    setAddMatchFormat("singles");
  } else {
    if (formatWrap) formatWrap.classList.remove("hidden");
    const defaultFormat = (tData.partnerType === "singles" || players.length < 4) ? "singles" : "doubles";
    setAddMatchFormat(defaultFormat);
  }

  setAddMatchPickMode(STATE.addMatchPickMode);
  clearAddMatchPlayers();

  modal.classList.remove("hidden");
  lucide.createIcons();
}
window.openAddMatchModal = openAddMatchModal;

function closeAddMatchModal() {
  const modal = document.getElementById("modal-add-match");
  if (modal) modal.classList.add("hidden");
}
window.closeAddMatchModal = closeAddMatchModal;

async function submitAddMatch() {
  const tData = STATE.tournamentData;
  if (!tData) return;
  if (!isTournamentAdmin(tData)) {
    showToast(STATE.lang === "zh-TW" ? "請先點擊「進階操作」！" : "Please enable Advanced first!", "warning");
    return;
  }
  const isTeam = getTournamentIsTeamMode(tData);
  const isSingles = (STATE.addMatchFormat === "singles");

  const b1 = document.getElementById("add-blue-1")?.value;
  const b2 = document.getElementById("add-blue-2")?.value;
  const r1 = document.getElementById("add-red-1")?.value;
  const r2 = document.getElementById("add-red-2")?.value;

  let blueUnits = [];
  let redUnits = [];
  let chosen = [];

  if (isSingles) {
    if (!b1 || !r1) {
      showToast(STATE.lang === "zh-TW" ? (isTeam ? "請選滿 2 支對抗隊伍！" : "請選滿 2 位對戰選手！") : "Please select both sides!", "warning");
      return;
    }
    if (b1 === r1) {
      showToast(STATE.lang === "zh-TW" ? (isTeam ? "藍隊與紅隊不能為同一隊！" : "藍方與紅方不能為同一位選手！") : "Both sides must be distinct!", "warning");
      return;
    }
    blueUnits = [b1];
    redUnits = [r1];
    chosen = [b1, r1];
  } else {
    if (!b1 || !b2 || !r1 || !r2) {
      showToast(STATE.lang === "zh-TW" ? "請選滿 4 位選手！" : "Please select all 4 players!", "warning");
      return;
    }
    chosen = [b1, b2, r1, r2];
    if (new Set(chosen).size !== 4) {
      showToast(STATE.lang === "zh-TW" ? "4 位選手不能重複！" : "4 players must be distinct!", "warning");
      return;
    }
    blueUnits = [b1, b2];
    redUnits = [r1, r2];
  }

  unpausePlayers(tData, chosen);

  if (!tData.matches) tData.matches = [];

  const newMatchId = tData.matches.length + 1;
  const allPlayers = tData.players || [];
  const resting = allPlayers.filter(p => !chosen.includes(p));

  const newMatch = {
    id: newMatchId,
    roundName: `Game ${newMatchId}`,
    blue: blueUnits,
    red: redUnits,
    resting: resting,
    blueScore: null,
    redScore: null,
    completed: false
  };

  tData.matches.push(newMatch);

  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      const newMatchIndex = tData.matches.length - 1;
      await set(ref(STATE.db, `tournaments/${tData.id}/matches/${newMatchIndex}`), newMatch);
    } catch (e) {
      console.error("Firebase sync error:", e);
    }
  }

  closeAddMatchModal();
  renderLiveUI(tData);
}
window.submitAddMatch = submitAddMatch;

function addLivePlayerPrompt() {
  const tData = STATE.tournamentData;
  if (!tData) return;

  if (!isTournamentAdmin(tData)) {
    showToast(STATE.lang === "zh-TW" ? "請先點擊「進階操作」！" : "Please enable Advanced first!", "warning");
    return;
  }

  const modal = document.getElementById("modal-add-live-player");
  if (!modal) return;
  const isTeam = getTournamentIsTeamMode(tData);
  const isZh = (STATE.lang === "zh-TW");
  const title = document.getElementById("add-live-player-title");
  const btn = document.getElementById("add-live-player-btn");
  const input = document.getElementById("add-live-player-input");
  if (title) title.innerText = isTeam ? (isZh ? "補入隊伍" : "Add Team") : (isZh ? "補入選手" : "Add Player");
  if (btn) btn.innerText = isZh ? "加入名單" : "Add";
  if (input) {
    input.value = "";
    input.placeholder = isTeam ? (isZh ? "隊伍名稱" : "Team name") : (isZh ? "選手姓名" : "Player name");
  }
  modal.classList.remove("hidden");
  lucide.createIcons({ root: modal });
  setTimeout(() => { if (input) input.focus(); }, 50);
}
window.addLivePlayerPrompt = addLivePlayerPrompt;

function closeAddLivePlayerModal() {
  const modal = document.getElementById("modal-add-live-player");
  if (modal) modal.classList.add("hidden");
}
window.closeAddLivePlayerModal = closeAddLivePlayerModal;

async function submitAddLivePlayer(e) {
  if (e) e.preventDefault();
  const tData = STATE.tournamentData;
  if (!tData) return;
  const isTeam = getTournamentIsTeamMode(tData);
  const isZh = (STATE.lang === "zh-TW");
  const input = document.getElementById("add-live-player-input");
  const name = input ? input.value : "";
  if (!name || !name.trim()) {
    showToast(isTeam ? (isZh ? "請輸入隊伍名稱" : "Please enter a team name") : (isZh ? "請輸入選手姓名" : "Please enter a name"), "warning");
    return;
  }
  let cleanName = name.trim();
  if (cleanName.length > 10) {
    cleanName = cleanName.slice(0, 10);
  }

  if (!tData.players) tData.players = [];

  if (tData.players.includes(cleanName)) {
    const dupMsg = isTeam
      ? (isZh ? "隊伍名單中已存在此名稱！" : "Team already in roster!")
      : (isZh ? "選手名單中已存在此姓名！" : "Player already in roster!");
    showToast(dupMsg, "warning");
    return;
  }

  tData.players.push(cleanName);
  closeAddLivePlayerModal();

  // Persist to club if clubName exists
  if (tData.clubName) {
    const clubM = getClubMembersList(tData.clubName);
    if (!clubM.includes(cleanName)) {
      clubM.push(cleanName);
      saveClubMembersList(tData.clubName, clubM);
    }
  }

  saveToLocalTournaments(tData);
  if (STATE.db) {
    try {
      const playersRef = ref(STATE.db, `tournaments/${tData.id}/players`);
      const txRes = await runTransaction(playersRef, (serverPlayers) => {
        let list = Array.isArray(serverPlayers) ? [...serverPlayers] : [];
        if (list.includes(cleanName)) return list;
        list.push(cleanName);
        return list;
      });
      if (txRes.committed) {
        tData.players = txRes.snapshot.val() || tData.players;
      }
    } catch (e) {
      console.error("Firebase sync error:", e);
    }
  }

  renderLiveUI(tData);
}
window.submitAddLivePlayer = submitAddLivePlayer;

async function saveMatchScore(matchId) {
  const tObj = STATE.tournamentData;
  if (!tObj || !tObj.matches) return;

  if (!canScoreTournament(tObj)) {
    showToast(STATE.lang === "zh-TW" ? "賽事已完賽，無法修改" : "This event is finished", "warning");
    return;
  }

  const blueScoreInput = document.getElementById(`score-blue-${matchId}`);
  const redScoreInput = document.getElementById(`score-red-${matchId}`);
  if (!blueScoreInput || !redScoreInput) return;

  const blueRaw = (blueScoreInput.value || "").trim();
  const redRaw = (redScoreInput.value || "").trim();

  // 若雙方皆為完全未填寫（留空顯示淺灰 0）
  if (blueRaw === "" && redRaw === "") {
    const isZh = (STATE.lang === "zh-TW");
    const confirmMsg = isZh
      ? "雙方比分皆為 0 : 0，確定要完賽嗎？"
      : "Scores are 0 : 0, finish this game?";
    if (!confirm(confirmMsg)) {
      return;
    }
  }

  // 若其中一方有填，另一方未填（留空顯示淺灰 0），則未填方自動視為 0 分（支援零分完封）
  const blueScore = blueRaw === "" ? 0 : parseInt(blueRaw, 10);
  const redScore = redRaw === "" ? 0 : parseInt(redRaw, 10);

  if (isNaN(blueScore) || isNaN(redScore)) return;

  // 將輸入框同步補上實際數值，讓介面視覺即時明確
  blueScoreInput.value = blueScore;
  redScoreInput.value = redScore;

  const matchIdx = tObj.matches.findIndex(m => m.id === matchId);
  if (matchIdx === -1) return;

  const wasVoided = tObj.matches[matchIdx].voided === true;
  const wasSaved = tObj.matches[matchIdx].completed === true && !wasVoided;
  tObj.matches[matchIdx].blueScore = blueScore;
  tObj.matches[matchIdx].redScore = redScore;
  tObj.matches[matchIdx].completed = true;
  tObj.matches[matchIdx].voided = false;
  if (!wasSaved) resetExpandedMatch(); // 第一次完賽／恢復：自動展開下一局；修改已完賽的分數則留在原處

  // Always save locally first
  saveToLocalTournaments(tObj);
  renderLiveUI(tObj);
  // 右下角綠色提示：第一次儲存／修改已存分數／恢復已取消的局
  const isZhToast = STATE.lang === "zh-TW";
  if (wasVoided) showToast(isZhToast ? "已恢復賽事" : "Game restored", "success");
  else if (wasSaved) showToast(isZhToast ? "修改完畢" : "Score updated", "success");
  else showToast(isZhToast ? "本局完賽" : "Game finished", "success");

  if (STATE.db) {
    try {
      const updates = {};
      updates[`tournaments/${tObj.id}/matches/${matchIdx}/blueScore`] = blueScore;
      updates[`tournaments/${tObj.id}/matches/${matchIdx}/redScore`] = redScore;
      updates[`tournaments/${tObj.id}/matches/${matchIdx}/completed`] = true;
      updates[`tournaments/${tObj.id}/matches/${matchIdx}/voided`] = false;
      await update(ref(STATE.db), updates);
    } catch (e) {
      console.error("Save score error:", e);
      showToast(STATE.lang === "zh-TW" ? "雲端同步失敗，已存至本地" : "Cloud sync failed, saved locally", "warning");
    }
  }

  // 檢查是否完成所有有效場次之比分登錄，跳出提醒引導點選上方「結束賽事」
  const validMatches = (tObj.matches || []).filter(m => !m.voided);
  const allScored = validMatches.length > 0 && validMatches.every(m => m.completed && m.blueScore !== null && m.redScore !== null);
  if (allScored && tObj.status !== "completed") {
    setTimeout(() => {
      showCompletionNotice();
    }, 300);
  }
}
window.saveMatchScore = saveMatchScore;

function showCompletionNotice() {
  // 不再對「結束賽事」按鈕加外框與閃爍效果；若之前加過就移除
  const completeBtn = document.getElementById("btn-complete-and-return");
  if (completeBtn) {
    completeBtn.classList.remove("ring-4", "ring-amber-500", "animate-pulse");
  }
}
window.showCompletionNotice = showCompletionNotice;

// ----------------------------------------------------
// LEADERBOARD CALCULATOR & TIE-BREAKER SORTING
// ----------------------------------------------------
function calculateLeaderboard(players, matches) {
  const stats = {};
  players.forEach(p => {
    stats[p] = { name: p, wins: 0, losses: 0, pf: 0, pa: 0, diff: 0, played: 0 };
  });

  (matches || []).forEach(m => {
    // Exclude voided matches
    if (!m.voided && m.completed && m.blueScore !== null && m.redScore !== null) {
      const bs = m.blueScore;
      const rs = m.redScore;
      const blueWon = bs > rs;
      const redWon = rs > bs;
      const isTie = bs === rs;

      m.blue.forEach(p => {
        if (stats[p]) {
          stats[p].played++;
          stats[p].pf += bs;
          stats[p].pa += rs;
          if (blueWon) stats[p].wins++;
          else if (!isTie) stats[p].losses++;
        }
      });

      m.red.forEach(p => {
        if (stats[p]) {
          stats[p].played++;
          stats[p].pf += rs;
          stats[p].pa += bs;
          if (redWon) stats[p].wins++;
          else if (!isTie) stats[p].losses++;
        }
      });
    }
  });

  Object.values(stats).forEach(s => {
    s.diff = s.pf - s.pa;
    s.winRate = s.played > 0 ? (s.wins / s.played) : 0;
  });

  const sorted = Object.values(stats).sort((a, b) => {
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
    if (b.diff !== a.diff) return b.diff - a.diff;
    if (b.pf !== a.pf) return b.pf - a.pf;
    return a.pa - b.pa;
  });

  return sorted;
}

function renderLeaderboardTable(leaderboard) {
  const tbody = document.getElementById("leaderboard-tbody");
  const isTeam = getTournamentIsTeamMode(STATE.tournamentData);
  const thPlayerEl = document.getElementById("th-player");
  if (thPlayerEl) {
    thPlayerEl.innerText = isTeam ? (STATE.lang === "zh-TW" ? "參賽隊伍" : "Team") : (STATE.lang === "zh-TW" ? "選手" : "Player");
  }

  if (!leaderboard.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="p-3 text-center sub-text text-xs">${STATE.lang === 'zh-TW' ? '尚無數據' : 'No Data'}</td></tr>`;
    return;
  }

  tbody.innerHTML = leaderboard.map((row, idx) => {
    const isMvp = idx === 0 && row.played > 0;
    let rankBadge = `<span class="font-mono sub-text font-bold text-xs">${idx + 1}</span>`;
    if (isMvp) {
      rankBadge = `<span class="w-6 h-6 rounded-full bg-gradient-to-br from-amber-300 via-amber-400 to-amber-500 text-stone-950 font-black text-xs inline-flex items-center justify-center shadow-sm" title="👑 Champion / MVP">1</span>`;
    } else if (idx === 1 && row.played > 0) {
      rankBadge = `<span class="w-5 h-5 rounded-full bg-gradient-to-br from-slate-200 to-slate-400 text-stone-900 font-bold text-[11px] inline-flex items-center justify-center shadow-sm" title="🥈 Runner-up">2</span>`;
    } else if (idx === 2 && row.played > 0) {
      rankBadge = `<span class="w-5 h-5 rounded-full bg-gradient-to-br from-amber-600 to-amber-800 text-white font-bold text-[11px] inline-flex items-center justify-center shadow-sm" title="🥉 3rd Place">3</span>`;
    }

    const winUnit = STATE.lang === "zh-TW" ? "勝" : "W";
    const lossUnit = STATE.lang === "zh-TW" ? "敗" : "L";

    return `
          <tr class="${isMvp ? 'bg-gradient-to-r from-amber-500/15 via-amber-500/5 to-transparent font-bold border-l-4 border-amber-500' : 'hover:bg-stone-500/5'} transition">
            <td class="py-2.5 px-1.5 text-center whitespace-nowrap">${rankBadge}</td>
            <td class="py-2.5 px-2 whitespace-nowrap">
              <span class="font-semibold text-xs sm:text-sm ${isMvp ? 'text-amber-600 dark:text-amber-300' : ''}">${escapeHTML(row.name)}</span>
            </td>
            <td class="py-2.5 px-1.5 text-center font-mono text-xs whitespace-nowrap">
              <span class="text-emerald-600 dark:text-emerald-400 font-bold">${row.wins}${winUnit}</span><span class="sub-text text-[11px] mx-0.5 opacity-50">/</span><span class="text-rose-600 dark:text-rose-400 font-bold">${row.losses}${lossUnit}</span>
            </td>
            <td class="py-2.5 px-1.5 text-center whitespace-nowrap">
              ${row.diff > 0
        ? `<span class="px-1.5 py-0.5 rounded font-mono font-bold text-xs bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">+${row.diff}</span>`
        : row.diff < 0
          ? `<span class="px-1.5 py-0.5 rounded font-mono font-bold text-xs bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25">${row.diff}</span>`
          : `<span class="px-1.5 py-0.5 rounded font-mono text-xs sub-text">0</span>`
      }
            </td>
            <td class="py-2.5 px-2 text-center font-mono text-xs sub-text whitespace-nowrap">
              ${row.pf}<span class="opacity-50">/</span>${row.pa}
            </td>
          </tr>
        `;
  }).join("");

  lucide.createIcons();
}

// 掛載即時計分與排行榜核心渲染函式至全域 window
window.renderLiveUI = renderLiveUI;
window.renderMatchesList = renderMatchesList;
window.calculateLeaderboard = calculateLeaderboard;
window.renderLeaderboardTable = renderLeaderboardTable;

