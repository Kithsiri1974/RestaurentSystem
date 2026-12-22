const tabs = document.querySelectorAll('.top-tab');
const subCatContainer = document.getElementById('sub-cat-container');
const gridContainer = document.getElementById('grid-container');
const dashboardContainer = document.getElementById('dashboard-container');
const toggleBillBtn = document.getElementById('toggle-bill-btn');
const billPanel = document.getElementById('bill-panel');
const toggleKotBtn = document.getElementById('toggle-kot-btn');
const kotPanel = document.getElementById('kot-panel');
const todaySpecialTrack = document.getElementById('today-special-track');

// Authentication state tracking
let currentUserCode = '';
let currentUserName = '';

let selectedPaymentMethod = 'cash';
let isAlreadyEntered = true;
let isKotDrawerOpen = false;
let isLoadingKots = false;
let allCurrentData = [];
let cart = {};
let groupedKotsCache = [];
let closedKotGroupKeys = new Set();

function syncKotDrawerHeader(count) {
  if (kotPanel) {
    const panelTitle = kotPanel.querySelector('.bill-title');
    if (panelTitle) {
      panelTitle.textContent = currentUserName
        ? `Pending KOTs (${currentUserName})`
        : 'Pending KOTs';
    }
  }

  if (toggleKotBtn) {
    const badge = document.getElementById('kot-count-badge');
    const resolvedCount = count !== undefined ? count : (badge ? badge.textContent : '0');
    toggleKotBtn.innerHTML = `${isKotDrawerOpen ? '◄ KOT' : '► KOT'} <span class="kot-badge" id="kot-count-badge">${resolvedCount}</span>`;
  }
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeJsSingle(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '&quot;');
}

async function fetchJsonSafe(url, options = {}) {
  const response = await fetch(url, options);
  const rawText = await response.text();
  let data = {};

  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch (_) {
      data = {
        error: response.ok
          ? 'Invalid JSON response from server.'
          : `HTTP ${response.status} (${response.statusText || 'Request failed'})`
      };
    }
  }

  return { response, data };
}

function isHandoverStatus(rawStatus) {
  const normalized = String(rawStatus || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
  return normalized === 'HNDTO STU' || normalized === 'HND TO STU';
}

function closeKotTable(encodedGroupKey) {
  const groupKey = decodeURIComponent(encodedGroupKey || '');
  if (!groupKey) return;

  closedKotGroupKeys.add(groupKey);
  groupedKotsCache = groupedKotsCache.filter(g => g.groupKey !== groupKey);
  renderGroupedKots();
}

// Handle System Login Verification
document.addEventListener('DOMContentLoaded', () => {
  const loginBtn = document.getElementById('login-btn');
  const userCodeInput = document.getElementById('user-code-input');
  const loginModal = document.getElementById('login-modal');
  const loginError = document.getElementById('login-error');

  syncKotDrawerHeader('0');

  const handleLogin = async () => {
    const code = userCodeInput ? userCodeInput.value.trim() : '';
    if (!code) {
      if (loginError) {
        loginError.innerText = 'Please enter an access code.';
        loginError.style.display = 'block';
      }
      return;
    }

    try {
      if (loginBtn) {
        loginBtn.disabled = true;
        loginBtn.innerText = 'VERIFYING...';
      }
      if (loginError) loginError.style.display = 'none';

      const { response, data: result } = await fetchJsonSafe('/api/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code })
      });

      console.log('Login Response:', response.status, result);

      if (response.ok && result.success) {
        currentUserCode = result.code;
        currentUserName = result.user;
        if (loginModal) loginModal.style.display = 'none';
        syncKotDrawerHeader();

        // Load application data after successful login
        loadTodaySpecial();
        loadPendingKots();
        const activeTab = document.querySelector('.top-tab.active');
        if (activeTab) {
          const itemType = activeTab.getAttribute('data-type');
          const glow = activeTab.getAttribute('data-glow');
          const border = activeTab.getAttribute('data-border');
          loadCategoryData(itemType, glow, border);
        }
      } else if (loginError) {
        loginError.innerText = result.error || `Verification failed (HTTP ${response.status}).`;
        loginError.style.display = 'block';
      }
    } catch (err) {
      console.error('Login Network Error:', err);
      if (loginError) {
        loginError.innerText = 'Network error. Could not verify code.';
        loginError.style.display = 'block';
      }
    } finally {
      if (loginBtn) {
        loginBtn.disabled = false;
        loginBtn.innerText = 'ENTER SYSTEM';
      }
    }
  };

  if (loginBtn) {
    loginBtn.addEventListener('click', handleLogin);
  }

  if (userCodeInput) {
    userCodeInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        handleLogin();
      }
    });
  }

  // Populate Table Number Dropdown (1 to 20) and handle selection
  const tableNoInput = document.getElementById('table-no-input');
  const headcountInput = document.getElementById('headcount-input');

  if (tableNoInput) {
    if (tableNoInput.tagName === 'SELECT') {
      tableNoInput.innerHTML = '<option value="" disabled selected>Table No</option>';
      for (let i = 1; i <= 20; i++) {
        const option = document.createElement('option');
        option.value = i;
        option.textContent = i;
        tableNoInput.appendChild(option);
      }
    }

    const fetchHeadcount = async () => {
      const tableNo = tableNoInput.value.trim();
      if (!tableNo) return;

      try {
        const { response, data } = await fetchJsonSafe(`/api/table-status/${encodeURIComponent(tableNo)}`);
        if (response.ok && data.success && data.headcount) {
          if (headcountInput) {
            headcountInput.value = data.headcount;
            headcountInput.readOnly = false;
          }
        } else if (headcountInput) {
          headcountInput.value = '';
          headcountInput.readOnly = false;
        }
      } catch (err) {
        console.error('Failed to fetch table headcount:', err);
      } finally {
        if (headcountInput) {
          headcountInput.focus();
          headcountInput.select();
        }
      }
    };

    tableNoInput.addEventListener('change', fetchHeadcount);
  }
});

// BILL DRAWER TOGGLE (RIGHT SIDE)
if (toggleBillBtn && billPanel) {
  toggleBillBtn.addEventListener('click', () => {
    billPanel.classList.toggle('active');
    toggleBillBtn.classList.toggle('active');
  });
}

// KOT DRAWER TOGGLE (LEFT SIDE)
function setKotDrawerOpen(open) {
  isKotDrawerOpen = Boolean(open);
  if (kotPanel) kotPanel.classList.toggle('active', isKotDrawerOpen);
  if (toggleKotBtn) toggleKotBtn.classList.toggle('active', isKotDrawerOpen);
  syncKotDrawerHeader();
}

if (toggleKotBtn) {
  toggleKotBtn.addEventListener('click', () => {
    setKotDrawerOpen(!isKotDrawerOpen);
    if (isKotDrawerOpen) {
      loadPendingKots();
    }
  });
}

function countUnservedKots(groups) {
  return groups.reduce((acc, group) => {
    if (closedKotGroupKeys.has(group.groupKey)) return acc;
    return acc + 1;
  }, 0);
}

function renderGroupedKots() {
  const container = document.getElementById('kot-items-container');
  if (!container) return;

  const visibleGroups = groupedKotsCache.filter(group => !closedKotGroupKeys.has(group.groupKey));
  syncKotDrawerHeader(countUnservedKots(visibleGroups));

  if (visibleGroups.length === 0) {
    container.innerHTML = '<p style="color:#888; font-size: 10px;">No pending KOTs.</p>';
    return;
  }

  container.innerHTML = visibleGroups.map((group) => {
    const tableLabel = group.table_no ? `T${group.table_no}` : 'TAK';
    const payLabel = Array.from(group.pay_methods).join('/');
    const ticketSummary = group.reqNos.length === 1
      ? `#${group.reqNos[0]}`
      : `${group.reqNos.length} KOTs`;

    const timeLabel = group.latestTime
      ? new Date(group.latestTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';

    const allItemsServed = group.items.length > 0 && group.items.every(
      item => String(item.status || '').trim().toUpperCase() === 'SERVED'
    );

    const itemsHtml = group.items.map((item, itemIdx) => {
      const rawStatus = String(item.status || 'PENDING').trim();
      const statusUpper = rawStatus.toUpperCase();
      const isServed = statusUpper === 'SERVED';
      const isKitchen = statusUpper === 'KITCHEN';
      const isHandover = isHandoverStatus(rawStatus);
      const size = item.item_size ? ` (${item.item_size})` : '';
      const badgeClass = isServed
        ? 'status-served'
        : (isHandover ? 'status-handover' : (isKitchen ? 'status-kitchen' : 'status-pending'));
      const badgeText = isServed ? 'SERVED ✓' : rawStatus;
      const badgeId = `kot-status-${group.groupKey}-${itemIdx}`.replace(/[^a-zA-Z0-9_-]/g, '_');

      let actionHtml = '';
      if (!allItemsServed) {
        const canMarkServed = !isServed && isHandover;
        const btnClass = isServed
          ? 'btn-served-done'
          : (canMarkServed ? 'btn-mark-served' : 'btn-mark-served btn-disabled-gate');
        const btnLabel = isServed
          ? '✓ SERVED'
          : (canMarkServed ? '☐ MARK SERVED' : 'WAIT HND TO STU');
        const disabledAttr = canMarkServed ? '' : 'disabled';

        actionHtml = `
          <button
            type="button"
            class="btn-item-action ${btnClass}"
            ${disabledAttr}
            onclick="markKotItemServed('${encodeURIComponent(group.groupKey)}', ${itemIdx}, this, '${badgeId}')"
          >
            ${btnLabel}
          </button>
        `;
      }

      return `
        <div class="kot-item">
          <div class="item-row">
            <div class="item-name">${escapeHtml(item.qty)}× ${escapeHtml(item.it_desc)}${escapeHtml(size)}</div>
            <div class="status-badge ${badgeClass}" id="${badgeId}">${escapeHtml(badgeText)}</div>
          </div>
          ${actionHtml}
        </div>
      `;
    }).join('');

    const closeTableHtml = allItemsServed
      ? `
        <button
          type="button"
          class="btn-close-table"
          onclick="closeKotTable('${encodeURIComponent(group.groupKey)}')"
        >
          Close the table
        </button>
      `
      : '';

    return `
      <div class="kot-card" data-group-key="${escapeHtml(encodeURIComponent(group.groupKey))}">
        <div class="kot-header">
          <div class="kot-id">${escapeHtml(tableLabel)} • ${escapeHtml(ticketSummary)} ${escapeHtml(payLabel)}</div>
          ${timeLabel ? `<div class="kot-time">${escapeHtml(timeLabel)}</div>` : ''}
        </div>
        ${itemsHtml}
        ${closeTableHtml}
      </div>
    `;
  }).join('');
}

// LOAD & RENDER PENDING KOTS (READ-ONLY GET, GROUPED BY TABLE, FILTERED BY LOGGED USER)
async function loadPendingKots() {
  const container = document.getElementById('kot-items-container');
  const refreshBtn = document.getElementById('btn-refresh-kots');
  if (!container || isLoadingKots) return;

  isLoadingKots = true;
  if (refreshBtn) {
    refreshBtn.disabled = true;
    refreshBtn.textContent = 'REFRESHING...';
  }

  try {
    const params = new URLSearchParams();
    if (currentUserName) params.set('user', currentUserName);
    if (currentUserCode) params.set('code', currentUserCode);

    const queryString = params.toString();
    const url = queryString ? `/api/pending-kots?${queryString}` : '/api/pending-kots';

    const { response: res, data } = await fetchJsonSafe(url, { method: 'GET', cache: 'no-store' });
    if (!res.ok) throw new Error(data.error || `HTTP error! status: ${res.status}`);

    const rawKots = Array.isArray(data) ? data : (data.kots || []);

    const tableMap = new Map();

    for (const kot of rawKots) {
      const reqNo = String(kot.req_no || kot.reqNo || '').trim();
      const rawTable = String(kot.table_no || '').trim();
      const normalizedTable = rawTable.toLowerCase();
      const isNonTable = !rawTable || ['pre-order', 'takeaway', 'na', 'n/a', 'none'].includes(normalizedTable);
      const groupKey = isNonTable ? `REQ:${reqNo}` : `TABLE:${normalizedTable}`;

      if (!tableMap.has(groupKey)) {
        tableMap.set(groupKey, {
          groupKey,
          table_no: isNonTable ? '' : rawTable,
          reqNos: reqNo ? [reqNo] : [],
          pay_methods: new Set(kot.pay_method ? [String(kot.pay_method).toUpperCase()] : []),
          latestTime: kot.reach_time || kot.req_date || '',
          items: []
        });
      }

      const group = tableMap.get(groupKey);
      if (reqNo && !group.reqNos.includes(reqNo)) {
        group.reqNos.push(reqNo);
      }
      if (kot.pay_method) {
        group.pay_methods.add(String(kot.pay_method).toUpperCase());
      }

      const candidateTime = kot.reach_time || kot.req_date || '';
      if (candidateTime && (!group.latestTime || new Date(candidateTime) > new Date(group.latestTime))) {
        group.latestTime = candidateTime;
      }

      for (const item of (kot.items || [])) {
        const rawStatus = String(item.status || '').trim();
        const statusUpper = rawStatus.toUpperCase();
        const isServed = statusUpper === 'SERVED' || item.served === true || item.req_served === true;
        const isReady = item.req_ok === true || kot.req_ok === true;

        group.items.push({
          id: item.id ?? item.line_id ?? null,
          req_no: String(item.req_no || reqNo || '').trim(),
          it_code: String(item.it_code || '').trim(),
          it_desc: item.it_desc || item.item_name || 'Item',
          item_size: String(item.item_size || '').trim(),
          qty: parseFloat(item.qty) || 1,
          status: isServed ? 'SERVED' : (rawStatus || (isReady ? 'READY' : 'PENDING'))
        });
      }
    }

    groupedKotsCache = Array.from(tableMap.values()).filter(
      group => !closedKotGroupKeys.has(group.groupKey)
    );
    renderGroupedKots();
  } catch (err) {
    console.error('Pending KOTs Fetch Error:', err);
    container.innerHTML = '<p style="color:#c0392b; font-size: 10px;">Failed to load KOTs.</p>';
  } finally {
    isLoadingKots = false;
    if (refreshBtn) {
      refreshBtn.disabled = false;
      refreshBtn.textContent = 'REFRESH KOTS';
    }
  }
}

// MARK A SINGLE KOT ITEM AS SERVED AND PERSIST TO BACKEND
async function markKotItemServed(encodedGroupKey, itemIdx, btnEl, statusBadgeId) {
  const groupKey = decodeURIComponent(encodedGroupKey || '');
  const group = groupedKotsCache.find(g => g.groupKey === groupKey);
  if (!group || !group.items[itemIdx]) return;

  const item = group.items[itemIdx];
  if (!isHandoverStatus(item.status)) return;

  const targetReqNo = String(item.req_no || (group.reqNos.length === 1 ? group.reqNos[0] : '') || '').trim();

  try {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'SAVING...';
    }

    const { response: res, data: result } = await fetchJsonSafe('/api/kot/serve-item', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: item.id,
        reqNo: targetReqNo,
        itCode: item.it_code,
        itemName: item.it_desc,
        itemSize: item.item_size,
        status: 'SERVED',
        userCode: currentUserCode
      })
    });

    if (!res.ok || result.success === false) {
      throw new Error(result.error || `HTTP error! status: ${res.status}`);
    }

    item.status = result.item?.status || 'SERVED';
    if (result.item?.row_id) {
      item.id = result.item.row_id;
    }

    if (typeof window.markKotItemServedUI === 'function' && btnEl) {
      window.markKotItemServedUI(btnEl, statusBadgeId);
    }

    renderGroupedKots();
  } catch (err) {
    console.error('Mark KOT Item Served Error:', err);
    alert(`Could not mark item as SERVED: ${err.message}`);
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.textContent = '☐ MARK SERVED';
    }
  }
}

function selectPayment(method) {
  selectedPaymentMethod = method;
  const cashBtn = document.getElementById('pay-cash-btn');
  const cardBtn = document.getElementById('pay-card-btn');
  if (cashBtn) cashBtn.classList.toggle('active', method === 'cash');
  if (cardBtn) cardBtn.classList.toggle('active', method === 'card');
}

function setEnteredStatus(entered) {
  isAlreadyEntered = entered;

  const yesBtn = document.getElementById('entered-yes-btn');
  const noBtn = document.getElementById('entered-no-btn');
  if (yesBtn) yesBtn.classList.toggle('active', entered);
  if (noBtn) noBtn.classList.toggle('active', !entered);

  const tableBox = document.getElementById('table-box');
  const reachTimeBox = document.getElementById('reach-time-box');
  const reachTimeInput = document.getElementById('reach-time-input');
  const headcountInput = document.getElementById('headcount-input');

  if (entered) {
    if (tableBox) tableBox.style.display = 'flex';
    if (reachTimeBox) reachTimeBox.style.display = 'none';
    if (reachTimeInput) reachTimeInput.value = '';
  } else {
    if (tableBox) tableBox.style.display = 'none';
    if (reachTimeBox) reachTimeBox.style.display = 'flex';
    const tableNoInput = document.getElementById('table-no-input');
    if (tableNoInput) tableNoInput.value = '';
    if (headcountInput) {
      headcountInput.value = '';
      headcountInput.readOnly = false;
    }
  }
}

function formatPhoneNumber(input) {
  let digits = input.value.replace(/\D/g, '');
  if (digits.length > 10) digits = digits.substring(0, 10);

  if (digits.length > 3) {
    input.value = `${digits.substring(0, 3)} ${digits.substring(3)}`;
  } else {
    input.value = digits;
  }
}

function getValidPrice(item) {
  if (item.price !== undefined && item.price !== null && parseFloat(item.price) > 0) {
    return parseFloat(item.price);
  }
  if (item.price_std !== undefined && item.price_std !== null && parseFloat(item.price_std) > 0) {
    return parseFloat(item.price_std);
  }
  if (item.item_price !== undefined && item.item_price !== null && parseFloat(item.item_price) > 0) {
    return parseFloat(item.item_price);
  }
  if (item.variations && item.variations.length > 0) {
    const firstVarPrice = parseFloat(item.variations[0].price || item.variations[0].price_std || 0);
    if (firstVarPrice > 0) return firstVarPrice;
  }
  return 0;
}

async function loadTodaySpecial() {
  if (!todaySpecialTrack) return;

  try {
    const { response: res, data } = await fetchJsonSafe('/api/stock-mast?td_special=yes');
    if (!res.ok) throw new Error(data.error || `HTTP error! status: ${res.status}`);

    const specials = Array.isArray(data) ? data : [];

    if (specials.length === 0) {
      todaySpecialTrack.innerHTML = '<div class="status-msg" style="font-size:11px; padding-left:15px;">No specials available</div>';
      return;
    }

    const fallbackImg = 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=500&auto=format&fit=crop&q=80';

    const buildItemHTML = (item) => {
      const rawPrice = getValidPrice(item);
      const priceDisplay = rawPrice.toFixed(2);
      const name = item.item_name || '';
      const itemType = item.item_type || '';
      const itemCat = item.item_cat || '';

      return `
        <div class="special-item-card"
             style="cursor: pointer;"
             onclick="selectSpecialItem('${escapeJsSingle(name)}', '${escapeJsSingle(itemType)}', '${escapeJsSingle(itemCat)}')">
          <img class="special-img" src="${escapeHtml(item.pic_link || fallbackImg)}"
               alt="${escapeHtml(name)}"
               onerror="this.src='${fallbackImg}'" />
          <div class="special-info">
            <span class="special-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
            <span class="special-price">Rs. ${priceDisplay}</span>
          </div>
        </div>
      `;
    };

    const listHTML = specials.map(buildItemHTML).join('');
    todaySpecialTrack.innerHTML = listHTML + listHTML;

    const totalItems = specials.length * 2;
    const speedInSeconds = Math.max(15, totalItems * 3);
    todaySpecialTrack.style.animationDuration = `${speedInSeconds}s`;
  } catch (err) {
    console.error('Today Special Fetch Error:', err);
    todaySpecialTrack.innerHTML = '<div class="status-msg" style="font-size:11px; padding-left:15px;">Failed to load specials.</div>';
  }
}

async function selectSpecialItem(itemName, itemType, itemCat) {
  const currentActiveTab = document.querySelector('.top-tab.active');
  const currentType = currentActiveTab ? currentActiveTab.getAttribute('data-type') : null;
  const targetTab = Array.from(tabs).find(t => t.getAttribute('data-type') === itemType);

  if (targetTab && currentType !== itemType) {
    tabs.forEach(t => t.classList.remove('active'));
    targetTab.classList.add('active');

    const glow = targetTab.getAttribute('data-glow');
    const border = targetTab.getAttribute('data-border');

    await loadCategoryData(itemType, glow, border);
  }

  if (itemCat && subCatContainer) {
    const subCatTabs = subCatContainer.querySelectorAll('.sub-cat-item');
    subCatTabs.forEach(sub => {
      if (sub.innerText.trim().toLowerCase() === itemCat.trim().toLowerCase()) {
        filterBySubCat(itemCat, sub);
      }
    });
  }

  setTimeout(() => {
    if (!gridContainer) return;
    const cards = gridContainer.querySelectorAll('.category-card');
    cards.forEach(card => {
      const nameEl = card.querySelector('.category-name');
      if (nameEl && nameEl.innerText.trim().toLowerCase() === String(itemName).trim().toLowerCase()) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });

        card.style.transition = 'all 0.3s ease';
        card.style.borderColor = 'var(--neon-yellow)';
        card.style.boxShadow = '0 0 25px var(--neon-yellow)';

        setTimeout(() => {
          card.style.borderColor = '';
          card.style.boxShadow = '';
        }, 2500);
      }
    });
  }, 120);
}

async function loadCategoryData(type, glowColor, borderColor) {
  try {
    if (dashboardContainer) {
      dashboardContainer.style.boxShadow = `0 0 30px ${glowColor}`;
      dashboardContainer.style.borderColor = borderColor;
    }

    if (subCatContainer) subCatContainer.innerHTML = '<div class="status-msg">Loading...</div>';
    if (gridContainer) gridContainer.innerHTML = '<div class="status-msg">Loading...</div>';

    const { response: res, data } = await fetchJsonSafe(`/api/stock-mast?item_type=${encodeURIComponent(type || '')}`);
    if (!res.ok) throw new Error(data.error || `HTTP error! status: ${res.status}`);

    allCurrentData = Array.isArray(data) ? data : [];

    if (allCurrentData.length === 0) {
      if (subCatContainer) subCatContainer.innerHTML = '<div class="status-msg">No categories</div>';
      if (gridContainer) gridContainer.innerHTML = '<div class="status-msg">No items found.</div>';
      return;
    }

    const categories = [...new Set(allCurrentData.map(item => item.item_cat))].filter(Boolean);

    if (subCatContainer) {
      subCatContainer.innerHTML = categories.map((cat, idx) => `
        <div class="sub-cat-item ${idx === 0 ? 'active' : ''}" onclick="filterBySubCat('${escapeJsSingle(cat)}', this)">
          ${escapeHtml(cat)}
        </div>
      `).join('');
    }

    if (categories.length > 0 && subCatContainer) {
      filterBySubCat(categories[0], subCatContainer.querySelector('.sub-cat-item'));
    } else {
      renderCards(allCurrentData);
    }
  } catch (err) {
    console.error('Fetch Error:', err);
    if (subCatContainer) subCatContainer.innerHTML = '<div class="status-msg">Error</div>';
    if (gridContainer) gridContainer.innerHTML = '<div class="status-msg">Failed to load data.</div>';
  }
}

function filterBySubCat(category, element) {
  document.querySelectorAll('.sub-cat-item').forEach(el => el.classList.remove('active'));
  if (element) element.classList.add('active');

  const filtered = allCurrentData.filter(item => item.item_cat === category);
  renderCards(filtered);
}

function changeQty(itemName, sizeStr, priceVal, delta, itCode) {
  const cartKey = `${itemName}_${sizeStr}`;
  const inputEl = document.getElementById(`qty-${cartKey}`);
  const rowEl = document.getElementById(`row-${cartKey}`);

  let currentQty = inputEl ? (parseInt(inputEl.value, 10) || 0) : (cart[cartKey]?.qty || 0);
  currentQty += delta;
  if (currentQty < 0) currentQty = 0;

  if (inputEl) inputEl.value = currentQty;

  if (currentQty > 0) {
    cart[cartKey] = { name: itemName, size: sizeStr, price: priceVal, qty: currentQty, it_code: itCode || itemName };
    if (rowEl) rowEl.classList.add('has-qty');
  } else {
    delete cart[cartKey];
    if (rowEl) rowEl.classList.remove('has-qty');
  }

  updateBillDrawer();
}

async function placeOrder() {
  const keys = Object.keys(cart);
  if (keys.length === 0) {
    alert('Please add at least one item to place an order.');
    return;
  }

  const phoneInput = document.getElementById('phone-no-input');
  const reachTimeInput = document.getElementById('reach-time-input');
  const tableNoInput = document.getElementById('table-no-input');
  const headcountInput = document.getElementById('headcount-input');

  const rawPhoneNo = phoneInput ? phoneInput.value.replace(/\s+/g, '').trim() : '';
  const reachTime = reachTimeInput ? reachTimeInput.value : '';
  const tableNo = tableNoInput ? tableNoInput.value.trim() : '';
  const headcountVal = headcountInput ? headcountInput.value.trim() : '';

  if (isAlreadyEntered) {
    if (!tableNo) {
      alert('Enter Table No.');
      return;
    }
  } else if (!rawPhoneNo || !reachTime) {
    alert('Enter Tel No & Reach Time');
    return;
  }

  const placeOrderBtn = document.getElementById('btn-place-order');

  const itemsArray = keys.map(key => ({
    name: cart[key].name,
    size: cart[key].size,
    qty: cart[key].qty,
    price: cart[key].price,
    it_code: cart[key].it_code
  }));

  try {
    if (placeOrderBtn) {
      placeOrderBtn.disabled = true;
      placeOrderBtn.innerText = 'SAVING...';
    }

    const { response, data: result } = await fetchJsonSafe('/api/place-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        alreadyEntered: isAlreadyEntered,
        tableNo: isAlreadyEntered ? tableNo : null,
        headcount: isAlreadyEntered && headcountVal ? parseInt(headcountVal, 10) : null,
        reachTime: !isAlreadyEntered ? reachTime : null,
        phoneNo: rawPhoneNo,
        paymentMethod: selectedPaymentMethod,
        userCode: currentUserCode,
        items: itemsArray
      })
    });

    if (response.ok && result.success) {
      alert(`Order Saved Successfully!\nReq No: ${result.reqNo}\nUser: ${result.user}`);

      cart = {};
      updateBillDrawer();
      loadPendingKots();
      document.querySelectorAll('.qty-val').forEach(input => { input.value = 0; });
      document.querySelectorAll('.size-row').forEach(row => row.classList.remove('has-qty'));

      if (tableNoInput && tableNoInput.tagName === 'SELECT') tableNoInput.selectedIndex = 0;
      if (headcountInput) {
        headcountInput.value = '';
        headcountInput.readOnly = false;
      }
      if (reachTimeInput) reachTimeInput.value = '';
      if (phoneInput) phoneInput.value = '';
    } else {
      alert(`Failed to save order: ${result.details || result.error || 'Server Error'}`);
    }
  } catch (err) {
    console.error('Place Order API Error:', err);
    alert('Network Error: Could not reach server.');
  } finally {
    if (placeOrderBtn) {
      placeOrderBtn.disabled = false;
      placeOrderBtn.innerText = 'PLACE ORDER';
    }
  }
}

function updateBillDrawer() {
  const container = document.getElementById('bill-items-container');
  const totalValEl = document.getElementById('bill-total-val');
  if (!container || !totalValEl) return;

  const keys = Object.keys(cart);
  if (keys.length === 0) {
    container.innerHTML = '<p style="color:#888; font-size: 10px;">No items selected.</p>';
    totalValEl.innerText = '0.00';
    return;
  }

  let grandTotal = 0;
  let html = '';

  keys.forEach(key => {
    const item = cart[key];
    const itemTotal = item.price * item.qty;
    grandTotal += itemTotal;

    html += `
      <div class="bill-item-row">
        <div class="bill-item-info">
          <div class="bill-item-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</div>
          <div class="bill-item-size">(${escapeHtml(item.size)})</div>
        </div>
        <div class="bill-qty-badge">${escapeHtml(item.qty)}</div>
        <div class="bill-item-price">${itemTotal.toFixed(2)}</div>
      </div>
    `;
  });

  container.innerHTML = html;
  totalValEl.innerText = grandTotal.toFixed(2);
}

function renderCards(items) {
  if (!gridContainer) return;

  if (!items || items.length === 0) {
    gridContainer.innerHTML = '<div class="status-msg">No items available.</div>';
    return;
  }

  const fallbackImg = 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?w=500&auto=format&fit=crop&q=80';

  gridContainer.innerHTML = items.map(item => {
    const fallbackPrice = getValidPrice(item);
    const itemName = item.item_name || '';

    const variations = item.variations || [
      { item_size: 'L', price: fallbackPrice },
      { item_size: 'M', price: fallbackPrice },
      { item_size: 'S', price: fallbackPrice },
      { item_size: 'XS', price: fallbackPrice }
    ];

    const overlayHtml = variations.map(v => {
      const sizeStr = v.item_size || 'STD';
      const priceVal = parseFloat(v.price || fallbackPrice);
      const codeStr = v.it_code || itemName;
      const cartKey = `${itemName}_${sizeStr}`;
      const currentVal = cart[cartKey] ? cart[cartKey].qty : 0;
      const hasQtyClass = currentVal > 0 ? 'has-qty' : '';

      return `
        <div class="size-row ${hasQtyClass}" id="row-${escapeHtml(cartKey)}">
          <span class="size-code">${escapeHtml(sizeStr)}</span>
          <div class="size-price-badge">
            <span class="price-tag">${priceVal.toFixed(2)}</span>
          </div>
          <div class="qty-stepper">
            <button type="button" class="qty-btn" onclick="changeQty('${escapeJsSingle(itemName)}', '${escapeJsSingle(sizeStr)}', ${priceVal}, -1, '${escapeJsSingle(codeStr)}')">-</button>
            <input type="number" id="qty-${escapeHtml(cartKey)}" class="qty-val" value="${currentVal}" readonly />
            <button type="button" class="qty-btn" onclick="changeQty('${escapeJsSingle(itemName)}', '${escapeJsSingle(sizeStr)}', ${priceVal}, 1, '${escapeJsSingle(codeStr)}')">+</button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <div class="category-card">
        <div class="image-wrapper">
          <div class="size-overlay">${overlayHtml}</div>
          <img src="${escapeHtml(item.pic_link || fallbackImg)}"
               alt="${escapeHtml(itemName)}"
               onerror="this.src='${fallbackImg}'" />
        </div>
        <div class="category-name">${escapeHtml(itemName)}</div>
      </div>
    `;
  }).join('');
}

tabs.forEach(tab => {
  tab.addEventListener('click', () => {
    tabs.forEach(t => t.classList.remove('active'));
    tab.classList.add('active');

    const itemType = tab.getAttribute('data-type');
    const glow = tab.getAttribute('data-glow');
    const border = tab.getAttribute('data-border');
    loadCategoryData(itemType, glow, border);
  });
});
