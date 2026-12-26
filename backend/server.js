const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });
const dns = require('dns');
try { dns.setServers(['8.8.8.8', '1.1.1.1']); } catch (e) {}
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const cookieParser = require('cookie-parser');

const portalRoutes = require('./routes/portalRoutes');
const adminRoutes = require('./routes/adminRoutes');
const authRoutes = require('./routes/authRoutes');

const app = express();
const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI;

const rawOrigins = process.env.FRONTEND_ORIGINS || process.env.FRONTEND_URL || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173');
const configuredOrigins = rawOrigins
  .split(',')
  .map((origin) => origin.trim().replace(/\/+$/, ''))
  .filter(Boolean);

if (process.env.NODE_ENV === 'production' && configuredOrigins.length === 0) {
  throw new Error('FRONTEND_ORIGINS or FRONTEND_URL must be configured in production.');
}

app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false);
app.use(express.json());
app.use(cookieParser());
app.use(cors({
  origin(origin, callback) {
    if (!origin || configuredOrigins.includes(origin)) {
      return callback(null, true);
    }
    const err = new Error('Origin not allowed by CORS.');
    err.status = 403;
    return callback(err);
  },
  credentials: true,
}));

app.get('/', (req, res) => {
  res.status(200).json({ status: 'healthy', message: 'API active' });
});

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'healthy', message: 'API active' });
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', portalRoutes);

app.use((err, req, res, next) => {
  console.error(err.stack || err.message);
  const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : (err.status || 500);
  const message = err.code === 'LIMIT_FILE_SIZE'
    ? 'File size exceeds maximum allowed limit (35MB).'
    : (err.message || 'Internal Server Error');

  res.status(status).json({
    success: false,
    error: message
  });
});

const DB_NAME = process.env.MONGO_DB_NAME || 'StuDS';

mongoose.connect(MONGO_URI, { dbName: DB_NAME, serverSelectionTimeoutMS: 5000 })
  .then(() => console.log(`Connected to MongoDB (${DB_NAME})`))
  .catch((err) => console.error('MongoDB connection error:', err.message));

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
// trigger restart
