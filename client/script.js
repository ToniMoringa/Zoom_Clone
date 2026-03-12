// ==================== GLOBAL STATE ====================
let socket = null;
let myStream = null;
let peers = {};
let mySocketId = null;
let currentRoom = null;
let googleUser = null;
let isMuted = false;
let isVideoOff = false;
let isScreenSharing = false;
let screenStream = null;
let emojiSpam = {}; // Track emoji clicks for explosion

// ==================== SCREEN NAVIGATION ====================
function showScreen(name) {
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('room-screen').style.display = 'none';
    document.getElementById('app').style.display = 'none';
    
    if (name === 'login') document.getElementById('login-screen').style.display = 'flex';
    if (name === 'room') document.getElementById('room-screen').style.display = 'flex';
    if (name === 'app') document.getElementById('app').style.display = 'flex';
}

// ==================== LOGIN ====================
function handleGoogleLogin(response) {
    const payload = JSON.parse(atob(response.credential.split('.')[1]));
    googleUser = {
        name: payload.name,
        email: payload.email,
        picture: payload.picture
    };
    updateUserUI();
    showScreen('room');
}

function skipLogin() {
    googleUser = {
        name: "Guest " + Math.floor(Math.random() * 1000),
        email: "guest@test.com",
        picture: "https://ui-avatars.com/api/?name=Guest&background=667eea&color=fff"
    };
    updateUserUI();
    showScreen('room');
}

function updateUserUI() {
    document.getElementById('welcome-name').textContent = googleUser.name;
    document.getElementById('user-name').textContent = googleUser.name;
    document.getElementById('user-avatar').src = googleUser.picture;
    document.getElementById('my-label').textContent = googleUser.name;
}

function logout() {
    location.reload();
}

// ==================== CAMERA & ROOM ====================
async function initCamera() {
    try {
        myStream = await navigator.mediaDevices.getUserMedia({
            video: { width: 1280, height: 720 },
            audio: { echoCancellation: true, noiseSuppression: true }
        });
        const video = document.getElementById('my-video');
        video.srcObject = myStream;
        return true;
    } catch (err) {
        alert('Camera error: ' + err.message);
        return false;
    }
}

async function enterRoom() {
    currentRoom = document.getElementById('room-input').value.trim() || 'default';
    document.getElementById('current-room').textContent = currentRoom;
    showScreen('app');
    
    if (!await initCamera()) return;
    
    // Connect to server for real-time chat and peer discovery
    socket = io('http://localhost:3000');
    
    socket.on('connect', () => {
        mySocketId = socket.id;
        socket.emit('join-room', { roomId: currentRoom, user: googleUser });
    });
    
    socket.on('user-joined', (data) => connectToUser(data.socketId, data.user));
    socket.on('existing-users', (users) => {
        users.forEach(u => { if (u.socketId !== mySocketId) connectToUser(u.socketId, u.userData); });
    });
    
    // CHAT: Receive messages
    socket.on('chat-message', (data) => {
        displayMessage(data.sender, data.text, false);
    });
    
    // EMOJI: Receive emojis
    socket.on('emoji-reaction', (data) => {
        showFloatingEmoji(data.emoji, false);
    });
    
    // WebRTC signaling
    socket.on('offer', handleOffer);
    socket.on('answer', handleAnswer);
    socket.on('ice-candidate', handleIceCandidate);
    socket.on('user-left', handleUserLeft);
}

// ==================== WEBRTC ====================
async function connectToUser(socketId, userData) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    peers[socketId] = { pc, user: userData };
    
    myStream.getTracks().forEach(track => pc.addTrack(track, myStream));
    
    // Add video element for remote user
    const container = document.createElement('div');
    container.className = 'video-container';
    container.id = `container-${socketId}`;
    container.innerHTML = `
        <video id="video-${socketId}" autoplay playsinline></video>
        <div class="video-overlay"><span class="video-label">${userData.name}</span></div>
    `;
    document.getElementById('video-grid').appendChild(container);
    
    pc.ontrack = (e) => {
        document.getElementById(`video-${socketId}`).srcObject = e.streams[0];
    };
    
    pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit('ice-candidate', { to: socketId, candidate: e.candidate });
    };
    
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', { to: socketId, offer, user: googleUser });
    
    updateParticipantCount();
}

async function handleOffer(data) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    peers[data.from] = { pc, user: data.user };
    
    myStream.getTracks().forEach(track => pc.addTrack(track, myStream));
    
    const container = document.createElement('div');
    container.className = 'video-container';
    container.id = `container-${data.from}`;
    container.innerHTML = `
        <video id="video-${data.from}" autoplay playsinline></video>
        <div class="video-overlay"><span class="video-label">${data.user.name}</span></div>
    `;
    document.getElementById('video-grid').appendChild(container);
    
    pc.ontrack = (e) => {
        document.getElementById(`video-${data.from}`).srcObject = e.streams[0];
    };
    
    pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit('ice-candidate', { to: data.from, candidate: e.candidate });
    };
    
    await pc.setRemoteDescription(data.offer);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { to: data.from, answer });
}

async function handleAnswer(data) {
    if (peers[data.from]) await peers[data.from].pc.setRemoteDescription(data.answer);
}

async function handleIceCandidate(data) {
    if (peers[data.from]) await peers[data.from].pc.addIceCandidate(data.candidate);
}

function handleUserLeft(socketId) {
    if (peers[socketId]) {
        peers[socketId].pc.close();
        delete peers[socketId];
    }
    const el = document.getElementById(`container-${socketId}`);
    if (el) el.remove();
    updateParticipantCount();
}

function updateParticipantCount() {
    const count = Object.keys(peers).length + 1;
    document.getElementById('participant-count').textContent = count + ' participant' + (count > 1 ? 's' : '');
}

// ==================== CONTROLS ====================
function toggleMute() {
    isMuted = !isMuted;
    myStream.getAudioTracks().forEach(t => t.enabled = !isMuted);
    const btn = document.getElementById('mute-btn');
    btn.querySelector('.label').textContent = isMuted ? 'Unmute' : 'Mute';
    btn.style.background = isMuted ? '#ea4335' : '#3c4043';
}

function toggleVideo() {
    isVideoOff = !isVideoOff;
    myStream.getVideoTracks().forEach(t => t.enabled = !isVideoOff);
    const btn = document.getElementById('video-btn');
    btn.querySelector('.label').textContent = isVideoOff ? 'Start Video' : 'Stop Video';
    document.getElementById('my-video').style.display = isVideoOff ? 'none' : 'block';
}

async function shareScreen() {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const track = screenStream.getVideoTracks()[0];
    Object.values(peers).forEach(p => {
        const sender = p.pc.getSenders().find(s => s.track.kind === 'video');
        if (sender) sender.replaceTrack(track);
    });
    document.getElementById('my-video').srcObject = screenStream;
    track.onended = () => {
        document.getElementById('my-video').srcObject = myStream;
        const camTrack = myStream.getVideoTracks()[0];
        Object.values(peers).forEach(p => {
            const sender = p.pc.getSenders().find(s => s.track.kind === 'video');
            if (sender) sender.replaceTrack(camTrack);
        });
    };
}

function leaveRoom() {
    location.reload();
}

// server.js additions
io.on('connection', (socket) => {
    const { roomId, username, persistentId } = socket.handshake.query;
    
    // Store mapping of persistentId to socket.id
    socket.persistentId = persistentId;
    socket.username = username;
    socket.roomId = roomId;
    
    socket.on('join-room', (data) => {
        // Check if this persistentId is already in room (reconnection)
        const existingSocket = Array.from(io.sockets.adapter.rooms.get(roomId) || [])
            .find(id => {
                const s = io.sockets.sockets.get(id);
                return s && s.persistentId === persistentId && s.id !== socket.id;
            });
            
        if (existingSocket) {
            // Force disconnect old socket
            const oldSocket = io.sockets.sockets.get(existingSocket);
            if (oldSocket) {
                oldSocket.disconnect(true);
            }
        }
        
        socket.join(roomId);
        
        // Notify others
        socket.to(roomId).emit('user-connected', {
            id: socket.id,
            username: username,
            persistentId: persistentId
        });
        
        // Send existing participants to new user
        const participants = Array.from(io.sockets.adapter.rooms.get(roomId) || [])
            .filter(id => id !== socket.id)
            .map(id => {
                const s = io.sockets.sockets.get(id);
                return { id: s.id, username: s.username, persistentId: s.persistentId };
            });
            
        socket.emit('existing-participants', participants);
    });
    
    socket.on('disconnect', () => {
        socket.to(socket.roomId).emit('user-disconnected', { 
            id: socket.id,
            persistentId: socket.persistentId 
        });
    });
    
    socket.on('leave-room', () => {
        socket.leave(socket.roomId);
        socket.to(socket.roomId).emit('user-disconnected', { 
            id: socket.id,
            persistentId: socket.persistentId 
        });
    });
});
// ==================== CHAT (FIXED) ====================
function sendMessage() {
    const input = document.getElementById('message-text');
    const text = input.value.trim();
    if (!text || !socket) return;
    
    // Send to server (real-time only, no saving)
    socket.emit('chat-message', {
        roomId: currentRoom,
        text: text,
        sender: googleUser.name
    });
    
    // Show on my screen immediately
    displayMessage('You', text, true);
    input.value = '';
}

function displayMessage(sender, text, isMine) {
    const container = document.getElementById('chat-messages');
    const div = document.createElement('div');
    div.className = 'chat-message ' + (isMine ? 'mine' : 'other');
    
    if (!isMine) {
        div.innerHTML = `<div class="sender">${sender}</div><div class="text">${text}</div>`;
    } else {
        div.innerHTML = `<div class="text">${text}</div>`;
    }
    
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
}

function addEmoji(emoji) {
    const input = document.getElementById('message-text');
    input.value += emoji;
    input.focus();
}

function handleKeyPress(e) {
    if (e.key === 'Enter') sendMessage();
}

// ==================== EMOJIS (FIXED + EXPLOSION) ====================
function sendEmoji(emoji) {
    // Show on my screen
    showFloatingEmoji(emoji, true);
    
    // Send to others
    if (socket) {
        socket.emit('emoji-reaction', { roomId: currentRoom, emoji, sender: googleUser.name });
    }
    
    // EXPLOSION LOGIC
    const now = Date.now();
    if (!emojiSpam[emoji]) emojiSpam[emoji] = [];
    
    // Keep only last 3 seconds
    emojiSpam[emoji] = emojiSpam[emoji].filter(t => now - t < 3000);
    emojiSpam[emoji].push(now);
    
    // 5+ in 3 seconds = EXPLOSION
    if (emojiSpam[emoji].length >= 5) {
        createExplosion(emoji);
        emojiSpam[emoji] = []; // Reset
    }
}

function showFloatingEmoji(emoji, isMine) {
    const container = document.getElementById('emoji-container');
    const el = document.createElement('div');
    el.className = 'floating-emoji';
    el.textContent = emoji;
    
    // FIXED: Keep within bounds (10% to 80% of screen width)
    const leftPos = 10 + Math.random() * 70;
    el.style.left = leftPos + '%';
    el.style.bottom = '100px';
    
    // Different users = different colors (visual distinction)
    if (!isMine) {
        el.style.filter = `hue-rotate(${Math.random() * 360}deg)`;
    }
    
    container.appendChild(el);
    setTimeout(() => el.remove(), 3000);
}

function createExplosion(emoji) {
    const container = document.getElementById('emoji-container');
    const centerX = 50; // Center of screen
    const centerY = 50;
    
    // Create 20 exploding particles
    for (let i = 0; i < 20; i++) {
        const el = document.createElement('div');
        el.className = 'emoji-explosion';
        el.textContent = emoji;
        
        // Random direction
        const angle = (Math.PI * 2 * i) / 20;
        const distance = 150 + Math.random() * 100;
        const tx = Math.cos(angle) * distance;
        const ty = Math.sin(angle) * distance;
        
        el.style.left = centerX + '%';
        el.style.top = centerY + '%';
        
        // Animate
        el.animate([
            { transform: 'translate(-50%, -50%) scale(0)', opacity: 1 },
            { transform: `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px)) scale(1.5)`, opacity: 0 }
        ], {
            duration: 1000,
            easing: 'ease-out'
        });
        
        container.appendChild(el);
        setTimeout(() => el.remove(), 1000);
    }
    
    // Flash effect
    const flash = document.createElement('div');
    flash.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(255,255,255,0.3);pointer-events:none;z-index:999;';
    document.body.appendChild(flash);
    setTimeout(() => flash.remove(), 200);
}

// Start
showScreen('login');