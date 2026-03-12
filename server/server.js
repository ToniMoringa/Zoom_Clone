const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

app.use(express.static(path.join(__dirname, '../client')));

const rooms = {};

io.on('connection', (socket) => {
    console.log('Connected:', socket.id);
    
    socket.on('join-room', (data) => {
        const { roomId, user } = data;
        socket.join(roomId);
        
        if (!rooms[roomId]) rooms[roomId] = [];
        rooms[roomId].push({ socketId: socket.id, userData: user });
        
        socket.to(roomId).emit('user-joined', { socketId: socket.id, user });
        socket.emit('existing-users', rooms[roomId].filter(u => u.socketId !== socket.id));
        
        console.log(`${user.name} joined ${roomId}`);
    });
    
    // Clean & Fast: The server just "passes the ball"
socket.on('chat-message', (data) => {
    // We trust the roomId and sender name provided by the client
    const roomId = data.roomId; 
    socket.to(roomId).emit('chat-message', {
        sender: data.sender, 
        text: data.text
    });
});
    
    // Emojis
    socket.on('emoji-reaction', (data) => {
        socket.to(data.roomId).emit('emoji-reaction', {
            emoji: data.emoji,
            sender: data.sender
        });
    });
    
    // WebRTC signaling
    socket.on('offer', (data) => {
        socket.to(data.to).emit('offer', { from: socket.id, offer: data.offer, user: data.user });
    });
    
    socket.on('answer', (data) => {
        socket.to(data.to).emit('answer', { from: socket.id, answer: data.answer });
    });
    
    socket.on('ice-candidate', (data) => {
        socket.to(data.to).emit('ice-candidate', { from: socket.id, candidate: data.candidate });
    });
    
    socket.on('disconnect', () => {
        for (const roomId in rooms) {
            const idx = rooms[roomId].findIndex(u => u.socketId === socket.id);
            if (idx !== -1) {
                rooms[roomId].splice(idx, 1);
                socket.to(roomId).emit('user-left', socket.id);
                if (rooms[roomId].length === 0) delete rooms[roomId];
                break;
            }
        }
    });
});

server.listen(3000, () => console.log('Server: http://localhost:3000'));