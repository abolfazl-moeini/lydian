import { strToU8, zipSync } from 'fflate';

const $ = (selector) => document.querySelector(selector);
let audioStream;
let audioRecorder;
let audioChunks = [];
let archive;

function releaseAudio() {
  if (audioRecorder && audioRecorder.state !== 'inactive') audioRecorder.stop();
  audioStream?.getTracks().forEach((track) => track.stop());
  audioRecorder = undefined;
  audioStream = undefined;
}

$('#start').addEventListener('click', async () => {
  try {
    audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    audioChunks = [];
    audioRecorder = new MediaRecorder(audioStream);
    audioRecorder.ondataavailable = (event) => { if (event.data.size) audioChunks.push(event.data); };
    audioRecorder.start(1000);
    const result = await chrome.runtime.sendMessage({ type: 'lydian-start', note: $('#note').value });
    if (result.error) throw new Error(result.error);
    $('#state').textContent = `Recording ${result.url}`;
    $('#start').disabled = true;
    $('#stop').disabled = false;
    $('#message').textContent = 'Recording stays local until you send the archive.';
  } catch (error) {
    releaseAudio();
    $('#message').textContent = error.message;
  }
});

$('#stop').addEventListener('click', async () => {
  try {
    await new Promise((resolve) => { audioRecorder.onstop = resolve; audioRecorder.stop(); });
    audioStream?.getTracks().forEach((track) => track.stop());
    const result = await chrome.runtime.sendMessage({ type: 'lydian-stop' });
    if (result.error) throw new Error(result.error);
    const data = await chrome.runtime.sendMessage({ type: 'lydian-data' });
    const audio = new Uint8Array(await new Blob(audioChunks, { type: 'audio/webm' }).arrayBuffer());
    archive = zipSync({
      'events.json': strToU8(JSON.stringify({ events: data.events, screenshots: data.screenshots })),
      'network.har': strToU8(JSON.stringify({ log: { version: '1.2', creator: { name: 'Lydian Recorder', version: '0.1' }, entries: data.network.map(toHarEntry) } })),
      'audio.webm': audio,
    });
    $('#state').textContent = 'Recording packaged locally';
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
