let stream;
let recorder;
let chunks = [];

function cleanup() {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  stream?.getTracks().forEach((track) => track.stop());
  recorder = undefined;
  stream = undefined;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') return false;
  if (message.type === 'audio-start') {
    startAudio().then(sendResponse).catch((error) => {
      cleanup();
      sendResponse({ ok: false, error: error.message });
    });
    return true;
  }
  if (message.type === 'audio-stop') {
    stopAudio().then(sendResponse).catch((error) => {
      cleanup();
      sendResponse({ ok: false, error: error.message, bytes: [] });
    });
    return true;
  }
  return false;
});

async function startAudio() {
  cleanup();
  stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  chunks = [];
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
  recorder = new MediaRecorder(stream, MediaRecorder.isTypeSupported(mimeType) ? { mimeType } : undefined);
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.start(500);
  return { ok: true };
}

async function stopAudio() {
  if (recorder && recorder.state !== 'inactive') {
    await new Promise((resolve) => { recorder.onstop = resolve; recorder.stop(); });
  }
  stream?.getTracks().forEach((track) => track.stop());
  recorder = undefined;
  stream = undefined;
  const bytes = chunks.length ? Array.from(new Uint8Array(await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer())) : [];
  chunks = [];
  return { ok: true, bytes };
}
