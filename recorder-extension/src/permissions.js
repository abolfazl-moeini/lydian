const status = document.getElementById('status');

try {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  stream.getTracks().forEach((track) => track.stop());
  status.textContent = 'Microphone access granted. You can close this tab and use the side panel.';
} catch (error) {
  status.textContent = `Microphone error: ${error.message}`;
}
