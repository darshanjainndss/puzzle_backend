const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Connect to MongoDB
mongoose.connect('mongodb+srv://aosx_db_user:hCGZP5Gjptbgvwxz@cluster0.zummr2c.mongodb.net/puzzle')
.then(() => console.log('✅ Connected to MongoDB'))
.catch(err => console.error('❌ MongoDB connection failed:', err));

// Middleware
app.use(cors());
app.use(express.json());

// Request logging
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
  next();
});

// User Schema
const userSchema = new mongoose.Schema({
  uid: { type: String, required: true, unique: true },
  email: String,
  displayName: { type: String, required: true },
  photoURL: String,
  isGoogleSignup: { type: Boolean, default: false },
  gamesPlayed: { type: Number, default: 0 },
  totalScore: { type: Number, default: 0 },
  bestScore: { type: Number, default: 0 },
  level: { type: Number, default: 1 },
  createdAt: { type: Date, default: Date.now },
  lastLoginAt: { type: Date, default: Date.now }
});

// Game Schema
const gameSchema = new mongoose.Schema({
  gameId: { type: String, required: true, unique: true },
  userId: String,
  playerName: { type: String, required: true },
  boardSize: { type: Number, required: true, enum: [3, 4, 5] },
  level: { type: Number, default: 1 },
  moves: { type: Number, required: true },
  time: { type: Number, required: true },
  score: { type: Number, required: true },
  completed: { type: Boolean, default: true },
  completedAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const Game = mongoose.model('Game', gameSchema);

// ROUTES

// Save user (called from frontend after Firebase auth)
app.post('/api/users', async (req, res) => {
  try {
    console.log('POST /api/users - Body:', req.body);
    const { uid, email, displayName, photoURL, isGoogleSignup } = req.body;
    
    let user = await User.findOne({ uid });
    
    if (user) {
      // Update existing user
      user.lastLoginAt = new Date();
      if (displayName) user.displayName = displayName;
      if (email) user.email = email;
      if (photoURL) user.photoURL = photoURL;
      await user.save();
      console.log('Updated existing user:', user.uid);
    } else {
      // Create new user
      user = new User({
        uid,
        email,
        displayName,
        photoURL,
        isGoogleSignup: isGoogleSignup || false
      });
      await user.save();
      console.log('Created new user:', user.uid);
    }
    
    res.json({ success: true, user });
  } catch (error) {
    console.error('Error saving user:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Start game
app.post('/api/games/start', async (req, res) => {
  try {
    console.log('POST /api/games/start - Body:', req.body);
    const { boardSize, playerName, userId } = req.body;
    
    const gameId = `game_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    res.json({ 
      success: true, 
      game: { 
        id: gameId, 
        boardSize, 
        playerName,
        startedAt: new Date().toISOString()
      } 
    });
  } catch (error) {
    console.error('Error starting game:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Complete game
app.post('/api/games/:gameId/complete', async (req, res) => {
  try {
    console.log('POST /api/games/:gameId/complete - Params:', req.params, 'Body:', req.body);
    const { gameId } = req.params;
    const { moves, time, boardSize, level, playerName, userId } = req.body;
    
    // Calculate score (lower moves = higher score)
    const score = Math.max(1000 - (moves * 10) + (boardSize * 100), 100);
    
    const game = new Game({
      gameId,
      userId,
      playerName,
      boardSize,
      level: level || 1,
      moves,
      time,
      score
    });
    
    await game.save();
    console.log('Game saved to MongoDB:', gameId);
    
    // Update user stats if userId provided
    if (userId) {
      const user = await User.findOne({ uid: userId });
      if (user) {
        user.gamesPlayed += 1;
        user.totalScore += score;
        if (score > user.bestScore) {
          user.bestScore = score;
        }
        user.level = Math.floor(user.gamesPlayed / 5) + 1;
        await user.save();
        console.log('Updated user stats for:', userId);
      }
    }
    
    res.json({ 
      success: true, 
      game: { 
        id: gameId, 
        moves, 
        time, 
        score, 
        boardSize,
        level,
        completedAt: new Date().toISOString()
      } 
    });
  } catch (error) {
    console.error('Error completing game:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get leaderboard for specific board size - shows only best score per player
app.get('/api/leaderboard/:boardSize', async (req, res) => {
  try {
    console.log('GET /api/leaderboard/:boardSize - Params:', req.params, 'Query:', req.query);
    const { boardSize } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    
    // Use aggregation to get only the best score per player
    const bestGames = await Game.aggregate([
      // Match games for this board size
      { $match: { boardSize: parseInt(boardSize) } },
      
      // Sort by score (desc), then moves (asc), then time (asc) to get best performance
      { $sort: { score: -1, moves: 1, time: 1 } },
      
      // Group by playerName and take the first (best) game for each player
      {
        $group: {
          _id: '$playerName',
          bestGame: { $first: '$$ROOT' }
        }
      },
      
      // Replace root with the best game data
      { $replaceRoot: { newRoot: '$bestGame' } },
      
      // Sort again by score to get final leaderboard order
      { $sort: { score: -1, moves: 1, time: 1 } },
      
      // Limit results
      { $limit: limit }
    ]);
    
    const leaderboard = bestGames.map((game, index) => ({
      id: game.gameId,
      rank: index + 1,
      userId: game.userId,
      playerName: game.playerName,
      boardSize: game.boardSize,
      level: game.level,
      moves: game.moves,
      time: game.time,
      score: game.score,
      difficulty: boardSize == 3 ? 'Easy' : boardSize == 4 ? 'Medium' : 'Hard',
      date: game.completedAt.toLocaleDateString(),
      completedAt: game.completedAt.toISOString()
    }));
    
    res.json({ 
      success: true, 
      leaderboard, 
      boardSize: parseInt(boardSize),
      total: leaderboard.length,
      lastUpdated: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error getting leaderboard:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get all leaderboards - shows only best score per player for each board size
app.get('/api/leaderboard', async (req, res) => {
  try {
    console.log('GET /api/leaderboard - Query:', req.query);
    const limit = parseInt(req.query.limit) || 50;
    
    // Helper function to get best games per player for a board size
    const getBestGamesForSize = async (boardSize) => {
      return await Game.aggregate([
        { $match: { boardSize } },
        { $sort: { score: -1, moves: 1, time: 1 } },
        {
          $group: {
            _id: '$playerName',
            bestGame: { $first: '$$ROOT' }
          }
        },
        { $replaceRoot: { newRoot: '$bestGame' } },
        { $sort: { score: -1, moves: 1, time: 1 } },
        { $limit: limit }
      ]);
    };
    
    const [games3x3, games4x4, games5x5] = await Promise.all([
      getBestGamesForSize(3),
      getBestGamesForSize(4),
      getBestGamesForSize(5)
    ]);
    
    const formatLeaderboard = (games, boardSize) => 
      games.map((game, index) => ({
        id: game.gameId,
        rank: index + 1,
        userId: game.userId,
        playerName: game.playerName,
        boardSize: game.boardSize,
        level: game.level,
        moves: game.moves,
        time: game.time,
        score: game.score,
        difficulty: boardSize == 3 ? 'Easy' : boardSize == 4 ? 'Medium' : 'Hard',
        date: game.completedAt.toLocaleDateString(),
        completedAt: game.completedAt.toISOString()
      }));
    
    res.json({
      success: true,
      leaderboards: {
        '3x3': formatLeaderboard(games3x3, 3),
        '4x4': formatLeaderboard(games4x4, 4),
        '5x5': formatLeaderboard(games5x5, 5)
      },
      total: {
        '3x3': games3x3.length,
        '4x4': games4x4.length,
        '5x5': games5x5.length
      },
      lastUpdated: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error getting all leaderboards:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get user profile
app.get('/api/users/:uid', async (req, res) => {
  try {
    console.log('GET /api/users/:uid - Params:', req.params);
    const { uid } = req.params;
    const user = await User.findOne({ uid });
    
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    
    res.json({ success: true, user });
  } catch (error) {
    console.error('Error getting user:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get user stats
app.get('/api/users/:uid/stats', async (req, res) => {
  try {
    console.log('GET /api/users/:uid/stats - Params:', req.params);
    const { uid } = req.params;
    
    const user = await User.findOne({ uid });
    if (!user) {
      return res.status(404).json({ success: false, error: 'User not found' });
    }
    
    // Get games for this user to calculate averages
    let games = await Game.find({ userId: uid });
    
    // If no games found by userId, try to find by playerName
    if (games.length === 0 && user.displayName) {
      console.log('No games found by userId for stats, searching by playerName:', user.displayName);
      games = await Game.find({ playerName: user.displayName });
      console.log('Found', games.length, 'games by playerName for stats');
    }
    
    const totalMoves = games.reduce((sum, game) => sum + game.moves, 0);
    const totalTime = games.reduce((sum, game) => sum + game.time, 0);
    
    const stats = {
      totalGames: user.gamesPlayed || games.length,
      completedGames: games.length,
      averageMoves: games.length > 0 ? Math.round(totalMoves / games.length) : 0,
      averageTime: games.length > 0 ? Math.round(totalTime / games.length) : 0,
      level: user.level || 1,
      bestScore: user.bestScore || 0,
      totalScore: user.totalScore || 0
    };
    
    res.json({ success: true, stats });
  } catch (error) {
    console.error('Error getting user stats:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get user games
app.get('/api/users/:uid/games', async (req, res) => {
  try {
    console.log('GET /api/users/:uid/games - Params:', req.params, 'Query:', req.query);
    const { uid } = req.params;
    const limit = parseInt(req.query.limit) || 50;
    const completed = req.query.completed === 'true';
    
    // First try to find games by userId
    let query = { userId: uid };
    if (completed !== undefined) {
      query.completed = completed;
    }
    
    let games = await Game.find(query)
      .sort({ completedAt: -1 }) // Most recent first
      .limit(limit);
    
    // If no games found by userId, try to find by playerName
    if (games.length === 0) {
      const user = await User.findOne({ uid });
      if (user && user.displayName) {
        console.log('No games found by userId, searching by playerName:', user.displayName);
        // Don't filter by completed for fallback search since old games might not have this field
        let fallbackQuery = { playerName: user.displayName };
        games = await Game.find(fallbackQuery)
          .sort({ completedAt: -1 })
          .limit(limit);
        console.log('Found', games.length, 'games by playerName');
      }
    }
    
    const formattedGames = games.map(game => ({
      id: game.gameId,
      boardSize: game.boardSize,
      moves: game.moves,
      time: game.time,
      score: game.score,
      completed: game.completed,
      playerName: game.playerName,
      difficulty: game.boardSize === 3 ? 'Beginner' : game.boardSize === 4 ? 'Intermediate' : 'Expert',
      startedAt: game.completedAt.toISOString(), // Using completedAt as startedAt for now
      completedAt: game.completedAt.toISOString()
    }));
    
    res.json({ 
      success: true, 
      games: formattedGames,
      total: formattedGames.length,
      userId: uid
    });
  } catch (error) {
    console.error('Error getting user games:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ 
    status: 'OK', 
    database: mongoose.connection.readyState === 1 ? 'Connected' : 'Disconnected',
    timestamp: new Date().toISOString()
  });
});

// 404 handler
app.use((req, res) => {
  console.log('404 - Route not found:', req.method, req.originalUrl);
  res.status(404).json({ 
    error: { 
      message: 'Endpoint not found', 
      status: 404, 
      path: req.originalUrl 
    } 
  });
});

// Start server
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Puzzle Game Backend running on http://192.168.1.58:${PORT}`);
  console.log(`📊 Health check: http://192.168.1.58:${PORT}/api/health`);
  console.log(`👤 Save user: POST http://192.168.1.58:${PORT}/api/users`);
  console.log(`🎮 Start game: POST http://192.168.1.58:${PORT}/api/games/start`);
  console.log(`🏆 Leaderboard: GET http://192.168.1.58:${PORT}/api/leaderboard/4`);
});