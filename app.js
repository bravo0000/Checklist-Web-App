/* ==========================================================================
   Travel Advisor Checklist — Core Logic
   Local-First + Google Apps Script / Sheets Sync + PWA
   ========================================================================== */

(() => {
    "use strict";

    // --- Constants ---
    const TRIPS_INDEX_URL = "./data/trips.json";
    const STATE_KEY_PREFIX = "tripcheck_state_v3_";
    const SYNC_CONFIG_KEY = "tripcheck_sync_config_v1";
    const THEME_KEY = "tripcheck_theme_v1";
    const COLLAPSED_KEY = "tripcheck_collapsed_v1";

    const TAG_META = {
        must: { label: "🔴 ต้องมี", short: "ต้องมี" },
        recommended: { label: "🟡 ควรมี", short: "ควรมี" },
        buy_there: { label: "🛒 ซื้อหน้างานได้", short: "ซื้อหน้างาน" },
        forbidden: { label: "🚫 ข้อห้าม", short: "ข้อห้าม" },
        skip: { label: "⚪ ไม่จำเป็น", short: "ไม่จำเป็น" }
    };

    const FILTERS = [
        { id: "all", label: "ทั้งหมด" },
        { id: "todo", label: "ยังไม่เสร็จ" },
        { id: "must", label: "🔴 ต้องมี" },
        { id: "recommended", label: "🟡 ควรมี" },
        { id: "buy_there", label: "🛒 ซื้อหน้างาน" },
        { id: "forbidden", label: "🚫 ข้อห้าม" },
        { id: "skip", label: "⚪ ไม่จำเป็น" }
    ];

    // --- Runtime State ---
    let tripsIndex = [];
    let currentTrip = null;
    let userState = null;
    let activePhaseId = null;
    let activeFilter = "all";
    let searchQuery = "";
    let collapsedCategories = {};
    let openAddFormCatId = null;
    let celebrationTriggered = {};

    // Sync state
    let syncConfig = { url: "", pin: "" };
    let syncStatus = "local"; // local | syncing | synced | offline | error
    let syncTimer = null;
    let notesSaveTimer = null;
    let lastSyncText = "";

    // --- DOM References ---
    const el = (id) => document.getElementById(id);

    const tripIconEl = el("tripIcon");
    const tripTitleEl = el("tripTitle");
    const tripSelectEl = el("tripSelect");
    const tripSubtitleEl = el("tripSubtitle");
    const syncStatusBtn = el("syncStatusBtn");
    const syncLabelEl = el("syncLabel");
    const notesBtn = el("notesBtn");
    const notesDotEl = el("notesDot");
    const summaryBtn = el("summaryBtn");
    const themeToggleBtn = el("themeToggle");

    const appBannerEl = el("appBanner");
    const phasePercentEl = el("phasePercent");
    const phaseCountsEl = el("phaseCounts");
    const mustBadgeEl = el("mustBadge");
    const progressTrackEl = el("progressTrack");
    const progressFillEl = el("progressFill");
    const phaseTabsEl = el("phaseTabs");
    const filterChipsEl = el("filterChips");
    const searchInputEl = el("searchInput");
    const clearSearchBtn = el("clearSearchBtn");
    const aiBriefingEl = el("aiBriefing");
    const aiUpdatedTextEl = el("aiUpdatedText");
    const aiBriefingListEl = el("aiBriefingList");
    const categoriesListEl = el("categoriesList");
    const emptyStateEl = el("emptyState");
    const emptyStateTextEl = el("emptyStateText");
    const resetFilterBtn = el("resetFilterBtn");
    const footerTextEl = el("footerText");

    // Modals
    const notesTextareaEl = el("notesTextarea");
    const notesSaveStatusEl = el("notesSaveStatus");
    const summaryContentEl = el("summaryContent");
    const copySummaryBtn = el("copySummaryBtn");
    const syncStatusCardEl = el("syncStatusCard");
    const syncCardTitleEl = el("syncCardTitle");
    const syncCardDescEl = el("syncCardDesc");
    const syncUrlInputEl = el("syncUrlInput");
    const syncPinInputEl = el("syncPinInput");
    const testSyncBtn = el("testSyncBtn");
    const syncNowBtn = el("syncNowBtn");
    const saveSyncBtn = el("saveSyncBtn");
    const disconnectSyncBtn = el("disconnectSyncBtn");
    const exportStateBtn = el("exportStateBtn");
    const importStateBtn = el("importStateBtn");
    const importFileInputEl = el("importFileInput");
    const resetTripBtn = el("resetTripBtn");
    const toastContainerEl = el("toastContainer");

    // --- Boot ---
    document.addEventListener("DOMContentLoaded", init);

    async function init() {
        initTheme();
        loadSyncConfig();
        loadCollapsed();
        bindGlobalEvents();
        registerServiceWorker();
        renderFilterChips();

        if (window.location.protocol === "file:") {
            showBanner(
                "คุณกำลังเปิดไฟล์แบบ file:// ทำให้เบราว์เซอร์บล็อกการอ่านไฟล์ JSON — กรุณาเปิดผ่าน GitHub Pages หรือรันเว็บเซิร์ฟเวอร์ในเครื่อง (เช่น python -m http.server)"
            );
        }

        try {
            await loadTripsIndex();
            const initialTripId = getInitialTripId();
            await switchTrip(initialTripId);
        } catch (err) {
            console.error("Failed to initialize trip data:", err);
            tripTitleEl.textContent = "โหลดข้อมูลไม่สำเร็จ";
            tripSubtitleEl.textContent = "ตรวจสอบไฟล์ data/trips.json";
            showBanner(
                "ไม่สามารถโหลดข้อมูลทริปได้ (data/trips.json) กรุณาเปิดผ่าน HTTPS/HTTP หรือลองรีเฟรชหน้าเว็บ"
            );
        }
    }

    // --- Theme ---
    function initTheme() {
        const saved = localStorage.getItem(THEME_KEY);
        const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
        const isDark = saved === "dark" || (!saved && prefersDark);
        applyTheme(isDark);
    }

    function applyTheme(isDark) {
        if (isDark) {
            document.documentElement.setAttribute("data-theme", "dark");
        } else {
            document.documentElement.removeAttribute("data-theme");
        }
        const sun = themeToggleBtn.querySelector(".sun-icon");
        const moon = themeToggleBtn.querySelector(".moon-icon");
        if (sun) sun.hidden = isDark;
        if (moon) moon.hidden = !isDark;
    }

    function toggleTheme() {
        const isDark = !document.documentElement.hasAttribute("data-theme");
        localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
        applyTheme(isDark);
        showToast(isDark ? "เปลี่ยนเป็นโหมดมืดแล้ว" : "เปลี่ยนเป็นโหมดสว่างแล้ว");
    }

    // --- Data Loading ---
    async function loadTripsIndex() {
        const res = await fetch(TRIPS_INDEX_URL, { cache: "no-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        tripsIndex = Array.isArray(json.trips) ? json.trips : [];
        if (tripsIndex.length === 0) throw new Error("No trips found");
        renderTripSelector(json.defaultTripId || tripsIndex[0].id);
        thisDefaultTripId = json.defaultTripId || tripsIndex[0].id;
    }

    let thisDefaultTripId = "";

    function getInitialTripId() {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = params.get("trip");
        if (fromUrl && tripsIndex.some((t) => t.id === fromUrl)) {
            return fromUrl;
        }
        return thisDefaultTripId || tripsIndex[0].id;
    }

    function renderTripSelector(selectedId) {
        tripSelectEl.innerHTML = "";
        tripsIndex.forEach((trip) => {
            const opt = document.createElement("option");
            opt.value = trip.id;
            opt.textContent = `${trip.icon || "🧳"} ${trip.title} (${trip.days} วัน)`;
            if (trip.id === selectedId) opt.selected = true;
            tripSelectEl.appendChild(opt);
        });
        tripSelectEl.hidden = tripsIndex.length <= 1;
    }

    async function switchTrip(tripId) {
        const meta = tripsIndex.find((t) => t.id === tripId) || tripsIndex[0];
        const res = await fetch(`./${meta.file}`, { cache: "no-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${meta.file}`);
        currentTrip = await res.json();
        celebrationTriggered = {};
        openAddFormCatId = null;

        userState = loadLocalState(currentTrip.id);
        activePhaseId = currentTrip.phases[0] ? currentTrip.phases[0].id : null;

        tripSelectEl.value = currentTrip.id;
        renderTripHeader();
        renderAIBriefing();
        renderAll();
        updateNotesIndicator();

        // Update URL query cleanly when multiple trips exist
        if (tripsIndex.length > 1) {
            const url = new URL(window.location.href);
            url.searchParams.set("trip", currentTrip.id);
            window.history.replaceState({}, "", url.toString());
        }

        // Attempt background cloud sync pull if configured
        if (isSyncConfigured()) {
            setSyncStatus("syncing");
            await pullAndReconcileCloud();
        } else {
            setSyncStatus("local");
        }
    }

    // --- Local State Persistence (strictly separated from trip JSON) ---
    function getStateKey(tripId) {
        return `${STATE_KEY_PREFIX}${tripId}`;
    }

    function createEmptyState(tripId) {
        return {
            tripId,
            updatedAt: "",
            dirty: false,
            itemStates: {},
            customItems: [],
            notes: ""
        };
    }

    function loadLocalState(tripId) {
        try {
            const raw = localStorage.getItem(getStateKey(tripId));
            if (!raw) return createEmptyState(tripId);
            const parsed = JSON.parse(raw);
            return {
                tripId,
                updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
                dirty: Boolean(parsed.dirty),
                itemStates: parsed.itemStates && typeof parsed.itemStates === "object" ? parsed.itemStates : {},
                customItems: Array.isArray(parsed.customItems) ? parsed.customItems : [],
                notes: typeof parsed.notes === "string" ? parsed.notes : ""
            };
        } catch (err) {
            console.error("Error reading local state:", err);
            return createEmptyState(tripId);
        }
    }

    function saveLocalState(markDirty = true) {
        if (!currentTrip || !userState) return;
        if (markDirty) {
            userState.updatedAt = new Date().toISOString();
            userState.dirty = true;
        }
        try {
            localStorage.setItem(getStateKey(currentTrip.id), JSON.stringify(userState));
        } catch (err) {
            console.error("Error saving local state:", err);
            showToast("⚠️ พื้นที่บันทึกในเครื่องเต็ม");
        }
        if (markDirty) {
            scheduleCloudPush();
        }
    }

    function loadCollapsed() {
        try {
            collapsedCategories = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || "{}");
        } catch {
            collapsedCategories = {};
        }
    }

    function saveCollapsed() {
        try {
            localStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsedCategories));
        } catch {
            // ignore
        }
    }

    // --- Item Helpers ---
    function getItemStatus(itemId) {
        const val = userState && userState.itemStates ? userState.itemStates[itemId] : undefined;
        return val === "done" || val === "skipped" ? val : "todo";
    }

    function setItemStatus(itemId, status) {
        if (!userState.itemStates) userState.itemStates = {};
        if (status === "todo") {
            delete userState.itemStates[itemId];
        } else {
            userState.itemStates[itemId] = status;
        }
    }

    function getCategoryItems(category) {
        const defaults = Array.isArray(category.items) ? category.items.map((it) => ({ ...it, custom: false })) : [];
        const customs = (userState.customItems || [])
            .filter((it) => it.categoryId === category.id)
            .map((it) => ({ ...it, custom: true }));
        return defaults.concat(customs);
    }

    function getPhaseStats(phaseId) {
        let actionableTotal = 0;
        let doneCount = 0;
        let mustRemaining = 0;

        currentTrip.categories
            .filter((cat) => cat.phase === phaseId)
            .forEach((cat) => {
                getCategoryItems(cat).forEach((item) => {
                    const status = getItemStatus(item.id);
                    const isActionable = status !== "skipped" && (item.tag !== "skip" || status === "done");
                    if (isActionable) {
                        actionableTotal++;
                        if (status === "done") doneCount++;
                    }
                    if (item.tag === "must" && status === "todo") {
                        mustRemaining++;
                    }
                });
            });

        const percent = actionableTotal > 0 ? Math.round((doneCount / actionableTotal) * 100) : 0;
        return { actionableTotal, doneCount, mustRemaining, percent };
    }

    function matchesFilter(item) {
        const status = getItemStatus(item.id);
        if (activeFilter === "todo" && status !== "todo") return false;
        if (activeFilter !== "all" && activeFilter !== "todo" && item.tag !== activeFilter) return false;

        if (searchQuery) {
            const q = searchQuery.toLowerCase();
            const textMatch = (item.text || "").toLowerCase().includes(q);
            const noteMatch = (item.aiNote || "").toLowerCase().includes(q);
            const tagLabel = (TAG_META[item.tag]?.label || "").toLowerCase().includes(q);
            if (!textMatch && !noteMatch && !tagLabel) return false;
        }
        return true;
    }

    // --- Rendering ---
    function renderTripHeader() {
        tripIconEl.textContent = currentTrip.icon || "🚗";
        tripTitleEl.textContent = `${currentTrip.title} · ${currentTrip.days} วัน`;
        tripSubtitleEl.textContent = currentTrip.subtitle || `จุดหมาย: ${currentTrip.destination}`;
        document.title = `${currentTrip.title} (${currentTrip.days} วัน) | TripCheck`;
        footerTextEl.textContent = `ทริป${currentTrip.destination} · จัดรายการและคำแนะนำโดย AI (อัปเดต ${currentTrip.updatedAt || "-"})`;
    }

    function renderAIBriefing() {
        const tips = Array.isArray(currentTrip.aiSummary) ? currentTrip.aiSummary : [];
        if (tips.length === 0) {
            aiBriefingEl.hidden = true;
            return;
        }
        aiBriefingEl.hidden = false;
        aiUpdatedTextEl.textContent = currentTrip.updatedAt ? `· อัปเดต ${currentTrip.updatedAt}` : "";
        aiBriefingListEl.innerHTML = "";
        tips.forEach((tip) => {
            const li = document.createElement("li");
            li.textContent = tip;
            aiBriefingListEl.appendChild(li);
        });
    }

    function renderFilterChips() {
        filterChipsEl.innerHTML = "";
        FILTERS.forEach((f) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `filter-chip${activeFilter === f.id ? " active" : ""}`;
            btn.textContent = f.label;
            btn.addEventListener("click", () => {
                activeFilter = f.id;
                renderFilterChips();
                renderCategories();
            });
            filterChipsEl.appendChild(btn);
        });
    }

    function renderAll() {
        if (!currentTrip) return;
        renderProgress();
        renderPhaseTabs();
        renderCategories();
    }

    function renderProgress() {
        const stats = getPhaseStats(activePhaseId);
        phasePercentEl.textContent = `${stats.percent}%`;
        phaseCountsEl.textContent = `เสร็จแล้ว ${stats.doneCount} / ${stats.actionableTotal}`;
        progressFillEl.style.width = `${stats.percent}%`;
        progressFillEl.classList.toggle("complete", stats.actionableTotal > 0 && stats.percent === 100);
        progressTrackEl.setAttribute("aria-valuenow", String(stats.percent));

        if (stats.mustRemaining === 0) {
            mustBadgeEl.textContent = "✅ ของจำเป็นครบแล้ว";
            mustBadgeEl.classList.add("all-clear");
        } else {
            mustBadgeEl.textContent = `🔴 ต้องมีเหลือ ${stats.mustRemaining}`;
            mustBadgeEl.classList.remove("all-clear");
        }

        if (stats.actionableTotal > 0 && stats.doneCount === stats.actionableTotal && !celebrationTriggered[activePhaseId]) {
            celebrationTriggered[activePhaseId] = true;
            const phase = currentTrip.phases.find((p) => p.id === activePhaseId);
            showToast(`🎉 ช่วง "${phase ? phase.label : ""}" เตรียมครบแล้ว!`);
            launchConfetti();
        }
    }

    function renderPhaseTabs() {
        phaseTabsEl.innerHTML = "";
        currentTrip.phases.forEach((phase) => {
            const stats = getPhaseStats(phase.id);
            const isComplete = stats.actionableTotal > 0 && stats.doneCount === stats.actionableTotal;

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "phase-tab";
            if (phase.id === activePhaseId) btn.classList.add("active");
            if (isComplete) btn.classList.add("done");

            const iconSpan = document.createElement("span");
            iconSpan.textContent = phase.icon || "📌";
            iconSpan.setAttribute("aria-hidden", "true");

            const labelSpan = document.createElement("span");
            labelSpan.textContent = phase.label;

            const countSpan = document.createElement("span");
            countSpan.className = "phase-tab-count";
            countSpan.textContent = isComplete ? "✓" : `${stats.doneCount}/${stats.actionableTotal}`;

            btn.appendChild(iconSpan);
            btn.appendChild(labelSpan);
            btn.appendChild(countSpan);

            btn.addEventListener("click", () => {
                if (activePhaseId === phase.id) return;
                activePhaseId = phase.id;
                openAddFormCatId = null;
                renderAll();
            });

            phaseTabsEl.appendChild(btn);
        });
    }

    function renderCategories() {
        if (!currentTrip) return;
        categoriesListEl.innerHTML = "";
        const phaseCats = currentTrip.categories.filter((c) => c.phase === activePhaseId);
        let renderedCount = 0;

        phaseCats.forEach((cat) => {
            const allItems = getCategoryItems(cat);
            const visibleItems = allItems.filter(matchesFilter);

            // Hide category card if filter/search yields zero items
            if ((activeFilter !== "all" || searchQuery) && visibleItems.length === 0) {
                return;
            }
            renderedCount++;

            // Category actionable counts
            let catActionable = 0;
            let catDone = 0;
            allItems.forEach((item) => {
                const status = getItemStatus(item.id);
                const actionable = status !== "skipped" && (item.tag !== "skip" || status === "done");
                if (actionable) {
                    catActionable++;
                    if (status === "done") catDone++;
                }
            });

            const card = document.createElement("article");
            card.className = "category-card";
            const isCollapsed = Boolean(collapsedCategories[cat.id]) && !searchQuery && activeFilter === "all";
            if (isCollapsed) card.classList.add("collapsed");

            // Header button (collapse/expand)
            const headerBtn = document.createElement("button");
            headerBtn.type = "button";
            headerBtn.className = "category-header";
            headerBtn.setAttribute("aria-expanded", String(!isCollapsed));

            const hLeft = document.createElement("div");
            hLeft.className = "category-header-left";
            const iconEl = document.createElement("span");
            iconEl.className = "category-icon";
            iconEl.textContent = cat.icon || "📦";
            const titleEl = document.createElement("span");
            titleEl.className = "category-title";
            titleEl.textContent = cat.title;
            hLeft.appendChild(iconEl);
            hLeft.appendChild(titleEl);

            const hRight = document.createElement("div");
            hRight.className = "category-header-right";
            const countBadge = document.createElement("span");
            countBadge.className = `category-count${catActionable > 0 && catDone === catActionable ? " complete" : ""}`;
            countBadge.textContent = `${catDone}/${catActionable}`;

            const chevron = createChevronSvg();
            hRight.appendChild(countBadge);
            hRight.appendChild(chevron);

            headerBtn.appendChild(hLeft);
            headerBtn.appendChild(hRight);
            headerBtn.addEventListener("click", () => {
                collapsedCategories[cat.id] = !collapsedCategories[cat.id];
                saveCollapsed();
                renderCategories();
            });

            // Body
            const body = document.createElement("div");
            body.className = "category-body";

            const ul = document.createElement("ul");
            ul.className = "item-list";
            visibleItems.forEach((item) => ul.appendChild(createItemRow(item)));
            body.appendChild(ul);

            // Inline Add Item toggle/form
            body.appendChild(createAddItemArea(cat.id));

            card.appendChild(headerBtn);
            card.appendChild(body);
            categoriesListEl.appendChild(card);
        });

        const showEmpty = renderedCount === 0 && (activeFilter !== "all" || Boolean(searchQuery));
        emptyStateEl.hidden = !showEmpty;
        if (showEmpty) {
            emptyStateTextEl.textContent = searchQuery
                ? `ไม่พบรายการที่ตรงกับ "${searchQuery}" ในช่วงนี้`
                : "ไม่มีรายการที่ตรงกับตัวกรองในช่วงนี้";
        }
    }

    function createItemRow(item) {
        const status = getItemStatus(item.id);
        const tag = TAG_META[item.tag] ? item.tag : "recommended";
        const tagMeta = TAG_META[tag];

        const li = document.createElement("li");
        li.className = `check-row tag-${tag} status-${status}`;
        li.tabIndex = 0;
        li.setAttribute("role", "checkbox");
        li.setAttribute("aria-checked", status === "done" ? "true" : "false");

        const toggleCheck = () => {
            const nextStatus = status === "done" ? "todo" : "done";
            setItemStatus(item.id, nextStatus);
            saveLocalState(true);
            renderAll();
        };

        li.addEventListener("click", toggleCheck);
        li.addEventListener("keydown", (e) => {
            if (e.key === " " || e.key === "Enter") {
                e.preventDefault();
                toggleCheck();
            }
        });

        // Checkbox visual
        const box = document.createElement("span");
        box.className = "row-checkbox";
        box.setAttribute("aria-hidden", "true");
        if (status === "done") {
            box.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;
        }

        // Main text & badges
        const main = document.createElement("div");
        main.className = "row-main";

        const titleLine = document.createElement("div");
        titleLine.className = "row-title-line";

        const textSpan = document.createElement("span");
        textSpan.className = "row-text";
        textSpan.textContent = item.text;
        titleLine.appendChild(textSpan);

        if (item.qty) {
            const qty = document.createElement("span");
            qty.className = "qty-pill";
            qty.textContent = item.qty;
            titleLine.appendChild(qty);
        }

        const badge = document.createElement("span");
        badge.className = `tag-badge tag-${tag}`;
        badge.textContent = tagMeta.label;
        titleLine.appendChild(badge);

        if (status === "skipped") {
            const st = document.createElement("span");
            st.className = "status-pill";
            st.textContent = "ข้ามแล้ว";
            titleLine.appendChild(st);
        } else if (tag === "forbidden" && status === "done") {
            const st = document.createElement("span");
            st.className = "status-pill";
            st.textContent = "รับทราบแล้ว";
            titleLine.appendChild(st);
        } else if (tag === "skip" && status === "todo") {
            const st = document.createElement("span");
            st.className = "status-pill";
            st.textContent = "แนะนำตัดออก";
            titleLine.appendChild(st);
        }

        if (item.custom) {
            const st = document.createElement("span");
            st.className = "status-pill";
            st.textContent = "เพิ่มเอง";
            titleLine.appendChild(st);
        }

        main.appendChild(titleLine);

        if (item.aiNote) {
            const note = document.createElement("p");
            note.className = "row-note";
            note.textContent = item.aiNote;
            main.appendChild(note);
        }

        // Right actions (always visible for mobile)
        const actions = document.createElement("div");
        actions.className = "row-actions";

        const skipBtn = document.createElement("button");
        skipBtn.type = "button";
        skipBtn.className = "row-action-btn";
        skipBtn.textContent = status === "skipped" ? "กู้คืน" : "ข้าม";
        skipBtn.title = status === "skipped" ? "นำกลับมานับรวม" : "ข้ามรายการนี้";
        skipBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            const next = status === "skipped" ? "todo" : "skipped";
            setItemStatus(item.id, next);
            saveLocalState(true);
            renderAll();
            showToast(next === "skipped" ? "ข้ามรายการนี้แล้ว" : "กู้คืนรายการแล้ว");
        });
        actions.appendChild(skipBtn);

        if (item.custom) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "row-action-btn delete";
            delBtn.textContent = "ลบ";
            delBtn.setAttribute("aria-label", `ลบ ${item.text}`);
            delBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                removeCustomItem(item.id);
            });
            actions.appendChild(delBtn);
        }

        li.appendChild(box);
        li.appendChild(main);
        li.appendChild(actions);
        return li;
    }

    function createAddItemArea(categoryId) {
        const wrap = document.createElement("div");
        wrap.className = "add-item-wrap";

        if (openAddFormCatId !== categoryId) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "add-item-toggle";
            btn.textContent = "+ เพิ่มรายการในหมวดนี้";
            btn.addEventListener("click", () => {
                openAddFormCatId = categoryId;
                renderCategories();
                const input = wrap.ownerDocument.getElementById(`add-input-${categoryId}`);
                if (input) input.focus();
            });
            wrap.appendChild(btn);
            return wrap;
        }

        const form = document.createElement("form");
        form.className = "add-item-form";

        const input = document.createElement("input");
        input.type = "text";
        input.id = `add-input-${categoryId}`;
        input.className = "text-input";
        input.placeholder = "พิมพ์ชื่อรายการที่ต้องการเพิ่ม...";
        input.required = true;

        const row = document.createElement("div");
        row.className = "add-item-row";

        const select = document.createElement("select");
        select.className = "select-input";
        Object.keys(TAG_META).forEach((key) => {
            const opt = document.createElement("option");
            opt.value = key;
            opt.textContent = TAG_META[key].label;
            if (key === "recommended") opt.selected = true;
            select.appendChild(opt);
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-secondary";
        cancelBtn.textContent = "ยกเลิก";
        cancelBtn.addEventListener("click", () => {
            openAddFormCatId = null;
            renderCategories();
        });

        const submitBtn = document.createElement("button");
        submitBtn.type = "submit";
        submitBtn.className = "btn btn-primary";
        submitBtn.textContent = "เพิ่ม";

        row.appendChild(select);
        row.appendChild(cancelBtn);
        row.appendChild(submitBtn);

        form.appendChild(input);
        form.appendChild(row);

        form.addEventListener("submit", (e) => {
            e.preventDefault();
            const text = input.value.trim();
            if (!text) return;
            addCustomItem(categoryId, text, select.value);
            openAddFormCatId = null;
            renderAll();
        });

        wrap.appendChild(form);
        return wrap;
    }

    function addCustomItem(categoryId, text, tag) {
        const newItem = {
            id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            categoryId,
            text,
            tag: TAG_META[tag] ? tag : "recommended",
            aiNote: ""
        };
        if (!Array.isArray(userState.customItems)) userState.customItems = [];
        userState.customItems.push(newItem);
        saveLocalState(true);
        showToast(`เพิ่ม "${text}" แล้ว`);
    }

    function removeCustomItem(itemId) {
        userState.customItems = (userState.customItems || []).filter((i) => i.id !== itemId);
        if (userState.itemStates) delete userState.itemStates[itemId];
        saveLocalState(true);
        renderAll();
        showToast("ลบรายการที่เพิ่มเองแล้ว");
    }

    // --- Summary Modal ---
    function openSummaryModal() {
        if (!currentTrip) return;
        summaryContentEl.innerHTML = "";

        let totalActionable = 0;
        let totalDone = 0;
        let totalMustLeft = 0;
        const mustLeftList = [];
        const phaseRemaining = [];

        currentTrip.phases.forEach((phase) => {
            const pItems = [];
            currentTrip.categories
                .filter((cat) => cat.phase === phase.id)
                .forEach((cat) => {
                    getCategoryItems(cat).forEach((item) => {
                        const status = getItemStatus(item.id);
                        const actionable = status !== "skipped" && (item.tag !== "skip" || status === "done");
                        if (actionable) {
                            totalActionable++;
                            if (status === "done") totalDone++;
                        }
                        if (status === "todo" && item.tag !== "skip") {
                            pItems.push({ ...item, phaseLabel: phase.label, catTitle: cat.title });
                            if (item.tag === "must") {
                                totalMustLeft++;
                                mustLeftList.push({ ...item, phaseLabel: phase.label });
                            }
                        }
                    });
                });
            if (pItems.length > 0) {
                phaseRemaining.push({ phase, items: pItems });
            }
        });

        const pct = totalActionable > 0 ? Math.round((totalDone / totalActionable) * 100) : 0;

        const grid = document.createElement("div");
        grid.className = "summary-grid";
        grid.appendChild(createKpi(`${pct}%`, "ความพร้อมรวม", ""));
        grid.appendChild(createKpi(`${totalDone}/${totalActionable}`, "เสร็จแล้ว/ทั้งหมด", ""));
        grid.appendChild(createKpi(`${totalMustLeft}`, "ต้องมีเหลือ", totalMustLeft > 0 ? "critical" : ""));
        summaryContentEl.appendChild(grid);

        if (mustLeftList.length === 0 && phaseRemaining.length === 0) {
            const doneBox = document.createElement("div");
            doneBox.className = "summary-done-box";
            doneBox.textContent = `🎉 พร้อมออกเดินทางไป${currentTrip.destination} ครบทุกรายการแล้ว!`;
            summaryContentEl.appendChild(doneBox);
        } else {
            if (mustLeftList.length > 0) {
                const grp = document.createElement("div");
                grp.className = "summary-group critical";
                const h3 = document.createElement("h3");
                h3.textContent = `🔴 รายการจำเป็นที่ยังไม่ได้ทำ (${mustLeftList.length})`;
                grp.appendChild(h3);
                const ul = document.createElement("ul");
                ul.className = "summary-list";
                mustLeftList.forEach((item) => {
                    const li = document.createElement("li");
                    li.textContent = `• [${item.phaseLabel}] ${item.text}`;
                    ul.appendChild(li);
                });
                grp.appendChild(ul);
                summaryContentEl.appendChild(grp);
            }

            phaseRemaining.forEach(({ phase, items }) => {
                const others = items.filter((i) => i.tag !== "must");
                if (others.length === 0) return;
                const grp = document.createElement("div");
                grp.className = "summary-group";
                const h3 = document.createElement("h3");
                h3.textContent = `${phase.icon} ${phase.label} (${others.length})`;
                grp.appendChild(h3);
                const ul = document.createElement("ul");
                ul.className = "summary-list";
                others.forEach((item) => {
                    const li = document.createElement("li");
                    const tagShort = TAG_META[item.tag]?.short || "";
                    li.textContent = `• ${item.text}${tagShort ? ` (${tagShort})` : ""}`;
                    ul.appendChild(li);
                });
                grp.appendChild(ul);
                summaryContentEl.appendChild(grp);
            });
        }

        openModal("summaryModal");
    }

    function createKpi(value, label, extraClass) {
        const box = document.createElement("div");
        box.className = `summary-kpi${extraClass ? ` ${extraClass}` : ""}`;
        const strong = document.createElement("strong");
        strong.textContent = value;
        const span = document.createElement("span");
        span.textContent = label;
        box.appendChild(strong);
        box.appendChild(span);
        return box;
    }

    async function copySummaryText() {
        if (!currentTrip) return;
        const lines = [`📌 สรุปทริป${currentTrip.title} (${currentTrip.days} วัน)`];
        currentTrip.phases.forEach((phase) => {
            const todo = [];
            currentTrip.categories
                .filter((cat) => cat.phase === phase.id)
                .forEach((cat) => {
                    getCategoryItems(cat).forEach((item) => {
                        if (getItemStatus(item.id) === "todo" && item.tag !== "skip") {
                            const prefix = item.tag === "must" ? "🔴" : item.tag === "forbidden" ? "🚫" : item.tag === "buy_there" ? "🛒" : "⬜";
                            todo.push(`  ${prefix} ${item.text}`);
                        }
                    });
                });
            if (todo.length > 0) {
                lines.push("", `${phase.icon} ${phase.label} (เหลือ ${todo.length}):`);
                lines.push(...todo);
            }
        });

        if (lines.length === 1) {
            lines.push("✅ ครบทุกรายการแล้ว พร้อมออกเดินทาง!");
        }

        const text = lines.join("\n");
        try {
            await navigator.clipboard.writeText(text);
            showToast("คัดลอกสรุปลงคลิปบอร์ดแล้ว");
        } catch {
            showToast("คัดลอกไม่สำเร็จ กรุณาลองอีกครั้ง");
        }
    }

    // --- Notes ---
    function updateNotesIndicator() {
        notesDotEl.hidden = !(userState && userState.notes && userState.notes.trim().length > 0);
    }

    function openNotesModal() {
        notesTextareaEl.value = (userState && userState.notes) || "";
        notesSaveStatusEl.textContent = "บันทึกแล้ว";
        notesSaveStatusEl.classList.remove("saving");
        openModal("notesModal");
        notesTextareaEl.focus();
    }

    // --- Google Apps Script / Sheets Sync Engine ---
    function loadSyncConfig() {
        try {
            const raw = localStorage.getItem(SYNC_CONFIG_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            syncConfig = {
                url: typeof parsed.url === "string" ? parsed.url.trim() : "",
                pin: typeof parsed.pin === "string" ? parsed.pin : ""
            };
        } catch {
            syncConfig = { url: "", pin: "" };
        }
    }

    function saveSyncConfig() {
        localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig));
    }

    function isSyncConfigured() {
        return Boolean(syncConfig.url && syncConfig.pin);
    }

    function setSyncStatus(status, customLabel) {
        syncStatus = status;
        syncStatusBtn.dataset.status = status;
        const labelMap = {
            local: "เครื่องนี้",
            syncing: "กำลังซิงก์",
            synced: "ซิงก์แล้ว",
            offline: "ออฟไลน์",
            error: "ผิดพลาด"
        };
        syncLabelEl.textContent = customLabel || labelMap[status] || "เครื่องนี้";
        updateSyncModalCard();
    }

    function updateSyncModalCard() {
        const connected = isSyncConfigured();
        syncStatusCardEl.classList.toggle("connected", connected && syncStatus === "synced");
        disconnectSyncBtn.hidden = !connected;

        if (!connected) {
            syncCardTitleEl.textContent = "โหมดบันทึกเฉพาะเครื่องนี้";
            syncCardDescEl.textContent = "สถานะที่ติ๊กถูกจำในเครื่องนี้ทันที เชื่อมต่อ Google Sheets เพื่อซิงก์ข้ามมือถือและคอม";
            return;
        }
        if (syncStatus === "synced") {
            syncCardTitleEl.textContent = "เชื่อมต่อ Google Sheets แล้ว";
            syncCardDescEl.textContent = lastSyncText
                ? `ซิงก์ล่าสุดเมื่อ ${lastSyncText}`
                : "ทุกการเปลี่ยนแปลงจะซิงก์ขึ้นชีตให้อัตโนมัติ";
        } else if (syncStatus === "syncing") {
            syncCardTitleEl.textContent = "กำลังซิงก์ข้อมูล...";
            syncCardDescEl.textContent = "กำลังสื่อสารกับ Google Apps Script";
        } else if (syncStatus === "offline") {
            syncCardTitleEl.textContent = "ออฟไลน์ — บันทึกในเครื่องไว้แล้ว";
            syncCardDescEl.textContent = "จะอัปโหลดขึ้น Google Sheets อัตโนมัติเมื่อกลับมาออนไลน์";
        } else {
            syncCardTitleEl.textContent = "ซิงก์ไม่สำเร็จ";
            syncCardDescEl.textContent = "ตรวจสอบ URL, PIN หรือสิทธิ์การ Deploy (Who has access: Anyone)";
        }
    }

    function scheduleCloudPush() {
        if (!isSyncConfigured()) return;
        if (!navigator.onLine) {
            setSyncStatus("offline");
            return;
        }
        clearTimeout(syncTimer);
        setSyncStatus("syncing");
        syncTimer = setTimeout(() => {
            pushCloudState();
        }, 1200);
    }

    async function cloudGet(params) {
        const url = new URL(syncConfig.url);
        url.searchParams.set("pin", syncConfig.pin);
        Object.keys(params).forEach((k) => url.searchParams.set(k, params[k]));
        const res = await fetch(url.toString(), { method: "GET", redirect: "follow" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    async function cloudPost(bodyObj) {
        // Use text/plain to bypass CORS OPTIONS preflight on Google Apps Script
        const res = await fetch(syncConfig.url, {
            method: "POST",
            redirect: "follow",
            headers: { "Content-Type": "text/plain;charset=utf-8" },
            body: JSON.stringify({ ...bodyObj, pin: syncConfig.pin })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    async function testSyncConnection(url, pin) {
        const testUrl = new URL(url);
        testUrl.searchParams.set("action", "ping");
        testUrl.searchParams.set("pin", pin);
        const res = await fetch(testUrl.toString(), { method: "GET", redirect: "follow" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }

    async function pullAndReconcileCloud() {
        if (!isSyncConfigured() || !currentTrip) return;
        if (!navigator.onLine) {
            setSyncStatus("offline");
            return;
        }
        setSyncStatus("syncing");
        try {
            const resp = await cloudGet({ action: "get", tripId: currentTrip.id });
            if (!resp.ok) {
                throw new Error(resp.error || "SYNC_ERROR");
            }
            const cloud = resp.data;
            const localTime = userState.updatedAt ? Date.parse(userState.updatedAt) : 0;
            const cloudTime = cloud && cloud.updatedAt ? Date.parse(cloud.updatedAt) : 0;

            if (cloud && cloud.state && cloudTime > localTime && !userState.dirty) {
                userState = {
                    tripId: currentTrip.id,
                    updatedAt: cloud.updatedAt,
                    dirty: false,
                    itemStates: cloud.state.itemStates || {},
                    customItems: Array.isArray(cloud.state.customItems) ? cloud.state.customItems : [],
                    notes: typeof cloud.state.notes === "string" ? cloud.state.notes : ""
                };
                saveLocalState(false);
                renderAll();
                updateNotesIndicator();
                markSyncedNow();
                showToast("ดึงสถานะล่าสุดจาก Google Sheets แล้ว");
            } else if (cloud && cloud.state && cloudTime > localTime && userState.dirty) {
                // Cloud is strictly newer while local has dirty edits — merge item states safely
                userState = {
                    tripId: currentTrip.id,
                    updatedAt: new Date().toISOString(),
                    dirty: true,
                    itemStates: { ...(cloud.state.itemStates || {}), ...(userState.itemStates || {}) },
                    customItems: mergeCustomItems(cloud.state.customItems, userState.customItems),
                    notes: userState.notes || cloud.state.notes || ""
                };
                saveLocalState(false);
                await pushCloudState();
                renderAll();
                updateNotesIndicator();
            } else if (userState.dirty || (!cloud && localTime > 0)) {
                await pushCloudState();
            } else {
                markSyncedNow();
            }
        } catch (err) {
            console.error("Cloud pull failed:", err);
            setSyncStatus("error");
            if (String(err.message) === "INVALID_PIN") {
                showToast("⚠️ รหัส PIN ไม่ถูกต้อง");
            }
        }
    }

    function mergeCustomItems(cloudList, localList) {
        const map = new Map();
        (Array.isArray(cloudList) ? cloudList : []).forEach((it) => map.set(it.id, it));
        (Array.isArray(localList) ? localList : []).forEach((it) => map.set(it.id, it));
        return Array.from(map.values());
    }

    async function pushCloudState() {
        if (!isSyncConfigured() || !currentTrip) return;
        if (!navigator.onLine) {
            setSyncStatus("offline");
            return;
        }
        setSyncStatus("syncing");
        try {
            const payloadState = {
                tripId: currentTrip.id,
                updatedAt: userState.updatedAt || new Date().toISOString(),
                itemStates: userState.itemStates || {},
                customItems: userState.customItems || [],
                notes: userState.notes || ""
            };
            const resp = await cloudPost({
                tripId: currentTrip.id,
                tripTitle: `${currentTrip.title} (${currentTrip.days} วัน)`,
                state: payloadState
            });
            if (!resp.ok) throw new Error(resp.error || "SYNC_ERROR");
            userState.dirty = false;
            saveLocalState(false);
            markSyncedNow();
        } catch (err) {
            console.error("Cloud push failed:", err);
            setSyncStatus("error");
        }
    }

    function markSyncedNow() {
        const now = new Date();
        lastSyncText = now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
        setSyncStatus("synced");
    }

    function openSyncModal() {
        syncUrlInputEl.value = syncConfig.url;
        syncPinInputEl.value = syncConfig.pin;
        updateSyncModalCard();
        openModal("syncModal");
    }

    // --- Backup / Restore / Reset ---
    function exportStateJson() {
        if (!currentTrip || !userState) return;
        const blob = new Blob([JSON.stringify(userState, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `tripcheck-${currentTrip.id}-backup.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast("ดาวน์โหลดไฟล์สำรองแล้ว");
    }

    function importStateJson(file) {
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result || "{}"));
                userState = {
                    tripId: currentTrip.id,
                    updatedAt: new Date().toISOString(),
                    dirty: true,
                    itemStates: parsed.itemStates && typeof parsed.itemStates === "object" ? parsed.itemStates : {},
                    customItems: Array.isArray(parsed.customItems) ? parsed.customItems : [],
                    notes: typeof parsed.notes === "string" ? parsed.notes : ""
                };
                saveLocalState(true);
                renderAll();
                updateNotesIndicator();
                showToast("นำเข้าข้อมูลเรียบร้อยแล้ว");
                closeModal("syncModal");
            } catch {
                showToast("⚠️ ไฟล์ JSON ไม่ถูกต้อง");
            }
        };
        reader.readAsText(file);
    }

    function resetCurrentTrip() {
        if (!currentTrip) return;
        const ok = window.confirm(
            `ต้องการรีเซ็ตสถานะการติ๊กทั้งหมดของทริป "${currentTrip.title}" หรือไม่?\n\n(รายการที่เพิ่มเองและโน้ตจะยังอยู่)`
        );
        if (!ok) return;
        userState.itemStates = {};
        celebrationTriggered = {};
        saveLocalState(true);
        renderAll();
        closeModal("syncModal");
        showToast("รีเซ็ตสถานะการติ๊กเรียบร้อยแล้ว");
    }

    // --- Modal Helpers ---
    function openModal(modalId) {
        const modal = el(modalId);
        if (!modal) return;
        modal.hidden = false;
        document.body.style.overflow = "hidden";
    }

    function closeModal(modalId) {
        const modal = el(modalId);
        if (!modal) return;
        modal.hidden = true;
        const anyOpen = Array.from(document.querySelectorAll(".modal-overlay")).some((m) => !m.hidden);
        if (!anyOpen) {
            document.body.style.overflow = "";
        }
    }

    // --- Global Events ---
    function bindGlobalEvents() {
        themeToggleBtn.addEventListener("click", toggleTheme);
        notesBtn.addEventListener("click", openNotesModal);
        summaryBtn.addEventListener("click", openSummaryModal);
        syncStatusBtn.addEventListener("click", openSyncModal);
        copySummaryBtn.addEventListener("click", copySummaryText);

        tripSelectEl.addEventListener("change", () => {
            switchTrip(tripSelectEl.value).catch((err) => {
                console.error(err);
                showToast("⚠️ เปลี่ยนทริปไม่สำเร็จ");
            });
        });

        // Search
        searchInputEl.addEventListener("input", () => {
            searchQuery = searchInputEl.value.trim();
            clearSearchBtn.hidden = !searchQuery;
            renderCategories();
        });
        clearSearchBtn.addEventListener("click", () => {
            searchInputEl.value = "";
            searchQuery = "";
            clearSearchBtn.hidden = true;
            renderCategories();
            searchInputEl.focus();
        });
        resetFilterBtn.addEventListener("click", () => {
            activeFilter = "all";
            searchQuery = "";
            searchInputEl.value = "";
            clearSearchBtn.hidden = true;
            renderFilterChips();
            renderCategories();
        });

        // Notes auto-save (600ms debounce)
        notesTextareaEl.addEventListener("input", () => {
            notesSaveStatusEl.textContent = "กำลังพิมพ์...";
            notesSaveStatusEl.classList.add("saving");
            clearTimeout(notesSaveTimer);
            notesSaveTimer = setTimeout(() => {
                userState.notes = notesTextareaEl.value;
                saveLocalState(true);
                updateNotesIndicator();
                notesSaveStatusEl.textContent = "บันทึกแล้ว";
                notesSaveStatusEl.classList.remove("saving");
            }, 600);
        });

        // Sync modal buttons
        testSyncBtn.addEventListener("click", async () => {
            const url = syncUrlInputEl.value.trim();
            const pin = syncPinInputEl.value;
            if (!url || !pin) {
                showToast("⚠️ กรุณากรอก URL และ PIN ให้ครบ");
                return;
            }
            testSyncBtn.disabled = true;
            try {
                const resp = await testSyncConnection(url, pin);
                if (resp.ok) {
                    showToast("✅ เชื่อมต่อ Google Sheets สำเร็จ");
                } else {
                    showToast(`⚠️ เชื่อมต่อไม่สำเร็จ: ${resp.error || "Unknown"}`);
                }
            } catch {
                showToast("⚠️ ไม่สามารถเรียก URL ได้ ตรวจสอบสิทธิ์การ Deploy");
            } finally {
                testSyncBtn.disabled = false;
            }
        });

        saveSyncBtn.addEventListener("click", async () => {
            const url = syncUrlInputEl.value.trim();
            const pin = syncPinInputEl.value;
            if (!url || !pin) {
                showToast("⚠️ กรุณากรอก URL และ PIN ให้ครบ");
                return;
            }
            syncConfig = { url, pin };
            saveSyncConfig();
            showToast("บันทึกการตั้งค่าแล้ว กำลังซิงก์...");
            await pullAndReconcileCloud();
        });

        syncNowBtn.addEventListener("click", async () => {
            if (!isSyncConfigured()) {
                showToast("⚠️ กรุณาบันทึก URL และ PIN ก่อน");
                return;
            }
            await pullAndReconcileCloud();
        });

        disconnectSyncBtn.addEventListener("click", () => {
            syncConfig = { url: "", pin: "" };
            saveSyncConfig();
            syncUrlInputEl.value = "";
            syncPinInputEl.value = "";
            lastSyncText = "";
            setSyncStatus("local");
            showToast("ยกเลิกการเชื่อมต่อ Google Sheets แล้ว");
        });

        exportStateBtn.addEventListener("click", exportStateJson);
        importStateBtn.addEventListener("click", () => importFileInputEl.click());
        importFileInputEl.addEventListener("change", () => {
            const file = importFileInputEl.files && importFileInputEl.files[0];
            if (file) importStateJson(file);
            importFileInputEl.value = "";
        });
        resetTripBtn.addEventListener("click", resetCurrentTrip);

        // Close buttons & overlay click
        document.querySelectorAll("[data-close]").forEach((btn) => {
            btn.addEventListener("click", () => closeModal(btn.dataset.close));
        });
        document.querySelectorAll(".modal-overlay").forEach((overlay) => {
            overlay.addEventListener("click", (e) => {
                if (e.target === overlay) closeModal(overlay.id);
            });
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                closeModal("notesModal");
                closeModal("summaryModal");
                closeModal("syncModal");
            }
        });

        // Auto-flush offline edits when connection returns
        window.addEventListener("online", () => {
            if (isSyncConfigured() && userState && userState.dirty) {
                pushCloudState();
            } else if (isSyncConfigured()) {
                pullAndReconcileCloud();
            }
        });
        window.addEventListener("offline", () => {
            if (isSyncConfigured()) setSyncStatus("offline");
        });
    }

    // --- Helpers ---
    function createChevronSvg() {
        const ns = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("class", "chevron");
        svg.setAttribute("width", "16");
        svg.setAttribute("height", "16");
        svg.setAttribute("view", "0 0 24 24");
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "2.2");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "m6 9 6 6 6-6");
        svg.appendChild(path);
        return svg;
    }

    function showBanner(msg) {
        appBannerEl.textContent = msg;
        appBannerEl.hidden = false;
    }

    function showToast(message) {
        const toast = document.createElement("div");
        toast.className = "toast";
        toast.textContent = message;
        toastContainerEl.appendChild(toast);
        setTimeout(() => toast.remove(), 2600);
    }

    function launchConfetti() {
        const canvas = document.createElement("canvas");
        canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:300";
        document.body.appendChild(canvas);

        const ctx = canvas.getContext("2d");
        const width = (canvas.width = window.innerWidth);
        const height = (canvas.height = window.innerHeight);
        const colors = ["#ea580c", "#10b981", "#f59e0b", "#0ea5e9", "#ec4899"];
        const pieces = Array.from({ length: 85 }, () => ({
            x: Math.random() * width,
            y: -20 - Math.random() * height * 0.4,
            s: 5 + Math.random() * 6,
            vx: -2 + Math.random() * 4,
            vy: 3 + Math.random() * 4,
            c: colors[Math.floor(Math.random() * colors.length)],
            r: Math.random() * Math.PI
        }));

        let frame = 0;
        function draw() {
            ctx.clearRect(0, 0, width, height);
            const alpha = Math.max(0, 1 - frame / 130);
            ctx.globalAlpha = alpha;
            pieces.forEach((p) => {
                p.x += p.vx;
                p.y += p.vy;
                p.r += 0.08;
                ctx.save();
                ctx.translate(p.x, p.y);
                ctx.rotate(p.r);
                ctx.fillStyle = p.c;
                ctx.fillRect(-p.s / 2, -p.s / 2, p.s, p.s * 0.6);
                ctx.restore();
            });
            frame++;
            if (frame < 130) {
                requestAnimationFrame(draw);
            } else {
                canvas.remove();
            }
        }
        requestAnimationFrame(draw);
    }

    function registerServiceWorker() {
        if (!("serviceWorker" in navigator)) return;
        const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";
        if (location.protocol === "https:" || isLocal) {
            navigator.serviceWorker.register("./sw.js").catch((err) => {
                console.warn("SW registration skipped:", err);
            });
        }
    }
})();
