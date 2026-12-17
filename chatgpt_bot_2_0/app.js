const STORAGE_KEY = "infinity-swarm-desk.paper.v1";
const REFRESH_INTERVAL = 30_000;
const INITIAL_CASH = 10_000;
const POLYMARKET_URL = "https://gamma-api.polymarket.com/markets?active=true&closed=false&limit=100&order=volume24hr&ascending=false";
const KALSHI_URL = "https://api.elections.kalshi.com/trade-api/v2/markets?status=open&limit=100";

const elements = {
  connectionDot: document.getElementById("connectionDot"),
  connectionText: document.getElementById("connectionText"),
  notice: document.getElementById("notice"),
  refresh: document.getElementById("refreshBtn"),
  reset: document.getElementById("resetWalletBtn"),
  cash: document.getElementById("cashValue"),
  equity: document.getElementById("equityValue"),
  unrealized: document.getElementById("unrealizedValue"),
  realized: document.getElementById("realizedValue"),
  search: document.getElementById("marketSearch"),
  platform: document.getElementById("platformFilter"),
  polyStatus: document.getElementById("polymarketStatus"),
  kalshiStatus: document.getElementById("kalshiStatus"),
  polyMarkets: document.getElementById("polymarketMarkets"),
  kalshiMarkets: document.getElementById("kalshiMarkets"),
  updated: document.getElementById("lastUpdated"),
  positions: document.getElementById("positionsBody"),
  history: document.getElementById("historyBody")
};

const state = {
  cash: INITIAL_CASH,
  realized: 0,
  positions: [],
  trades: [],
  polymarket: [],
  kalshi: [],
  refreshing: false
};

function showNotice(message, kind = "error") {
  elements.notice.textContent = message;
  elements.notice.className = `notice ${kind}`;
  elements.notice.hidden = !message;
}

function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function jsonArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function readPaperState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    const parsed = JSON.parse(saved);
    if (
      typeof parsed.cash !== "number" ||
      !Number.isFinite(parsed.cash) ||
      typeof parsed.realized !== "number" ||
      !Number.isFinite(parsed.realized) ||
      !Array.isArray(parsed.positions) ||
      !Array.isArray(parsed.trades)
    ) {
      throw new Error("Saved paper account has an unsupported format.");
    }
    state.cash = parsed.cash;
    state.realized = parsed.realized;
    state.positions = parsed.positions;
    state.trades = parsed.trades;
  } catch (error) {
    showNotice(`Could not load the saved paper account: ${error.message} The display is using a fresh, unsaved account.`);
  }
}

function savePaperState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      cash: state.cash,
      realized: state.realized,
      positions: state.positions,
      trades: state.trades
    }));
    return true;
  } catch (error) {
    showNotice(`Paper account changes could not be saved in this browser: ${error.message}`);
    return false;
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[character]);
}

function formatMoney(value) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function formatPrice(value) {
  return value === null || value === undefined
    ? "—"
    : `${(value * 100).toFixed(1)}¢`;
}

function formatContracts(value) {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(value);
}

function formatTime(value) {
  return new Date(value).toLocaleString();
}

function setConnection() {
  const connectedCount = [state.polymarket.length, state.kalshi.length].filter(Boolean).length;
  elements.connectionDot.className = connectedCount === 2 ? "online" : connectedCount === 1 ? "partial" : "offline";
  elements.connectionText.textContent = connectedCount === 2
    ? "2 public feeds connected"
    : connectedCount === 1
      ? "1 public feed connected"
      : "Public feeds unavailable";
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) throw new Error(`Request failed (${response.status})`);
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("Request timed out after 12 seconds.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

function normalizePolymarketMarket(raw) {
  const marketId = raw.conditionId || raw.id || raw.slug;
  if (!marketId) return null;
  const outcomes = jsonArray(raw.outcomes);
  const prices = jsonArray(raw.outcomePrices);
  if (!outcomes || !prices || outcomes.length !== 2 || prices.length !== 2) return null;
  const yesIndex = outcomes.findIndex(value => String(value).toLowerCase() === "yes");
  const noIndex = outcomes.findIndex(value => String(value).toLowerCase() === "no");
  if (yesIndex < 0 || noIndex < 0) return null;

  const yesMid = numberOrNull(prices[yesIndex]);
  if (yesMid === null || yesMid <= 0 || yesMid >= 1) return null;
  const yesBid = numberOrNull(raw.bestBid) ?? yesMid;
  const yesAsk = numberOrNull(raw.bestAsk) ?? yesMid;
  return {
    key: `Polymarket|${marketId}`,
    id: String(marketId),
    platform: "Polymarket",
    title: raw.question || raw.title || "Untitled market",
    url: raw.slug ? `https://polymarket.com/event/${encodeURIComponent(raw.slug)}` : "",
    volume: numberOrNull(raw.volume24hr) ?? numberOrNull(raw.volume) ?? 0,
    yesBid,
    yesAsk,
    noBid: Math.max(0, 1 - yesAsk),
    noAsk: Math.min(1, 1 - yesBid),
    updatedAt: raw.updatedAt || raw.updated_at || null
  };
}

function kalshiDollars(market, dollarField, centsField) {
  const dollars = numberOrNull(market[dollarField]);
  if (dollars !== null) return dollars;
  const cents = numberOrNull(market[centsField]);
  return cents === null ? null : cents / 100;
}

function normalizeKalshiMarket(raw) {
  if (!raw.ticker) return null;
  const yesBid = kalshiDollars(raw, "yes_bid_dollars", "yes_bid");
  const yesAsk = kalshiDollars(raw, "yes_ask_dollars", "yes_ask");
  const noBid = kalshiDollars(raw, "no_bid_dollars", "no_bid");
  const noAsk = kalshiDollars(raw, "no_ask_dollars", "no_ask");
  if ([yesBid, yesAsk, noBid, noAsk].every(value => value === null)) return null;
  return {
    key: `Kalshi|${raw.ticker}`,
    id: String(raw.ticker || ""),
    platform: "Kalshi",
    title: [raw.title, raw.subtitle].filter(Boolean).join(" — ") || "Untitled market",
    url: raw.ticker ? `https://kalshi.com/markets/${encodeURIComponent(raw.ticker)}` : "",
    volume: numberOrNull(raw.volume_24h) ?? numberOrNull(raw.volume) ?? 0,
    yesBid,
    yesAsk,
    noBid,
    noAsk,
    updatedAt: raw.updated_time || null
  };
}

async function loadPolymarket() {
  const data = await fetchJson(POLYMARKET_URL);
  if (!Array.isArray(data)) throw new Error("The Polymarket response was not a market list.");
  state.polymarket = data.map(normalizePolymarketMarket).filter(Boolean);
  elements.polyStatus.textContent = `${state.polymarket.length} binary markets`;
}

async function loadKalshi() {
  const data = await fetchJson(KALSHI_URL);
  if (!Array.isArray(data.markets)) throw new Error("The Kalshi response did not contain a market list.");
  state.kalshi = data.markets.map(normalizeKalshiMarket).filter(Boolean);
  elements.kalshiStatus.textContent = `${state.kalshi.length} open markets`;
}

async function refreshMarkets() {
  if (state.refreshing) return;
  state.refreshing = true;
  elements.refresh.disabled = true;
  elements.refresh.textContent = "Refreshing…";
  elements.polyStatus.textContent = "Loading…";
  elements.kalshiStatus.textContent = "Loading…";
  const results = await Promise.allSettled([loadPolymarket(), loadKalshi()]);
  const messages = [];
  if (results[0].status === "rejected") {
    state.polymarket = [];
    elements.polyStatus.textContent = "Feed unavailable";
    messages.push(`Polymarket: ${results[0].reason.message}`);
  }
  if (results[1].status === "rejected") {
    state.kalshi = [];
    elements.kalshiStatus.textContent = "Feed unavailable";
    messages.push(`Kalshi: ${results[1].reason.message}`);
  }
  setConnection();
  renderMarkets();
  renderAccount();
  elements.updated.textContent = `Last refreshed ${new Date().toLocaleTimeString()}. Auto-refresh every 30 seconds.`;
  showNotice(messages.join(" "), messages.length ? "error" : "success");
  if (!messages.length) showNotice("");
  state.refreshing = false;
  elements.refresh.disabled = false;
  elements.refresh.textContent = "Refresh markets";
}

function quoteFor(market, side, action) {
  const isYes = side === "YES";
  if (action === "buy") return isYes ? market.yesAsk : market.noAsk;
  return isYes ? market.yesBid : market.noBid;
}

function filteredMarkets(platform) {
  const query = elements.search.value.trim().toLowerCase();
  const selectedPlatform = elements.platform.value;
  return (platform === "Polymarket" ? state.polymarket : state.kalshi)
    .filter(market => selectedPlatform === "all" || selectedPlatform === platform)
    .filter(market => !query || market.title.toLowerCase().includes(query))
    .sort((a, b) => b.volume - a.volume);
}

function marketCard(market) {
  const positionYes = state.positions.find(position => position.marketKey === market.key && position.side === "YES");
  const positionNo = state.positions.find(position => position.marketKey === market.key && position.side === "NO");
  const amountInputId = `amount-${encodeURIComponent(market.key)}`;
  const details = market.url
    ? `<a class="market-link" href="${escapeHtml(market.url)}" target="_blank" rel="noopener noreferrer">Open market ↗</a>`
    : "";
  const outcome = (side, label, position) => {
    const buyQuote = quoteFor(market, side, "buy");
    const sellQuote = quoteFor(market, side, "sell");
    const disabled = buyQuote === null || buyQuote <= 0 || buyQuote >= 1;
    return `<div class="outcome-row">
      <div class="outcome-name"><b>${label}</b><span>Ask ${formatPrice(buyQuote)} <i>·</i> Bid ${formatPrice(sellQuote)}</span></div>
      <button class="button trade-button" type="button" data-action="buy" data-key="${escapeHtml(market.key)}" data-side="${side}" ${disabled ? "disabled" : ""}>Paper buy</button>
      ${position ? `<small class="held">${formatContracts(position.quantity)} held</small>` : ""}
    </div>`;
  };
  return `<article class="market-card">
    <div class="market-card-top"><span class="exchange-tag ${market.platform.toLowerCase()}">${escapeHtml(market.platform)}</span><span class="volume">24h vol ${formatMoney(market.volume)}</span></div>
    <h4>${escapeHtml(market.title)}</h4>
    <div class="market-actions">${details}<label for="${escapeHtml(amountInputId)}">Paper stake</label><span class="amount-wrap"><span>$</span><input id="${escapeHtml(amountInputId)}" type="number" min="1" step="1" value="100" inputmode="decimal" aria-label="Paper stake in dollars for ${escapeHtml(market.title)}"></span></div>
    ${outcome("YES", "YES", positionYes)}
    ${outcome("NO", "NO", positionNo)}
  </article>`;
}

function renderMarketFeed(platform, container) {
  if (elements[platform === "Polymarket" ? "polyStatus" : "kalshiStatus"].textContent === "Feed unavailable") {
    container.innerHTML = `<div class="empty">The public feed is unavailable. Check your connection, then refresh.</div>`;
    return;
  }
  const markets = filteredMarkets(platform);
  container.innerHTML = markets.length
    ? markets.map(marketCard).join("")
    : `<div class="empty">No matching ${platform} markets.</div>`;
}

function renderMarkets() {
  renderMarketFeed("Polymarket", elements.polyMarkets);
  renderMarketFeed("Kalshi", elements.kalshiMarkets);
}

function currentMarket(position) {
  return [...state.polymarket, ...state.kalshi].find(market => market.key === position.marketKey);
}

function renderAccount() {
  let marketValue = 0;
  let unrealized = 0;
  const rows = state.positions.map(position => {
    const market = currentMarket(position);
    const mark = market ? quoteFor(market, position.side, "sell") : position.averagePrice;
    const safeMark = mark ?? position.averagePrice;
    const value = position.quantity * safeMark;
    const pnl = value - (position.quantity * position.averagePrice);
    marketValue += value;
    unrealized += pnl;
    return `<tr>
      <td>${escapeHtml(position.title)}<small>${escapeHtml(position.platform)}</small></td>
      <td><span class="side ${position.side.toLowerCase()}">${position.side}</span></td>
      <td>${formatContracts(position.quantity)}</td>
      <td>${formatPrice(position.averagePrice)}</td>
      <td>${formatPrice(safeMark)}</td>
      <td class="${pnl >= 0 ? "positive" : "negative"}">${formatMoney(pnl)}</td>
      <td><button class="button close-button" type="button" data-action="close" data-key="${escapeHtml(position.marketKey)}" data-side="${position.side}" ${!market || quoteFor(market, position.side, "sell") === null ? "disabled" : ""}>Close</button></td>
    </tr>`;
  });
  elements.cash.textContent = formatMoney(state.cash);
  elements.equity.textContent = formatMoney(state.cash + marketValue);
  elements.unrealized.textContent = formatMoney(unrealized);
  elements.unrealized.className = unrealized >= 0 ? "positive" : "negative";
  elements.realized.textContent = formatMoney(state.realized);
  elements.realized.className = state.realized >= 0 ? "positive" : "negative";
  elements.positions.innerHTML = rows.length
    ? rows.join("")
    : `<tr><td class="empty-row" colspan="7">No open paper positions. Choose a market above to simulate a buy.</td></tr>`;
  elements.history.innerHTML = state.trades.length
    ? state.trades.slice(0, 30).map(trade => `<tr>
      <td>${escapeHtml(formatTime(trade.time))}</td>
      <td>${escapeHtml(trade.title)}<small>${escapeHtml(trade.platform)}</small></td>
      <td><span class="action-tag ${trade.action === "BUY" ? "buy" : "close"}">${escapeHtml(trade.action)} ${escapeHtml(trade.side)}</span></td>
      <td>${formatContracts(trade.quantity)}</td>
      <td>${formatPrice(trade.price)}</td>
      <td class="${trade.cashFlow <= 0 ? "negative" : "positive"}">${formatMoney(trade.cashFlow)}</td>
    </tr>`).join("")
    : `<tr><td class="empty-row" colspan="6">Paper trades will appear here.</td></tr>`;
}

function selectedMarket(key) {
  return [...state.polymarket, ...state.kalshi].find(market => market.key === key);
}

function paperBuy(key, side) {
  const market = selectedMarket(key);
  const amountInput = document.getElementById(`amount-${encodeURIComponent(key)}`);
  const amount = numberOrNull(amountInput?.value);
  const price = market ? quoteFor(market, side, "buy") : null;
  if (!market || price === null || price <= 0 || price >= 1) {
    showNotice("No valid live ask is available for that simulated order.");
    return;
  }
  if (amount === null || amount <= 0) {
    showNotice("Enter a paper stake greater than $0.");
    return;
  }
  if (amount > state.cash) {
    showNotice("The paper stake exceeds available cash.");
    return;
  }
  const quantity = Math.floor((amount / price) * 10_000) / 10_000;
  if (quantity <= 0) {
    showNotice("The paper stake is too small for this price.");
    return;
  }
  const cost = quantity * price;
  const existing = state.positions.find(position => position.marketKey === market.key && position.side === side);
  if (existing) {
    const oldQuantity = existing.quantity;
    existing.quantity += quantity;
    existing.averagePrice = ((oldQuantity * existing.averagePrice) + cost) / existing.quantity;
  } else {
    state.positions.push({
      marketKey: market.key,
      id: market.id,
      platform: market.platform,
      title: market.title,
      side,
      quantity,
      averagePrice: price
    });
  }
  state.cash -= cost;
  state.trades.unshift({
    time: new Date().toISOString(),
    marketKey: market.key,
    platform: market.platform,
    title: market.title,
    action: "BUY",
    side,
    quantity,
    price,
    cashFlow: -cost
  });
  state.trades = state.trades.slice(0, 100);
  savePaperState();
  renderAccount();
  renderMarkets();
  showNotice(`Paper buy filled: ${formatContracts(quantity)} ${side} contracts at ${formatPrice(price)}. No live order was sent.`, "success");
}

function closePosition(key, side) {
  const positionIndex = state.positions.findIndex(item => item.marketKey === key && item.side === side);
  const market = selectedMarket(key);
  if (positionIndex < 0 || !market) {
    showNotice("That position or its live market quote is no longer available.");
    return;
  }
  const position = state.positions[positionIndex];
  const price = quoteFor(market, side, "sell");
  if (price === null || price <= 0) {
    showNotice("No valid live bid is available to close that paper position.");
    return;
  }
  const proceeds = position.quantity * price;
  const pnl = proceeds - (position.quantity * position.averagePrice);
  state.cash += proceeds;
  state.realized += pnl;
  state.positions.splice(positionIndex, 1);
  state.trades.unshift({
    time: new Date().toISOString(),
    marketKey: market.key,
    platform: market.platform,
    title: market.title,
    action: "CLOSE",
    side,
    quantity: position.quantity,
    price,
    cashFlow: proceeds
  });
  state.trades = state.trades.slice(0, 100);
  savePaperState();
  renderAccount();
  renderMarkets();
  showNotice(`Paper position closed at ${formatPrice(price)}. Simulated realized P&L: ${formatMoney(pnl)}.`, "success");
}

function resetPaperWallet() {
  if (!window.confirm("Reset the paper wallet? This removes its saved positions and trade history from this browser.")) return;
  state.cash = INITIAL_CASH;
  state.realized = 0;
  state.positions = [];
  state.trades = [];
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch (error) {
    showNotice(`The paper wallet was reset in memory but browser storage could not be cleared: ${error.message}`);
  }
  renderAccount();
  renderMarkets();
  showNotice("Paper wallet reset to $10,000. No live funds were affected.", "success");
}

document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  if (button.dataset.action === "buy") paperBuy(button.dataset.key, button.dataset.side);
  if (button.dataset.action === "close") closePosition(button.dataset.key, button.dataset.side);
});
elements.search.addEventListener("input", renderMarkets);
elements.platform.addEventListener("change", renderMarkets);
elements.refresh.addEventListener("click", refreshMarkets);
elements.reset.addEventListener("click", resetPaperWallet);

readPaperState();
renderAccount();
refreshMarkets();
window.setInterval(refreshMarkets, REFRESH_INTERVAL);
