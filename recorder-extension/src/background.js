let activeTabId;
let events = [];
let network = [];
let screenshots = {};

chrome.action.onClicked.addListener(async (tab) => {
  if (tab.windowId) await chrome.sidePanel.open({ windowId: tab.windowId });
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  if (source.tabId !== activeTabId) return;
  if (method === 'Network.requestWillBeSent') network.push({ url: params.request.url, method: params.request.method, requestId: params.requestId });
  if (method === 'Network.responseReceived') {
    const request = network.findLast((entry) => entry.requestId === params.requestId);
    if (request) Object.assign(request, { status: params.response.status, mimeType: params.response.mimeType });
  }
  if (method === 'Runtime.consoleAPICalled') events.push({ at: Date.now(), type: 'console', level: params.type });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === 'lydian-event') events.push({ at: Date.now(), ...message.event });
  if (message.type === 'lydian-start') start(message.note).then(sendResponse).catch((error) => sendResponse({ error: error.message }));
  if (message.type === 'lydian-stop') stop().then(sendResponse).catch((error) => sendResponse({ error: error.message }));
  if (message.type === 'lydian-data') sendResponse({ events, network, screenshots });
  return message.type === 'lydian-start' || message.type === 'lydian-stop';
});

async function start(note) {
  if (activeTabId !== undefined) throw new Error('A recording is already active.');
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) throw new Error('Select a web page before recording.');
  activeTabId = tab.id;
  events = [{ at: Date.now(), type: 'recording-start', url: tab.url, note: String(note ?? '') }];
  network = [];
  screenshots = {};
  try {
    await chrome.debugger.attach({ tabId: activeTabId }, '1.3');
    await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Page.enable');
    await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Network.enable');
    await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Runtime.enable');
    await capture('before');
    await chrome.scripting.executeScript({ target: { tabId: activeTabId }, func: installPageRecorder });
    return { ok: true, url: tab.url };
  } catch (error) {
    const failedTabId = activeTabId;
    activeTabId = undefined;
    await chrome.debugger.detach({ tabId: failedTabId }).catch(() => {});
    throw error;
  }
}

async function stop() {
  if (activeTabId === undefined) throw new Error('No active recording.');
  await capture('after');
  events.push({ at: Date.now(), type: 'recording-stop' });
  const tabId = activeTabId;
  activeTabId = undefined;
  await chrome.debugger.detach({ tabId });
  return { ok: true };
}

async function capture(name) {
  const result = await chrome.debugger.sendCommand({ tabId: activeTabId }, 'Page.captureScreenshot', { format: 'png' });
  screenshots[name] = result.data;
}

function installPageRecorder() {
  if (window.__lydianRecorder) return;
  window.__lydianRecorder = true;
  document.addEventListener('click', (event) => {
    const element = event.target instanceof Element ? event.target.closest('button,a,input,select,textarea,[role=button]') : null;
    if (!element) return;
    const type = element instanceof HTMLInputElement ? element.type : '';
    const sensitive = /password|token|secret|key|email/i.test(`${type} ${element.getAttribute('name') ?? ''}`);
    const value = 'value' in element && !sensitive ? String(element.value ?? '') : undefined;
    chrome.runtime.sendMessage({ type: 'lydian-event', event: { type: 'click', tag: element.tagName, label: element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 120), value } });
  }, true);
}
