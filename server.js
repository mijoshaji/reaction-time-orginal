const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Middleware to parse JSON bodies
app.use(express.json());

// Serve frontend files
app.use(express.static(path.join(__dirname, "public")));

// Database setup
const dbPath = path.join(__dirname, "leaderboard.db");
let db;

// Initialize database and create table
function initializeDatabase() {
  return new Promise((resolve, reject) => {
    db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error("Error opening database:", err.message);
        reject(err);
        return;
      }
      console.log("Connected to SQLite database.");

      // Create leaderboard table if it doesn't exist
      const createTableQuery = `
        CREATE TABLE IF NOT EXISTS leaderboard (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT UNIQUE NOT NULL,
          time INTEGER NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `;

      db.run(createTableQuery, (err) => {
        if (err) {
          console.error("Error creating table:", err.message);
          reject(err);
          return;
        }
        console.log("Leaderboard table ready");
        resolve();
      });
    });
  });
}

// Get all scores from database
function getLeaderboard() {
  return new Promise((resolve, reject) => {
    const query = "SELECT name, time FROM leaderboard ORDER BY time ASC LIMIT 20";
    db.all(query, [], (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(rows);
    });
  });
}

// Add new score to database
function addScore(name, time) {
  return new Promise((resolve, reject) => {
    const query = "INSERT OR REPLACE INTO leaderboard (name, time) VALUES (?, ?)";
    db.run(query, [name, time], function(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this.lastID);
    });
  });
}

// Check if name already exists
function checkNameExists(name) {
  return new Promise((resolve, reject) => {
    const query = "SELECT name FROM leaderboard WHERE LOWER(name) = LOWER(?)";
    db.get(query, [name], (err, row) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(!!row);
    });
  });
}

// Delete a score by name (admin function)
function deleteScore(name) {
  return new Promise((resolve, reject) => {
    const query = "DELETE FROM leaderboard WHERE name = ?";
    db.run(query, [name], function(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this.changes);
    });
  });
}

// Clear all scores (admin function)
function clearLeaderboard() {
  return new Promise((resolve, reject) => {
    const query = "DELETE FROM leaderboard";
    db.run(query, [], function(err) {
      if (err) {
        reject(err);
        return;
      }
      resolve(this.changes);
    });
  });
}

// API Routes
app.get('/leaderboard', async (req, res) => {
  try {
    const scores = await getLeaderboard();
    res.json(scores);
  } catch (err) {
    console.error("Error fetching leaderboard:", err);
    res.status(500).json({ error: "Failed to fetch leaderboard" });
  }
});

// Admin route to clear leaderboard
app.delete('/leaderboard/clear', async (req, res) => {
  try {
    await clearLeaderboard();
    const scores = await getLeaderboard();
    io.emit("leaderboard", scores); // Update all clients
    res.json({ message: "Leaderboard cleared", scores });
  } catch (err) {
    console.error("Error clearing leaderboard:", err);
    res.status(500).json({ error: "Failed to clear leaderboard" });
  }
});

// Admin route to delete specific score
app.delete('/leaderboard/player/:name', async (req, res) => {
  try {
    const { name } = req.params;
    await deleteScore(name);
    const scores = await getLeaderboard();
    io.emit("leaderboard", scores); // Update all clients
    res.json({ message: `Player ${name} removed`, scores });
  } catch (err) {
    console.error("Error deleting player:", err);
    res.status(500).json({ error: "Failed to delete player" });
  }
});

// Serve admin.html
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

// Socket.io connection handling
io.on("connection", async (socket) => {
  console.log("A user connected");

  try {
    // Send current leaderboard
    const scores = await getLeaderboard();
    socket.emit("leaderboard", scores);
  } catch (err) {
    console.error("Error sending initial leaderboard:", err);
  }

  // Listen for new score
  socket.on("newScore", async (data) => {
    const { name, time } = data;

    try {
      // Check if name already exists
      const nameExists = await checkNameExists(name);
      if (nameExists) {
        socket.emit("errorMsg", "⚠️ Name already taken!");
        return;
      }

      // Add new score
      await addScore(name, time);
      
      // Get updated leaderboard
      const scores = await getLeaderboard();
      io.emit("leaderboard", scores); // Update all clients
      
    } catch (err) {
      console.error("Error adding new score:", err);
      socket.emit("errorMsg", "⚠️ Error saving score!");
    }
  });

  socket.on("disconnect", () => {
    console.log("A user disconnected");
  });
});

// Initialize database and start server
initializeDatabase()
  .then(() => {
    const PORT = process.env.PORT || 3000;
    server.listen(PORT, () => {
      console.log(`Server running on http://localhost:${PORT}`);
      console.log(`Admin panel: http://localhost:${PORT}/admin`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\nShutting down server...');
  if (db) {
    db.close((err) => {
      if (err) {
        console.error(err.message);
      }
      console.log('Database connection closed.');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
});