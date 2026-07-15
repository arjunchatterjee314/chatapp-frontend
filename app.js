/**
 * ChatApp — Main application logic
 * Chat uses native WebSockets (backend/server.js)
 * Video/Audio/Screen share uses Agora RTC
 */

// ─── CONFIG ────────────────────────────────────────────────────────────────
const CONFIG = {
  // Your Agora App ID (from console.agora.io → Project → App ID)
  APP_ID: 'ad33028d1d2f4a8aaf2f4bacdd6210b8',

  // Backend URL — token server + WebSocket
  BACKEND_URL: 'https://chatapp-backend-qn88.onrender.com',
  WS_URL: 'wss://chatapp-backend-qn88.onrender.com',

  // Max file size for transfer (20 MB)
  MAX_FILE_SIZE: 20 * 1024 * 1024,

  // Chunk size for file transfer over WebSocket (~60 KB chunks)
  CHUNK_SIZE: 60 * 1024,
};

// ─── STATE ─────────────────────────────────────────────────────────────────
const state = {
  channel: null,
  username: null,
  uid: null,

  // Agora RTC
  rtcClient: null,
  localAudioTrack: null,
  localVideoTrack: null,
  screenTrack: null,
  screenAudioTrack: null,
  screenClient: null,
  isMuted: false,
  isCamOff: false,
  isScreenSharing: false,

  // WebSocket (chat + file signaling)
  ws: null,

  // File transfer
  incomingFiles: {}, // fileId → { name, size, totalChunks, chunks[] }
};

// ─── DOM REFS ──────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const dom = {
  usernameBadge:        $('usernameBadge'),
  connectionStatus:     $('connectionStatus'),
  participantCount:     $('participantCount'),
  remoteAvatar:         $('remoteAvatar'),
  remoteAvatarName:     $('remoteAvatarName'),
  remoteVideoEl:        $('remoteVideoEl'),
  localVideoEl:         $('localVideoEl'),
  localAvatar:          $('localAvatar'),
  localPipLabel:        $('localPipLabel'),
  screenShareBadge:     $('screenShareBadge'),
  micBtn:               $('micBtn'),
  camBtn:               $('camBtn'),
  screenBtn:            $('screenBtn'),
  endBtn:               $('endBtn'),
  chatMessages:         $('chatMessages'),
  chatInput:            $('chatInput'),
  sendBtn:              $('sendBtn'),
  fileShareBtn:         $('fileShareBtn'),
  fileInput:            $('fileInput'),
  screenShareChatBtn:   $('screenShareChatBtn'),
  receivedFiles:        $('receivedFiles'),
  receivedFilesList:    $('receivedFilesList'),
  fileProgressOverlay:  $('fileProgressOverlay'),
  fileProgressTitle:    $('fileProgressTitle'),
  fileProgressBar:      $('fileProgressBar'),
  fileProgressPct:      $('fileProgressPct'),
};

// ─── HELPERS ───────────────────────────────────────────────────────────────
function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function generateUID() {
  return Math.floor(Math.random() * 100000) + 1;
}

function setConnectionStatus(text, color = '') {
  dom.connectionStatus.textContent = text;
  dom.connectionStatus.style.color = color || '';
}

function wsSend(obj) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify(obj));
  }
}

// ─── CHAT MESSAGES UI ──────────────────────────────────────────────────────
function addChatMessage(author, text, isMe = false) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg';

  const header = document.createElement('div');
  header.className = 'chat-msg-header';

  const authorEl = document.createElement('span');
  authorEl.className = 'chat-msg-author' + (isMe ? ' is-me' : '');
  authorEl.textContent = author;

  const timeEl = document.createElement('span');
  timeEl.className = 'chat-msg-time';
  timeEl.textContent = formatTime();

  header.append(authorEl, timeEl);

  const textEl = document.createElement('div');
  textEl.className = 'chat-msg-text';
  textEl.textContent = text;

  wrap.append(header, textEl);
  dom.chatMessages.appendChild(wrap);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function addSystemMessage(text) {
  const el = document.createElement('div');
  el.className = 'chat-system-msg';
  el.textContent = text;
  dom.chatMessages.appendChild(el);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function addFileMessage(author, fileName, fileSize, downloadUrl = null, isMe = false) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg';

  const header = document.createElement('div');
  header.className = 'chat-msg-header';
  const authorEl = document.createElement('span');
  authorEl.className = 'chat-msg-author' + (isMe ? ' is-me' : '');
  authorEl.textContent = author;
  const timeEl = document.createElement('span');
  timeEl.className = 'chat-msg-time';
  timeEl.textContent = formatTime();
  header.append(authorEl, timeEl);

  const fileEl = document.createElement('div');
  fileEl.className = 'chat-file-msg';
  fileEl.innerHTML = `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z"/>
    </svg>
    <span>${downloadUrl
      ? `<a href="${downloadUrl}" download="${fileName}">${fileName}</a>`
      : fileName
    } <span style="color:var(--text-muted)">(${formatBytes(fileSize)})</span></span>
  `;

  wrap.append(header, fileEl);
  dom.chatMessages.appendChild(wrap);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

// ─── FILE TRANSFER PROGRESS ────────────────────────────────────────────────
function showProgress(title) {
  dom.fileProgressTitle.textContent = title;
  dom.fileProgressBar.style.width = '0%';
  dom.fileProgressPct.textContent = '0%';
  dom.fileProgressOverlay.classList.remove('hidden');
}

function updateProgress(pct) {
  dom.fileProgressBar.style.width = `${pct}%`;
  dom.fileProgressPct.textContent = `${Math.round(pct)}%`;
}

function hideProgress() {
  dom.fileProgressOverlay.classList.add('hidden');
}

// ─── SEND FILE ─────────────────────────────────────────────────────────────
async function sendFile(file) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    alert('Not connected to chat. Please wait.');
    return;
  }
  if (file.size > CONFIG.MAX_FILE_SIZE) {
    alert(`File too large. Max is ${formatBytes(CONFIG.MAX_FILE_SIZE)}.`);
    return;
  }

  const fileId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const reader = new FileReader();

  reader.onload = async (e) => {
    const base64 = btoa(
      new Uint8Array(e.target.result).reduce((s, b) => s + String.fromCharCode(b), '')
    );
    const totalChunks = Math.ceil(base64.length / CONFIG.CHUNK_SIZE);

    showProgress(`Sending: ${file.name}`);

    // Send metadata
    wsSend({ type: 'file-start', fileId, name: file.name, size: file.size, mimeType: file.type, totalChunks });

    // Send chunks with small delay every 10 to avoid overwhelming WS
    for (let i = 0; i < totalChunks; i++) {
      wsSend({
        type: 'file-chunk',
        fileId,
        chunkIndex: i,
        data: base64.slice(i * CONFIG.CHUNK_SIZE, (i + 1) * CONFIG.CHUNK_SIZE),
      });
      updateProgress(((i + 1) / totalChunks) * 100);
      if (i % 10 === 0) await new Promise(r => setTimeout(r, 10));
    }

    wsSend({ type: 'file-end', fileId });

    hideProgress();
    addFileMessage(state.username, file.name, file.size, null, true);
  };

  reader.readAsArrayBuffer(file);
}

// ─── RECEIVE FILE ──────────────────────────────────────────────────────────
function handleIncomingFileMessage(data) {
  if (data.type === 'file-start') {
    state.incomingFiles[data.fileId] = {
      name: data.name,
      size: data.size,
      mimeType: data.mimeType,
      totalChunks: data.totalChunks,
      sender: data.username,
      chunks: [],
    };
    showProgress(`Receiving: ${data.name}`);
  }

  else if (data.type === 'file-chunk') {
    const f = state.incomingFiles[data.fileId];
    if (!f) return;
    f.chunks[data.chunkIndex] = data.data;
    const received = f.chunks.filter(Boolean).length;
    updateProgress((received / f.totalChunks) * 100);
  }

  else if (data.type === 'file-end') {
    const f = state.incomingFiles[data.fileId];
    if (!f) return;

    const base64 = f.chunks.join('');
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: f.mimeType || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);

    hideProgress();
    addFileMessage(f.sender, f.name, f.size, url, false);
    addReceivedFilePanel(f.name, f.size, url);
    delete state.incomingFiles[data.fileId];
  }
}

function addReceivedFilePanel(name, size, url) {
  dom.receivedFiles.style.display = 'block';
  const item = document.createElement('div');
  item.className = 'received-file-item';
  item.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="var(--purple)">
      <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
    </svg>
    <a href="${url}" download="${name}">${name}</a>
    <span class="file-size">${formatBytes(size)}</span>
  `;
  dom.receivedFilesList.appendChild(item);
}

// ─── WEBSOCKET ─────────────────────────────────────────────────────────────
function initWebSocket() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(CONFIG.WS_URL);
    state.ws = ws;

    ws.onopen = () => {
      // Join the room
      ws.send(JSON.stringify({
        type: 'join',
        channel: state.channel,
        username: state.username,
      }));
      resolve();
    };

    ws.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }

      if (data.type === 'chat') {
        addChatMessage(data.username, data.text, false);
        return;
      }

      if (data.type === 'system') {
        addSystemMessage(data.text);
        return;
      }

      if (data.type === 'room-info') {
        dom.participantCount.textContent = `${data.count} ${data.count === 1 ? 'viewer' : 'viewers'}`;
        return;
      }

      if (data.type === 'screen-share-started') {
        addSystemMessage(`${data.username} started screen sharing.`);
        dom.screenShareBadge.classList.remove('hidden');
        return;
      }

      if (data.type === 'screen-share-stopped') {
        addSystemMessage(`${data.username} stopped screen sharing.`);
        dom.screenShareBadge.classList.add('hidden');
        return;
      }

      if (['file-start', 'file-chunk', 'file-end'].includes(data.type)) {
        handleIncomingFileMessage(data);
        return;
      }
    };

    ws.onerror = (err) => {
      console.error('WebSocket error:', err);
      reject(new Error('WebSocket connection failed'));
    };

    ws.onclose = () => {
      setConnectionStatus('Disconnected', 'var(--red)');
      addSystemMessage('Disconnected from chat. Refresh to reconnect.');
    };
  });
}

// ─── SEND CHAT MESSAGE ─────────────────────────────────────────────────────
async function sendMessage() {
  const text = dom.chatInput.value.trim();
  if (!text) return;
  dom.chatInput.value = '';

  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    addSystemMessage('Not connected to chat.');
    return;
  }

  wsSend({ type: 'chat', text });
  addChatMessage(state.username, text, true);
}

// ─── AGORA TOKEN FETCH ─────────────────────────────────────────────────────
async function fetchRtcToken(channel, uid) {
  const res = await fetch(
    `${CONFIG.BACKEND_URL}/rtc-token?channel=${encodeURIComponent(channel)}&uid=${uid}&role=publisher`
  );
  if (!res.ok) throw new Error('Failed to fetch RTC token');
  return res.json();
}

// ─── AGORA RTC ─────────────────────────────────────────────────────────────
async function initRTC() {
  state.rtcClient = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });

  state.rtcClient.on('user-published', async (user, mediaType) => {
    await state.rtcClient.subscribe(user, mediaType);

    if (mediaType === 'video') {
      dom.remoteAvatar.classList.add('hidden');
      dom.remoteVideoEl.classList.remove('hidden');
      user.videoTrack.play('remoteVideoEl');
      if (user.uid > 100000) dom.screenShareBadge.classList.remove('hidden');
    }

    if (mediaType === 'audio') {
      user.audioTrack.play();
    }

    updateParticipantCount();
  });

  state.rtcClient.on('user-unpublished', (user, mediaType) => {
    if (mediaType === 'video') {
      const anyVideo = state.rtcClient.remoteUsers.some(u => u.hasVideo);
      if (!anyVideo) {
        dom.remoteVideoEl.classList.add('hidden');
        dom.remoteAvatar.classList.remove('hidden');
        dom.screenShareBadge.classList.add('hidden');
      }
    }
    updateParticipantCount();
  });

  state.rtcClient.on('user-joined', () => {
    dom.remoteAvatarName.textContent = 'Connected!';
    updateParticipantCount();
  });

  state.rtcClient.on('user-left', () => {
    dom.remoteAvatarName.textContent = 'Waiting for someone to join...';
    dom.remoteVideoEl.classList.add('hidden');
    dom.remoteAvatar.classList.remove('hidden');
    dom.screenShareBadge.classList.add('hidden');
    addSystemMessage('The other person left the room.');
    updateParticipantCount();
  });

  state.rtcClient.on('connection-state-change', (cur) => {
    if (cur === 'CONNECTED')     setConnectionStatus('Connected', 'var(--green)');
    else if (cur === 'CONNECTING')   setConnectionStatus('Connecting...', '');
    else if (cur === 'DISCONNECTED') setConnectionStatus('Disconnected', 'var(--red)');
    else if (cur === 'RECONNECTING') setConnectionStatus('Reconnecting...', '#f90');
  });

  const { token, appId } = await fetchRtcToken(state.channel, state.uid);
  await state.rtcClient.join(appId, state.channel, token, state.uid);

  [state.localAudioTrack, state.localVideoTrack] = await AgoraRTC.createMicrophoneAndCameraTracks();

  dom.localAvatar.classList.add('hidden');
  dom.localVideoEl.classList.remove('hidden');
  state.localVideoTrack.play('localVideoEl');

  await state.rtcClient.publish([state.localAudioTrack, state.localVideoTrack]);
}

// ─── PARTICIPANT COUNT ──────────────────────────────────────────────────────
function updateParticipantCount() {
  const remoteCount = state.rtcClient ? state.rtcClient.remoteUsers.length : 0;
  const total = remoteCount + 1;
  dom.participantCount.textContent = `${total} ${total === 1 ? 'viewer' : 'viewers'}`;
}

// ─── MIC TOGGLE ────────────────────────────────────────────────────────────
async function toggleMic() {
  if (!state.localAudioTrack) return;
  state.isMuted = !state.isMuted;
  await state.localAudioTrack.setMuted(state.isMuted);

  const onIcon  = dom.micBtn.querySelector('.icon-on');
  const offIcon = dom.micBtn.querySelector('.icon-off');

  if (state.isMuted) {
    dom.micBtn.classList.add('muted');
    onIcon.classList.add('hidden');
    offIcon.classList.remove('hidden');
    dom.micBtn.querySelector('span').textContent = 'Unmute';
  } else {
    dom.micBtn.classList.remove('muted');
    onIcon.classList.remove('hidden');
    offIcon.classList.add('hidden');
    dom.micBtn.querySelector('span').textContent = 'Mic';
  }
}

// ─── CAMERA TOGGLE ─────────────────────────────────────────────────────────
async function toggleCam() {
  if (!state.localVideoTrack) return;
  state.isCamOff = !state.isCamOff;
  await state.localVideoTrack.setMuted(state.isCamOff);

  const onIcon  = dom.camBtn.querySelector('.icon-on');
  const offIcon = dom.camBtn.querySelector('.icon-off');

  if (state.isCamOff) {
    dom.camBtn.classList.add('muted');
    onIcon.classList.add('hidden');
    offIcon.classList.remove('hidden');
    dom.camBtn.querySelector('span').textContent = 'Start Cam';
    dom.localVideoEl.classList.add('hidden');
    dom.localAvatar.classList.remove('hidden');
  } else {
    dom.camBtn.classList.remove('muted');
    onIcon.classList.remove('hidden');
    offIcon.classList.add('hidden');
    dom.camBtn.querySelector('span').textContent = 'Camera';
    dom.localVideoEl.classList.remove('hidden');
    dom.localAvatar.classList.add('hidden');
  }
}

// ─── SCREEN SHARE ──────────────────────────────────────────────────────────
async function toggleScreenShare() {
  if (state.isScreenSharing) await stopScreenShare();
  else await startScreenShare();
}

async function startScreenShare() {
  try {
    const screenClient = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
    const screenUID = state.uid + 100000;

    const { token, appId } = await fetchRtcToken(state.channel, screenUID);
    await screenClient.join(appId, state.channel, token, screenUID);

    const tracks = await AgoraRTC.createScreenVideoTrack(
      { encoderConfig: '1080p_1', optimizationMode: 'detail' },
      'auto'
    );

    if (Array.isArray(tracks)) {
      [state.screenTrack, state.screenAudioTrack] = tracks;
      await screenClient.publish([state.screenTrack, state.screenAudioTrack]);
    } else {
      state.screenTrack = tracks;
      await screenClient.publish([state.screenTrack]);
    }

    state.screenClient = screenClient;
    state.isScreenSharing = true;

    // Show screen in local PiP
    state.screenTrack.play('localVideoEl');
    dom.localVideoEl.classList.remove('hidden');
    dom.localAvatar.classList.add('hidden');

    dom.screenBtn.classList.add('active');
    dom.screenBtn.querySelector('span').textContent = 'Stop Share';
    dom.screenShareChatBtn.classList.add('active');

    wsSend({ type: 'screen-share-started' });
    addSystemMessage('You started screen sharing.');

    state.screenTrack.on('track-ended', () => stopScreenShare());

  } catch (err) {
    if (err.name === 'NotAllowedError') {
      addSystemMessage('Screen share cancelled.');
    } else {
      console.error('Screen share error:', err);
      addSystemMessage('Failed to start screen share.');
    }
  }
}

async function stopScreenShare() {
  if (!state.isScreenSharing) return;

  try {
    if (state.screenTrack)      { state.screenTrack.stop();      state.screenTrack.close();      state.screenTrack = null; }
    if (state.screenAudioTrack) { state.screenAudioTrack.stop(); state.screenAudioTrack.close(); state.screenAudioTrack = null; }
    if (state.screenClient)     { await state.screenClient.leave(); state.screenClient = null; }
  } catch (err) {
    console.error('Stop screen share error:', err);
  }

  state.isScreenSharing = false;

  if (!state.isCamOff && state.localVideoTrack) {
    state.localVideoTrack.play('localVideoEl');
    dom.localVideoEl.classList.remove('hidden');
    dom.localAvatar.classList.add('hidden');
  } else {
    dom.localVideoEl.classList.add('hidden');
    dom.localAvatar.classList.remove('hidden');
  }

  dom.screenBtn.classList.remove('active');
  dom.screenBtn.querySelector('span').textContent = 'Share Screen';
  dom.screenShareChatBtn.classList.remove('active');

  wsSend({ type: 'screen-share-stopped' });
  addSystemMessage('You stopped screen sharing.');
}

// ─── LEAVE ─────────────────────────────────────────────────────────────────
async function leaveRoom() {
  if (state.isScreenSharing) await stopScreenShare();

  if (state.localAudioTrack) { state.localAudioTrack.stop(); state.localAudioTrack.close(); }
  if (state.localVideoTrack) { state.localVideoTrack.stop(); state.localVideoTrack.close(); }
  if (state.rtcClient) await state.rtcClient.leave();
  if (state.ws) state.ws.close();

  window.location.href = 'index.html';
}

// ─── EVENT LISTENERS ───────────────────────────────────────────────────────
dom.micBtn.addEventListener('click', toggleMic);
dom.camBtn.addEventListener('click', toggleCam);
dom.screenBtn.addEventListener('click', toggleScreenShare);
dom.screenShareChatBtn.addEventListener('click', toggleScreenShare);
dom.endBtn.addEventListener('click', leaveRoom);

dom.sendBtn.addEventListener('click', sendMessage);
dom.chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});

dom.fileShareBtn.addEventListener('click', () => dom.fileInput.click());
dom.fileInput.addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) sendFile(file);
  dom.fileInput.value = '';
});

// Drag & drop files onto chat
dom.chatMessages.addEventListener('dragover', (e) => {
  e.preventDefault();
  dom.chatMessages.style.outline = '2px dashed var(--purple)';
});
dom.chatMessages.addEventListener('dragleave', () => {
  dom.chatMessages.style.outline = '';
});
dom.chatMessages.addEventListener('drop', (e) => {
  e.preventDefault();
  dom.chatMessages.style.outline = '';
  const file = e.dataTransfer.files[0];
  if (file) sendFile(file);
});


// ─── INIT ──────────────────────────────────────────────────────────────────
async function init() {
  const params = new URLSearchParams(window.location.search);
  state.channel  = params.get('channel') || 'default-room';
  state.username = sessionStorage.getItem('username') || 'Guest';
  state.uid      = generateUID();

  dom.usernameBadge.textContent = state.username;
  if (dom.localPipLabel) dom.localPipLabel.textContent = state.username;

  if (!sessionStorage.getItem('username')) {
    window.location.href = 'index.html';
    return;
  }

  if (CONFIG.APP_ID === 'YOUR_AGORA_APP_ID') {
    addSystemMessage('⚠ No Agora App ID set. Edit CONFIG.APP_ID in app.js.');
    setConnectionStatus('Not configured', 'var(--red)');
    return;
  }

  setConnectionStatus('Connecting...');

  try {
    await Promise.all([initRTC(), initWebSocket()]);
    setConnectionStatus('Connected', 'var(--green)');
    updateParticipantCount();
    addSystemMessage(`You joined as "${state.username}". Room: ${state.channel}`);
  } catch (err) {
    console.error('Init error:', err);
    setConnectionStatus('Error connecting', 'var(--red)');
    addSystemMessage(`Connection error: ${err.message}`);
  }
}

window.addEventListener('beforeunload', (e) => {
  if (state.rtcClient && state.rtcClient.connectionState === 'CONNECTED') {
    e.preventDefault();
    e.returnValue = '';
  }
});

init();
