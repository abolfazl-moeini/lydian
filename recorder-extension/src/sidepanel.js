import { strToU8, zipSync } from 'fflate';

const $ = (selector) => document.querySelector(selector);
let archive;
let audioNotice = '';

async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Record user voice narration alongside manual browser testing.',
  });
}

$('#mic').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('permissions.html') });
});

$('#start').addEventListener('click', async () => {
  audioNotice = '';
  try {
    try {
      await ensureOffscreen();
      const audioRes = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'audio-start' });
      if (!audioRes?.ok) audioNotice = ` (no audio: ${audioRes?.error ?? 'mic unavailable'})`;
    } catch (micError) {
      audioNotice = ` (no audio: ${micError.message})`;
    }
    const result = await chrome.runtime.sendMessage({ type: 'lydian-start', note: $('#note').value });
    if (result.error) throw new Error(result.error);
    $('#state').textContent = `Recording ${result.url}`;
    $('#start').disabled = true;
    $('#stop').disabled = false;
    $('#message').textContent = `Recording stays local until you send the archive.${audioNotice}`;
  } catch (error) {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'audio-stop' }).catch(() => {});
    $('#message').textContent = error.message;
  }
});

$('#stop').addEventListener('click', async () => {
  try {
    const audioRes = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'audio-stop' }).catch(() => ({ bytes: [] }));
    const audio = new Uint8Array(Array.isArray(audioRes?.bytes) ? audioRes.bytes : []);
    const result = await chrome.runtime.sendMessage({ type: 'lydian-stop' });
    if (result.error) throw new Error(result.error);
    const data = await chrome.runtime.sendMessage({ type: 'lydian-data' });
    archive = zipSync({
      'events.json': strToU8(JSON.stringify({ events: data.events, screenshots: data.screenshots })),
      'network.har': strToU8(JSON.stringify({ log: { version: '1.2', creator: { name: 'Lydian Recorder', version: '0.1' }, entries: data.network.map(toHarEntry) } })),
      'audio.webm': audio,
    });
    $('#state').textContent = 'Recording packaged locally';
    $('#message').textContent = audio.byteLength > 0
      ? `Packaged with ${Math.ceil(audio.byteLength / 1024)} KB audio.`
      : `Packaged without audio${audioNotice || ' (0 bytes captured)'}.`;
    $('#stop').disabled = true;
    $('#upload').disabled = false;
  } catch (error) { $('#message').textContent = error.message; }
});

$('#upload').addEventListener('click', async () => {
  try {
    const response = await fetch($('#ingest').value, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: archive });
    if (!response.ok) throw new Error(`Local ingest returned HTTP ${response.status}`);
    $('#message').textContent = 'Sent to the local Lydian ingest server.';
  } catch (error) { $('#message').textContent = error.message; }
});

function toHarEntry(item) {
  return { startedDateTime: new Date().toISOString(), time: 0, request: { method: item.method ?? 'GET', url: item.url, headers: [] }, response: { status: item.status ?? 0, headers: [], content: { size: 0, mimeType: item.mimeType ?? '' } } };
}
