import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import mongoose from 'mongoose';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { v2 as cloudinary } from 'cloudinary';
import { OAuth2Client } from 'google-auth-library';
import crypto from 'crypto';
import Razorpay from 'razorpay';
import { User } from './models/user.js';
import { WebSample } from './models/WebSample.js';
import { PurchasedWeb } from './models/purchasedWeb.js';
import { Chat } from './models/chat.js';
import { ErrorLog } from './models/errorLog.js';
import { generateReply } from './utils/geminiBot.js';
import { AdminNotification } from './models/adminNotification.js';
import { notifyAdmin, getVapidPublicKey, saveAdminPushSubscription, sendWebPushToAdmins } from './utils/adminNotifier.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);



const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'vishlink_jwt_secret_key_2026';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const googleClient = GOOGLE_CLIENT_ID ? new OAuth2Client(GOOGLE_CLIENT_ID) : null;

// Primary Cloudinary Setup
cloudinary.config({
  cloud_name: process.env.CLOUD_NAME || 'drzq6kjgp',
  api_key: process.env.CLOUD_API_KEY || '984621416722855',
  api_secret: process.env.CLOUD_API_SECRET || 'Wu_h-_KRjRBasTVfjD_CYh2J0ec',
});

// Razorpay Standard Web Checkout Setup
const RAZORPAY_KEY_ID = String(process.env.RAZORPAY_KEY_ID || '').trim();
const RAZORPAY_KEY_SECRET = String(process.env.RAZORPAY_KEY_SECRET || '').trim();

let razorpay = null;
if (RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET) {
  try {
    razorpay = new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    });
    console.log('✅ Razorpay initialized successfully with key:', RAZORPAY_KEY_ID);
  } catch (err) {
    console.warn('⚠️ Razorpay initialization warning:', err.message);
  }
} else {
  console.warn('⚠️ Razorpay credentials missing or incomplete in environment.');
}

// Memory Storage for Multer uploads
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Helper to save user/system errors safely to MongoDB ErrorLog collection
const saveErrorLog = async ({
  userId = null,
  email = '',
  username = '',
  errorMessage = 'Unknown error',
  errorType = 'General Error',
  source = 'backend',
  statusCode = 0,
  endpoint = '',
  method = '',
  pageUrl = '',
  errorStack = '',
  userAgent = '',
  details = {},
}) => {
  try {
    let resolvedUserId = userId && mongoose.Types.ObjectId.isValid(userId) ? userId : null;
    let resolvedEmail = String(email || '').trim().toLowerCase();
    let resolvedUsername = String(username || '').trim();

    if (resolvedUserId) {
      const dbUser = await User.findById(resolvedUserId).select('email username').lean();
      if (dbUser) {
        if (!resolvedEmail) resolvedEmail = dbUser.email || '';
        if (!resolvedUsername) resolvedUsername = dbUser.username || '';
      }
    } else if (resolvedEmail && resolvedEmail !== 'guest / not logged in') {
      const dbUser = await User.findOne({ email: resolvedEmail }).select('_id email username').lean();
      if (dbUser) {
        resolvedUserId = dbUser._id;
        resolvedEmail = dbUser.email || resolvedEmail;
        if (!resolvedUsername) resolvedUsername = dbUser.username || '';
      }
    }

    const cleanMessage = String(errorMessage || 'Unknown error').trim().slice(0, 2000);
    if (!cleanMessage) return null;

    const doc = new ErrorLog({
      user: resolvedUserId,
      email: resolvedEmail || 'Guest / Not Logged In',
      username: resolvedUsername || (resolvedEmail ? resolvedEmail.split('@')[0] : 'Guest Visitor'),
      errorMessage: cleanMessage,
      errorType: String(errorType || 'General Error').slice(0, 100),
      source: source === 'frontend' ? 'frontend' : 'backend',
      statusCode: Number(statusCode) || 0,
      endpoint: String(endpoint || '').slice(0, 300),
      method: String(method || '').slice(0, 16),
      pageUrl: String(pageUrl || '').slice(0, 500),
      errorStack: String(errorStack || '').slice(0, 4000),
      userAgent: String(userAgent || '').slice(0, 500),
      details: details && typeof details === 'object' ? details : {},
    });

    await doc.save();

    if (Number(statusCode) >= 500 || errorType === 'Server Error' || errorType === 'Frontend Runtime Error' || errorType === 'Payment Error') {
      notifyAdmin({
        type: 'USER_ERROR',
        title: `⚠️ Error Alert (${doc.errorType})`,
        message: `${doc.username} (${doc.email}): ${cleanMessage.slice(0, 140)}`,
        details: {
          errorId: doc._id,
          userId: resolvedUserId,
          email: doc.email,
          username: doc.username,
          endpoint: doc.endpoint,
          statusCode: doc.statusCode,
        },
      }).catch(() => {});
    }

    return doc;
  } catch (logErr) {
    console.error('Failed to persist ErrorLog:', logErr.message);
    return null;
  }
};

// Automatic API error capture middleware for backend responses with status >= 400
app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    try {
      const status = res.statusCode || 200;
      const reqUrl = req.originalUrl || req.url || '';
      const shouldSkip =
        reqUrl.startsWith('/api/errors') ||
        (reqUrl.startsWith('/api/auth/me') && (status === 401 || status === 403)) ||
        (reqUrl.startsWith('/api/admin/') && status < 500);

      if (status >= 400 && !shouldSkip && !res.locals.__errorLogged) {
        res.locals.__errorLogged = true;
        const msg =
          (body && typeof body === 'object' && (body.message || body.error)) ||
          `HTTP ${status} error on ${reqUrl}`;

        let errorType = 'API Error';
        if (status >= 500) errorType = 'Server Error';
        else if (reqUrl.includes('payment') || reqUrl.includes('create-order') || reqUrl.includes('orders')) errorType = 'Order / Payment Error';
        else if (reqUrl.includes('auth')) errorType = 'Auth Error';
        else if (status === 400) errorType = 'Validation Error';

        const bodyEmail =
          req.body && typeof req.body === 'object'
            ? (req.body.email || (typeof req.body.emailOrUsername === 'string' && req.body.emailOrUsername.includes('@') ? req.body.emailOrUsername : ''))
            : '';

        let resolvedReqUser = req.user || null;
        if (!resolvedReqUser && req.headers['authorization']) {
          const bearerToken = String(req.headers['authorization']).split(' ')[1];
          if (bearerToken) {
            try {
              resolvedReqUser = jwt.verify(bearerToken, JWT_SECRET);
            } catch {
              // ignore invalid/expired token
            }
          }
        }

        const safeDetails = {};
        if (req.body && typeof req.body === 'object') {
          if (req.body.templateId) safeDetails.templateId = String(req.body.templateId);
          if (req.body.webName) safeDetails.webName = String(req.body.webName);
          if (req.body.purchaseMode) safeDetails.purchaseMode = String(req.body.purchaseMode);
        }

        saveErrorLog({
          userId: resolvedReqUser?.id || null,
          email: resolvedReqUser?.email || bodyEmail || '',
          username: resolvedReqUser?.username || req.body?.username || req.body?.senderName || '',
          errorMessage: msg,
          errorType,
          source: 'backend',
          statusCode: status,
          endpoint: reqUrl,
          method: req.method,
          pageUrl: req.headers['referer'] || '',
          userAgent: req.headers['user-agent'] || '',
          details: safeDetails,
        }).catch(() => {});
      }
    } catch (interceptErr) {
      console.error('Error interceptor notice:', interceptErr.message);
    }
    return originalJson(body);
  };
  next();
});

// 1. Primary MongoDB Connection (Temporary & Main Data)
const mongoUrl = process.env.MongoDB_URL || 'mongodb://localhost:27017/vishlink';

mongoose
  .connect(mongoUrl)
  .then(() => {
    console.log('Primary MongoDB connected successfully.');
  })
  .catch((err) => {
    console.error('Primary MongoDB connection error:', err.message);
  });

// 2. Permanent MongoDB Connection (For Permanent Links)
const permanentDbUrl = process.env.PERMANENT_MONGODB_URL || mongoUrl;
const permanentConn = mongoose.createConnection(permanentDbUrl);

permanentConn.on('connected', () => {
  console.log('Permanent MongoDB Database connected successfully.');
});

permanentConn.on('error', (err) => {
  console.error('Permanent MongoDB connection error:', err.message);
});

// Permanent PurchasedWeb Model bound to Permanent Database Connection
const PermanentPurchasedWeb = permanentConn.model(
  'purchasedWeb',
  PurchasedWeb.schema,
  'permanentPurchasedWebs'
);

// Auth Middleware Helpers
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.status(401).json({ success: false, message: 'Access token required' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ success: false, message: 'Invalid or expired token' });
    req.user = user;
    next();
  });
};

const optionalAuth = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (token) {
    jwt.verify(token, JWT_SECRET, (err, user) => {
      if (!err) req.user = user;
      next();
    });
  } else {
    next();
  }
};

// Admin Only Middleware
const adminOnly = async (req, res, next) => {
  if (!req.user) return res.status(401).json({ success: false, message: 'Admin authentication required.' });
  try {
    const user = await User.findById(req.user.id);
    if (!user) return res.status(403).json({ success: false, message: 'User not found.' });
    
    // Check admin email or role
    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdminUser = user.role === 'admin' || user.isAdmin === true || adminEmails.includes(user.email.toLowerCase());
    
    if (!isAdminUser) {
      return res.status(403).json({ success: false, message: 'Access denied. Admin privileges required.' });
    }
    
    req.adminUser = user;
    next();
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// ---------------- ADMIN NOTIFICATION API ROUTES ---------------- //

// Fetch Admin Notifications (Automatically purges notifications older than 24h)
app.get('/api/admin/notifications', authenticateToken, adminOnly, async (req, res) => {
  try {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    await AdminNotification.deleteMany({ createdAt: { $lt: twentyFourHoursAgo } });

    const notifications = await AdminNotification.find({})
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    
    const unreadCount = await AdminNotification.countDocuments({ read: false });

    res.json({
      success: true,
      unreadCount,
      notifications,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Mark Notifications as Read
app.put('/api/admin/notifications/mark-read', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { notificationId } = req.body;
    if (notificationId) {
      await AdminNotification.findByIdAndUpdate(notificationId, { read: true });
    } else {
      await AdminNotification.updateMany({ read: false }, { read: true });
    }
    res.json({ success: true, message: 'Notifications marked as read' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Fetch VAPID Public Key for Web Push Subscription
app.get('/api/admin/vapid-public-key', (req, res) => {
  res.json({ success: true, publicKey: getVapidPublicKey() });
});

// Save Admin Web Push Subscription in DB
app.post('/api/admin/subscribe-push', authenticateToken, adminOnly, async (req, res) => {
  try {
    const rawSubscription = req.body;
    const userAgent = req.headers['user-agent'] || '';
    await saveAdminPushSubscription(req.user.id, rawSubscription, userAgent);
    res.json({ success: true, message: '✅ Admin Web Push subscription saved successfully!' });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Test Web Push Notification
app.post('/api/admin/notifications/test-push', authenticateToken, adminOnly, async (req, res) => {
  try {
    const result = await sendWebPushToAdmins({
      title: '🧪 VishLink Web Push Test Alert!',
      message: `Hello Admin! Web Push notification system is working perfectly! (${new Date().toLocaleTimeString()})`,
    });

    if (result.sent > 0) {
      res.json({ success: true, message: `✅ Web Push alert sent to ${result.sent} browser(s)!` });
    } else if (result.total === 0) {
      res.status(400).json({
        success: false,
        message: 'No browser subscriptions found. Click "Enable Browser Web Push" in Admin Panel first!',
      });
    } else {
      res.status(400).json({ success: false, message: 'Failed to deliver Web Push notification.' });
    }
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});


// ---------------- AUTH ROUTES ---------------- //


// Register
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, username, password } = req.body;
    if (!email || !username || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email, username and password.' });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      return res.status(400).json({ success: false, message: 'User with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const role = adminEmails.includes(email.toLowerCase()) ? 'admin' : 'user';

    const newUser = new User({
      email: email.toLowerCase(),
      username,
      passwordHash,
      role,
      isAdmin: role === 'admin',
    });
    await newUser.save();

    // Trigger Admin Notification for New User Signup
    notifyAdmin({
      type: 'NEW_USER_SIGNUP',
      title: '🎉 New User Registered',
      message: `User ${newUser.username} (${newUser.email}) joined VishLink!`,
      details: {
        userId: newUser._id,
        username: newUser.username,
        email: newUser.email,
        provider: 'Email & Password',
      },
    }).catch((err) => console.error('Admin signup notify error:', err));


    const token = jwt.sign({ id: newUser._id, email: newUser.email, username: newUser.username, role: newUser.role }, JWT_SECRET, {
      expiresIn: '7d',
    });

    res.json({
      success: true,
      message: 'Account created successfully!',
      token,
      user: {
        id: newUser._id,
        email: newUser.email,
        username: newUser.username,
        avatarUrl: newUser.avatarUrl,
        role: newUser.role,
        isAdmin: newUser.isAdmin,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Login (Email or Username)
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, username, emailOrUsername, password } = req.body;
    const loginInput = String(emailOrUsername || email || username || '').trim();

    if (!loginInput || !password) {
      return res.status(400).json({ success: false, message: 'Email/Username and password are required.' });
    }

    const user = await User.findOne({
      $or: [
        { email: loginInput.toLowerCase() },
        { username: { $regex: `^${loginInput.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')}$`, $options: 'i' } },
      ],
    });

    if (!user || !user.passwordHash) {
      return res.status(400).json({ success: false, message: 'Invalid credentials.' });
    }

    const isMatch = await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Invalid credentials.' });
    }

    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    if (adminEmails.includes(user.email.toLowerCase()) && user.role !== 'admin') {
      user.role = 'admin';
      user.isAdmin = true;
      await user.save();
    }

    const token = jwt.sign({ id: user._id, email: user.email, username: user.username, role: user.role }, JWT_SECRET, {
      expiresIn: '7d',
    });

    res.json({
      success: true,
      message: 'Logged in successfully!',
      token,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        avatarUrl: user.avatarUrl,
        role: user.role,
        isAdmin: user.isAdmin || user.role === 'admin',
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Google Sign In
app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, googleUser } = req.body;
    let email = '';
    let username = '';
    let googleId = '';
    let avatarUrl = '';

    if (credential) {
      if (googleClient && GOOGLE_CLIENT_ID) {
        try {
          const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: GOOGLE_CLIENT_ID,
          });
          const payload = ticket.getPayload();
          email = payload?.email || '';
          username = payload?.name || payload?.email?.split('@')[0] || 'User';
          googleId = payload?.sub || '';
          avatarUrl = payload?.picture || '';
        } catch (verifyErr) {
          console.warn('googleClient verifyIdToken fallback:', verifyErr.message);
        }
      }

      if (!email && typeof credential === 'string' && credential.includes('.')) {
        try {
          const base64Url = credential.split('.')[1];
          const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
          const jsonPayload = decodeURIComponent(
            Buffer.from(base64, 'base64')
              .toString()
              .split('')
              .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
              .join('')
          );
          const payload = JSON.parse(jsonPayload);
          email = payload?.email || '';
          username = payload?.name || payload?.email?.split('@')[0] || 'Google User';
          googleId = payload?.sub || '';
          avatarUrl = payload?.picture || '';
        } catch (e) {
          console.error('Credential decode error:', e);
        }
      }
    } else if (googleUser) {
      email = googleUser.email;
      username = googleUser.name || googleUser.username || email.split('@')[0];
      googleId = googleUser.id || googleUser.sub || 'google_' + Date.now();
      avatarUrl = googleUser.picture || googleUser.avatarUrl || '';
    } else {
      return res.status(400).json({ success: false, message: 'Invalid Google authentication payload.' });
    }

    if (!email) {
      return res.status(400).json({ success: false, message: 'Google account email not found.' });
    }

    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdmin = adminEmails.includes(email.toLowerCase());

    let user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      user = new User({
        email: email.toLowerCase(),
        username,
        googleId,
        avatarUrl,
        role: isAdmin ? 'admin' : 'user',
        isAdmin,
      });
      await user.save();

      // Trigger Admin Notification for New Google Signup
      notifyAdmin({
        type: 'NEW_USER_SIGNUP',
        title: '🎉 New Google Signup',
        message: `User ${user.username} (${user.email}) signed up via Google!`,
        details: {
          userId: user._id,
          username: user.username,
          email: user.email,
          provider: 'Google One-Tap / OAuth',
        },
      }).catch((err) => console.error('Admin google signup notify error:', err));
    } else {

      if (avatarUrl && !user.avatarUrl) user.avatarUrl = avatarUrl;
      if (googleId && !user.googleId) user.googleId = googleId;
      if (isAdmin && user.role !== 'admin') {
        user.role = 'admin';
        user.isAdmin = true;
      }
      await user.save();
    }

    const token = jwt.sign({ id: user._id, email: user.email, username: user.username, role: user.role }, JWT_SECRET, {
      expiresIn: '7d',
    });

    res.json({
      success: true,
      message: 'Google Login successful!',
      token,
      user: {
        id: user._id,
        email: user.email,
        username: user.username,
        avatarUrl: user.avatarUrl,
        role: user.role,
        isAdmin: user.isAdmin || user.role === 'admin',
      },
    });
  } catch (err) {
    console.error('Google Sign In error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Current User Details
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-passwordHash');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdmin = user.role === 'admin' || user.isAdmin === true || adminEmails.includes(user.email.toLowerCase());

    res.json({
      success: true,
      user: {
        ...user.toObject(),
        role: isAdmin ? 'admin' : 'user',
        isAdmin,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- TEMPLATES ROUTES ---------------- //

app.get('/api/templates', async (req, res) => {
  try {
    const templates = await WebSample.find({}).sort({ priority: -1, _id: -1 }).lean();
    const sanitizedTemplates = templates.map((t) => {
      let webUrl = t.webUrl || '';
      if (!webUrl || webUrl.includes('localhost') || webUrl.includes('127.0.0.1')) {
        webUrl = 'https://all-sub-websites.onrender.com/wish';
      }

      let imgUrlStr = '';
      if (typeof t.imageUrl === 'string' && t.imageUrl.trim()) {
        imgUrlStr = t.imageUrl.trim();
      } else if (t.imageUrl && typeof t.imageUrl === 'object') {
        imgUrlStr = t.imageUrl.url || t.imageUrl.secure_url || t.imageUrl.path || '';
      }
      if (!imgUrlStr && typeof t.image === 'string' && t.image.trim()) {
        imgUrlStr = t.image.trim();
      }

      const finalImgUrl = imgUrlStr || 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=800';
      const imageUrlObj = {
        url: finalImgUrl,
        filename: (t.imageUrl && typeof t.imageUrl === 'object' && t.imageUrl.filename) || '',
      };

      return {
        ...t,
        webUrl,
        imageUrl: imageUrlObj,
        image: finalImgUrl,
      };
    });
    res.json({ success: true, templates: sanitizedTemplates });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/templates/:id', async (req, res) => {
  try {
    const template = await WebSample.findById(req.params.id).lean();
    if (!template) return res.status(404).json({ success: false, message: 'Template not found' });
    let webUrl = template.webUrl || '';
    if (!webUrl || webUrl.includes('localhost') || webUrl.includes('127.0.0.1')) {
      webUrl = 'https://all-sub-websites.onrender.com/wish';
    }

    let imgUrlStr = '';
    if (typeof template.imageUrl === 'string' && template.imageUrl.trim()) {
      imgUrlStr = template.imageUrl.trim();
    } else if (template.imageUrl && typeof template.imageUrl === 'object') {
      imgUrlStr = template.imageUrl.url || template.imageUrl.secure_url || '';
    }
    if (!imgUrlStr && typeof template.image === 'string' && template.image.trim()) {
      imgUrlStr = template.image.trim();
    }

    const imageUrlObj = {
      url: imgUrlStr || 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=800',
      filename: (template.imageUrl && typeof template.imageUrl === 'object' && template.imageUrl.filename) || '',
    };

    res.json({ success: true, template: { ...template, webUrl, imageUrl: imageUrlObj } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- RAZORPAY STANDARD WEB CHECKOUT ROUTES ---------------- //

// Fetch Public Razorpay Key ID (For Frontend Checkout Modal)
app.get('/api/razorpay/key', (req, res) => {
  const keyId = RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID || '';
  res.json({ success: true, key_id: keyId });
});

// Step 1: Create Razorpay Order (POST /api/create-order)
const handleCreateRazorpayOrder = async (req, res) => {
  try {
    const { amount, currency = 'INR', receipt, notes = {} } = req.body;

    if (amount === undefined || amount === null || Number.isNaN(Number(amount))) {
      return res.status(400).json({
        success: false,
        message: 'Valid amount in paise is required.',
      });
    }

    const numericAmount = Math.round(Number(amount));

    // Validate minimum amount: >= 100 paise (₹1)
    if (numericAmount < 100) {
      return res.status(400).json({
        success: false,
        message: 'Amount must be at least 100 paise (₹1).',
      });
    }

    const keyId = RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID;
    const keySecret = RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET;

    if (!keyId || !keySecret) {
      return res.status(500).json({
        success: false,
        message: 'Razorpay credentials not configured on server.',
      });
    }

    const rzp = razorpay || new Razorpay({ key_id: keyId, key_secret: keySecret });

    // Sanitize notes for Razorpay (must be pure ASCII without emojis, max 255 chars per value)
    const sanitizedNotes = {};
    if (notes && typeof notes === 'object') {
      for (const [k, v] of Object.entries(notes)) {
        if (v !== undefined && v !== null) {
          const cleanKey = String(k).replace(/[^\x00-\x7F]/g, '').trim().substring(0, 40);
          const cleanVal = String(v).replace(/[^\x00-\x7F]/g, '').trim().substring(0, 255);
          if (cleanKey) sanitizedNotes[cleanKey] = cleanVal;
        }
      }
    }
    sanitizedNotes.userId = req.user ? String(req.user.id) : 'guest';

    const options = {
      amount: numericAmount,
      currency: (currency || 'INR').toUpperCase(),
      receipt: receipt || `rcpt_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      notes: sanitizedNotes,
    };

    const order = await rzp.orders.create(options);

    return res.status(200).json({
      success: true,
      order_id: order.id,
      id: order.id,
      amount: order.amount,
      currency: order.currency,
      receipt: order.receipt,
      key_id: keyId,
    });
  } catch (err) {
    console.error('Razorpay Create Order Error:', err);
    if (
      err.statusCode === 401 ||
      (err.error && err.error.code === 'BAD_REQUEST_ERROR' && err.error?.description?.toLowerCase().includes('auth'))
    ) {
      return res.status(401).json({
        success: false,
        message: 'Razorpay authentication failed. Please verify API key and secret.',
      });
    }
    return res.status(500).json({
      success: false,
      message: err.error?.description || err.message || 'Failed to create Razorpay order.',
    });
  }
};

app.post('/api/create-order', optionalAuth, handleCreateRazorpayOrder);
app.post('/api/razorpay/create-order', optionalAuth, handleCreateRazorpayOrder);

// Step 3: Verify Razorpay Payment Signature (POST /api/verify-payment)
const handleVerifyRazorpayPayment = async (req, res) => {
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
      orderId, // optional link to internal VishLink purchaseId / database record
    } = req.body;

    // Validate presence of all 3 required fields
    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({
        success: false,
        message: 'Missing required Razorpay fields: razorpay_order_id, razorpay_payment_id, and razorpay_signature are all required.',
      });
    }

    const keySecret = RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) {
      return res.status(500).json({
        success: false,
        message: 'Razorpay key secret is not configured on server.',
      });
    }

    // Algorithm: HMAC-SHA256(order_id + "|" + payment_id, KEY_SECRET)
    const bodyPayload = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac('sha256', keySecret)
      .update(bodyPayload)
      .digest('hex');

    let isMatch = false;
    try {
      isMatch = crypto.timingSafeEqual(
        Buffer.from(expectedSignature, 'utf8'),
        Buffer.from(razorpay_signature, 'utf8')
      );
    } catch {
      isMatch = expectedSignature === razorpay_signature;
    }

    if (!isMatch) {
      return res.status(400).json({
        success: false,
        message: 'Payment verification failed: Signature mismatch.',
      });
    }

    // Mark as paid & live if orderId was provided
    if (orderId) {
      const updatePayload = {
        isLive: true,
        purchaseMode: 'razorpay',
        paidCredits: 1,
        razorpayPaymentId: razorpay_payment_id,
        razorpayOrderId: razorpay_order_id,
        razorpaySignature: razorpay_signature,
      };

      await PurchasedWeb.findOneAndUpdate(
        { $or: [{ purchaseId: orderId }, { _id: mongoose.Types.ObjectId.isValid(orderId) ? orderId : null }] },
        { $set: updatePayload }
      );
      await PermanentPurchasedWeb.findOneAndUpdate(
        { $or: [{ purchaseId: orderId }, { _id: mongoose.Types.ObjectId.isValid(orderId) ? orderId : null }] },
        { $set: updatePayload }
      );
    }

    return res.status(200).json({
      success: true,
      message: 'Payment verified successfully.',
      razorpay_payment_id,
      razorpay_order_id,
    });
  } catch (err) {
    console.error('Razorpay Payment Verification Error:', err);
    return res.status(500).json({
      success: false,
      message: err.message || 'Error occurred while verifying payment signature.',
    });
  }
};

app.post('/api/verify-payment', optionalAuth, handleVerifyRazorpayPayment);
app.post('/api/razorpay/verify-payment', optionalAuth, handleVerifyRazorpayPayment);

// ---------------- ORDERS & PURCHASE ROUTES ---------------- //

// Submit Purchase Order
app.post(
  '/api/orders',
  optionalAuth,
  upload.fields([
    { name: 'images', maxCount: 5 },
    { name: 'paymentProof', maxCount: 1 },
  ]),
  async (req, res) => {
    try {
      const {
        templateId,
        webName,
        senderName,
        receiverName,
        specialMessage,
        musicTrack,
        themeColor,
        isTemporary,
        totalPrice,
        purchaseMode = 'upi',
        razorpayOrderId,
        razorpayPaymentId,
        razorpaySignature,
      } = req.body;

      if (!senderName || !senderName.trim()) {
        return res.status(400).json({ success: false, message: 'Your name (Sender) is required.' });
      }

      if (!receiverName || !receiverName.trim()) {
        return res.status(400).json({ success: false, message: "Recipient's name is required." });
      }

      if (!specialMessage || !specialMessage.trim()) {
        return res.status(400).json({ success: false, message: 'Wish message is required.' });
      }

      // Find template in primary database
      let selectedWeb = null;
      if (templateId && mongoose.Types.ObjectId.isValid(templateId)) {
        selectedWeb = await WebSample.findById(templateId).lean();
      }

      const requiredPhotos = selectedWeb ? selectedWeb.imageNeeded : 5;
      const isTemp = isTemporary !== 'false';

      // Check photo validation
      const uploadedFilesCount = req.files?.images ? req.files.images.length : 0;
      if (requiredPhotos > 0 && uploadedFilesCount < requiredPhotos) {
        return res.status(400).json({
          success: false,
          message: `This template requires exactly ${requiredPhotos} photo(s).`,
        });
      }

      // Check Payment Proof screenshot for paid manual UPI orders
      const numPrice = Number(totalPrice) || 0;
      if (numPrice > 0 && purchaseMode === 'upi') {
        const hasPaymentProof = req.files && req.files.paymentProof && req.files.paymentProof[0];
        if (!hasPaymentProof) {
          return res.status(400).json({
            success: false,
            message: 'Payment screenshot is required for paid orders. Please upload your payment screenshot.',
          });
        }
      }

      // Check User
      let authorUser = null;
      if (req.user) {
        authorUser = await User.findById(req.user.id);
      }

      // Upload Images to Cloudinary
      const uploadedImageObjs = [];
      if (req.files && req.files.images) {
        for (const file of req.files.images) {
          const b64 = Buffer.from(file.buffer).toString('base64');
          const dataURI = `data:${file.mimetype};base64,${b64}`;
          const cloudRes = await cloudinary.uploader.upload(dataURI, {
            folder: 'vishlink_wishes',
          });
          uploadedImageObjs.push({
            url: cloudRes.secure_url,
            filename: cloudRes.public_id,
          });
        }
      }

      // Upload Payment Proof if present
      let paymentProofObj = null;
      if (req.files && req.files.paymentProof && req.files.paymentProof[0]) {
        const file = req.files.paymentProof[0];
        const b64 = Buffer.from(file.buffer).toString('base64');
        const dataURI = `data:${file.mimetype};base64,${b64}`;
        const cloudRes = await cloudinary.uploader.upload(dataURI, {
          folder: 'vishlink_payments',
        });
        paymentProofObj = {
          url: cloudRes.secure_url,
          filename: cloudRes.public_id,
        };
      }

      // Link Generation matching reference project (Sanitize any localhost values in MongoDB):
      const purchaseId = `VL-${Math.floor(100000 + Math.random() * 900000)}`;
      
      const rawTemplateUrl = selectedWeb ? selectedWeb.webUrl : '';
      let baseWebUrl = 'https://all-sub-websites.onrender.com/wish';

      if (rawTemplateUrl && typeof rawTemplateUrl === 'string') {
        const trimmed = rawTemplateUrl.trim().replace(/\/+$/, '');
        if (trimmed && !trimmed.includes('localhost') && !trimmed.includes('127.0.0.1')) {
          baseWebUrl = trimmed;
        }
      }

      let generatedWishingUrl = '';
      if (isTemp) {
        generatedWishingUrl = `${baseWebUrl}/${purchaseId}`;
      } else {
        generatedWishingUrl = `${baseWebUrl}/tulipParisBMW/${purchaseId}`;
      }

      let defaultTemplatePrice = isTemp ? 199 : 399;
      if (selectedWeb) {
        const rawPrice = isTemp ? selectedWeb.priceForTemporary : selectedWeb.priceForPermanent;
        if (rawPrice !== undefined && rawPrice !== null && !Number.isNaN(Number(rawPrice))) {
          defaultTemplatePrice = Math.max(0, Number(rawPrice));
        }
      }

      let costAmount = defaultTemplatePrice;
      if (totalPrice !== undefined && totalPrice !== null && String(totalPrice).trim() !== '') {
        const parsedPrice = Number(totalPrice);
        if (!Number.isNaN(parsedPrice)) {
          costAmount = Math.max(0, parsedPrice);
        }
      }

      const isFreeLink = costAmount === 0;
      const isRazorpayVerified = purchaseMode === 'razorpay' && Boolean(razorpayPaymentId);
      // Free links or verified Razorpay orders are instantly live!
      const isLiveStatus = isFreeLink || isRazorpayVerified;

      const orderDataPayload = {
        purchaseId,
        webUrl: generatedWishingUrl,
        webName: webName || selectedWeb?.webName || 'Wish Surprise Website',
        sender: senderName.trim(),
        receiver: receiverName.trim(),
        price: costAmount,
        purchaseMode: isRazorpayVerified ? 'razorpay' : (purchaseMode || 'upi'),
        paidCredits: isRazorpayVerified ? 1 : 0,
        razorpayPaymentId: razorpayPaymentId || '',
        razorpayOrderId: razorpayOrderId || '',
        razorpaySignature: razorpaySignature || '',
        images: uploadedImageObjs,
        paymentProofUrl: paymentProofObj,
        specialMsg: [specialMessage.trim()],
        musicTrack: musicTrack || 'Happy Birthday Remix',
        themeColor: themeColor || 'Rose Pink',
        author: authorUser ? authorUser._id : null,
        isTemporary: isTemp,
        isLive: isLiveStatus,
        adminInteracted: false,
        adminInterected: false,
        expiresAt: isTemp ? new Date(Date.now() + 180 * 24 * 60 * 60 * 1000) : null,
      };

      // SAVE IN PERMANENT DATABASE IF NOT TEMPORARY (MATCHING REFERENCE PROJECT!)
      let newOrder;
      if (isTemp) {
        newOrder = new PurchasedWeb(orderDataPayload);
        await newOrder.save();
      } else {
        newOrder = new PermanentPurchasedWeb(orderDataPayload);
        await newOrder.save();
      }

      // Trigger Free Admin Notification for New Template Sale / Purchase
      notifyAdmin({
        type: 'TEMPLATE_SALE',
        title: isTemp ? '🛒 [NewVL] Temp Link Created' : '🛒 [NewVL] Perm Link Created',
        message: `Template "${newOrder.webName}" created for ₹${newOrder.price} by ${newOrder.sender}!`,
        link: isTemp ? '/requests' : '/requests/permanent',
        details: {
          source: 'NewVL',
          orderId: newOrder.purchaseId,
          templateName: newOrder.webName,
          price: newOrder.price,
          sender: newOrder.sender,
          receiver: newOrder.receiver,
          isTemporary: isTemp,
          buyerEmail: authorUser ? authorUser.email : 'Guest / Direct',
        },
      }).catch((err) => console.error('Admin template sale notify error:', err));


      if (authorUser) {
        try {
          await User.findByIdAndUpdate(authorUser._id, {
            $push: {
              webCollection: {
                purchasedId: newOrder._id,
                webName: newOrder.webName,
                dateOfBuy: newOrder.date || new Date(),
                receiver: newOrder.receiver,
                price: newOrder.price,
                purchaseMode: 'upi',
                paidCredits: 0,
                expiresAt: newOrder.expiresAt,
                paymentProofUrl: paymentProofObj,
                permanentLink: !isTemp && isLiveStatus ? newOrder.webUrl : '',
              },
            },
          });
        } catch (pushErr) {
          console.log('webCollection push error:', pushErr.message);
        }
      }

      res.json({
        success: true,
        message: isLiveStatus ? 'Wish Link created successfully!' : 'Wish Link submitted! Awaiting Admin Approval & Payment Verification.',
        order: {
          id: newOrder.purchaseId,
          wishingSlug: purchaseId,
          wishingUrl: newOrder.webUrl,
          templateName: newOrder.webName,
          webName: newOrder.webName,
          senderName: newOrder.sender,
          receiverName: newOrder.receiver,
          specialMessage: newOrder.specialMsg[0],
          uploadedImages: newOrder.images.map((img) => img.url),
          themeColor: newOrder.themeColor,
          musicTrack: newOrder.musicTrack,
          totalPrice: newOrder.price,
          purchaseDate: new Date(newOrder.date).toLocaleDateString(),
          status: isLiveStatus ? 'Active & Ready' : 'Pending Admin Approval',
        },
      });
    } catch (err) {
      console.error('Order creation error:', err);
      res.status(500).json({ success: false, message: err.message });
    }
  }
);

// My Orders List (Active Wish Links + Complete Order History from webCollection)
app.get('/api/orders/my-orders', authenticateToken, async (req, res) => {
  try {
    const tempOrders = await PurchasedWeb.find({ author: req.user.id }).sort({ date: -1 }).lean();
    const permOrders = await PermanentPurchasedWeb.find({ author: req.user.id }).sort({ date: -1 }).lean();
    const currentUser = await User.findById(req.user.id).select('webCollection').lean();

    const now = new Date();

    const formatOrderDoc = (o) => {
      const isExpired = o.expiresAt ? new Date(o.expiresAt) <= now : false;
      const isLive = Boolean(o.isLive) && !isExpired;

      return {
        _id: String(o._id || ''),
        id: o.purchaseId || String(o._id),
        purchaseId: o.purchaseId || String(o._id),
        wishingSlug: o.purchaseId || String(o._id),
        wishingUrl: o.webUrl || '',
        templateName: o.webName || 'Wishing Template',
        webName: o.webName || 'Wishing Template',
        senderName: o.sender || '',
        receiverName: o.receiver || '',
        specialMessage: o.specialMsg && o.specialMsg[0] ? o.specialMsg[0] : '',
        uploadedImages: (o.images || []).map((img) => img.url),
        themeColor: o.themeColor || 'Rose Pink',
        totalPrice: Number(o.price) || 0,
        rawDate: new Date(o.date || o.createdAt || Date.now()).getTime(),
        purchaseDate: new Date(o.date || o.createdAt || Date.now()).toLocaleDateString(),
        status: isExpired ? 'Expired' : isLive ? 'Active & Ready' : 'Processing',
        isLive,
        isExpired,
        musicTrack: o.musicTrack || 'Happy Birthday Remix',
        isTemporary: o.isTemporary !== false,
        isFakePaymentProof: false,
      };
    };

    const dbOrdersList = [...tempOrders, ...permOrders].map(formatOrderDoc);

    const dbPurchaseIds = new Set();
    dbOrdersList.forEach((o) => {
      if (o._id) dbPurchaseIds.add(o._id);
      if (o.purchaseId) dbPurchaseIds.add(o.purchaseId);
    });

    const webColl = Array.isArray(currentUser?.webCollection) ? currentUser.webCollection : [];
    const legacyWebCollOrders = webColl
      .filter((item) => {
        const pId = String(item.purchasedId || item._id || '');
        return pId && !dbPurchaseIds.has(pId);
      })
      .map((item) => {
        const isLive = Boolean(item.permanentLink) && !item.isFakePaymentProof;
        return {
          _id: String(item.purchasedId || item._id || ''),
          id: item.purchasedId ? String(item.purchasedId) : String(item._id),
          purchaseId: item.purchasedId ? String(item.purchasedId) : String(item._id),
          wishingSlug: item.purchasedId ? String(item.purchasedId) : String(item._id),
          wishingUrl: item.permanentLink || '',
          templateName: item.webName || 'Wish Link Webpage',
          webName: item.webName || 'Wish Link Webpage',
          senderName: '',
          receiverName: item.receiver || '',
          specialMessage: '',
          uploadedImages: [],
          totalPrice: Number(item.price) || 0,
          rawDate: new Date(item.dateOfBuy || item.adminActionAt || Date.now()).getTime(),
          purchaseDate: new Date(item.dateOfBuy || item.adminActionAt || Date.now()).toLocaleDateString(),
          status: item.isFakePaymentProof ? 'Fake Payment Rejected' : item.permanentLink ? 'Active & Live' : 'Order Recorded',
          isLive,
          isFakePaymentProof: Boolean(item.isFakePaymentProof),
          adminFakePaymentNote: item.adminFakePaymentNote || '',
          isTemporary: true,
        };
      });

    const allHistoryCombined = [...dbOrdersList, ...legacyWebCollOrders].sort((a, b) => b.rawDate - a.rawDate);

    // Active links MUST strictly be currently live, non-expired, and non-rejected links!
    const activeLinksOnly = allHistoryCombined.filter(
      (o) => Boolean(o.isLive) && !o.isFakePaymentProof && !o.isExpired && Boolean(o.wishingUrl)
    );

    res.json({
      success: true,
      orders: activeLinksOnly,
      activeLinks: activeLinksOnly,
      historyLinks: allHistoryCombined,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Find Order by ID or Slug
// Update Purchased Wish Link Details (User or Admin)
app.put('/api/orders/:id/update', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { senderName, receiverName, specialMessage, themeColor, musicTrack } = req.body;

    let order = await PurchasedWeb.findOne({
      $or: [{ _id: mongoose.Types.ObjectId.isValid(id) ? id : null }, { purchaseId: id }],
    });

    if (!order) {
      order = await PermanentPurchasedWeb.findOne({
        $or: [{ _id: mongoose.Types.ObjectId.isValid(id) ? id : null }, { purchaseId: id }],
      });
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'Wish Link Order not found.' });
    }

    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdmin = req.user.role === 'admin' || adminEmails.includes((req.user.email || '').toLowerCase());
    
    if (order.author && order.author.toString() !== req.user.id && !isAdmin) {
      return res.status(403).json({ success: false, message: 'You are not authorized to edit this wish link.' });
    }

    if (senderName && senderName.trim()) order.sender = senderName.trim();
    if (receiverName && receiverName.trim()) order.receiver = receiverName.trim();
    if (specialMessage && specialMessage.trim()) order.specialMsg = [specialMessage.trim()];
    if (themeColor && themeColor.trim()) order.themeColor = themeColor.trim();
    if (musicTrack && musicTrack.trim()) order.musicTrack = musicTrack.trim();

    await order.save();

    if (req.user && req.user.id) {
      try {
        await User.updateOne(
          { _id: req.user.id, 'webCollection.purchasedId': order._id },
          {
            $set: {
              'webCollection.$.receiver': order.receiver,
            },
          }
        );
      } catch (uErr) {
        console.log('webCollection update error:', uErr.message);
      }
    }

    res.json({
      success: true,
      message: 'Wish Link details updated successfully in database!',
      order: {
        id: order.purchaseId || String(order._id),
        wishingSlug: order.purchaseId || String(order._id),
        wishingUrl: order.webUrl,
        templateName: order.webName,
        webName: order.webName,
        senderName: order.sender,
        receiverName: order.receiver,
        specialMessage: order.specialMsg ? order.specialMsg[0] : '',
        uploadedImages: (order.images || []).map((img) => (typeof img === 'string' ? img : img.url)),
        themeColor: order.themeColor,
        totalPrice: order.price,
        purchaseDate: new Date(order.date || Date.now()).toLocaleDateString(),
        status: order.isLive ? 'Active & Ready' : 'Processing',
        musicTrack: order.musicTrack,
        isTemporary: order.isTemporary,
      },
    });
  } catch (err) {
    console.error('Order update error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Find Order by ID or Slug

app.get('/api/orders/find', async (req, res) => {
  try {
    const { query } = req.query;
    if (!query) return res.status(400).json({ success: false, message: 'Please enter Order ID or Link Slug' });

    let order = await PurchasedWeb.findOne({
      $or: [{ purchaseId: String(query).trim() }, { webUrl: { $regex: String(query).trim(), $options: 'i' } }],
    }).lean();

    if (!order) {
      order = await PermanentPurchasedWeb.findOne({
        $or: [{ purchaseId: String(query).trim() }, { webUrl: { $regex: String(query).trim(), $options: 'i' } }],
      }).lean();
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'No wish link or order found matching query.' });
    }

    res.json({
      success: true,
      order: {
        id: order.purchaseId,
        wishingSlug: order.purchaseId,
        wishingUrl: order.webUrl,
        templateName: order.webName || 'Wishing Template',
        webName: order.webName || 'Wishing Template',
        senderName: order.sender,
        receiverName: order.receiver,
        specialMessage: order.specialMsg ? order.specialMsg[0] : '',
        uploadedImages: (order.images || []).map((img) => img.url),
        themeColor: order.themeColor,
        totalPrice: order.price,
        purchaseDate: new Date(order.date).toLocaleDateString(),
        status: order.isLive ? 'Active & Ready' : 'Processing',
        musicTrack: order.musicTrack,
        isTemporary: order.isTemporary,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- ADMIN ONLY ENDPOINTS ---------------- //

app.get('/api/admin/orders', authenticateToken, adminOnly, async (req, res) => {
  try {
    const tempOrders = await PurchasedWeb.find({}).sort({ date: -1 }).lean();
    const permOrders = await PermanentPurchasedWeb.find({}).sort({ date: -1 }).lean();

    const formattedTemp = tempOrders.map((o) => ({ ...o, dbType: 'Temporary (Primary)' }));
    const formattedPerm = permOrders.map((o) => ({ ...o, dbType: 'Permanent DB' }));

    const allOrders = [...formattedTemp, ...formattedPerm].sort(
      (a, b) => new Date(b.date) - new Date(a.date)
    );

    const templatesCount = await WebSample.countDocuments({});
    const usersCount = await User.countDocuments({});
    const errorsCount = await ErrorLog.countDocuments({});
    const unresolvedErrorsCount = await ErrorLog.countDocuments({ resolved: false });

    const pendingOrdersCount = allOrders.filter(
      (o) => o.isLive === false || o.isLive === 'false' || (o.price > 0 && o.isLive !== true)
    ).length;

    res.json({
      success: true,
      stats: {
        totalOrders: allOrders.length,
        tempOrdersCount: tempOrders.length,
        permOrdersCount: permOrders.length,
        pendingOrdersCount,
        templatesCount,
        usersCount,
        errorsCount,
        unresolvedErrorsCount,
      },
      orders: allOrders,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin Users List (Paginated 20 per batch + Search)
app.get('/api/admin/users', authenticateToken, adminOnly, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.max(1, parseInt(req.query.limit) || 20);
    const search = req.query.search ? req.query.search.trim() : '';

    let filter = {};
    if (search) {
      filter = {
        $or: [
          { username: { $regex: search, $options: 'i' } },
          { email: { $regex: search, $options: 'i' } },
        ],
      };
    }

    const totalUsers = await User.countDocuments(filter);
    const totalPages = Math.ceil(totalUsers / limit) || 1;
    const skip = (page - 1) * limit;

    const users = await User.find(filter)
      .select('-passwordHash')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const formattedUsers = await Promise.all(
      users.map(async (u) => {
        const tempCount = await PurchasedWeb.countDocuments({ author: u._id });
        const permCount = await PermanentPurchasedWeb.countDocuments({ author: u._id });
        const errorCount = await ErrorLog.countDocuments({
          $or: [{ user: u._id }, ...(u.email ? [{ email: u.email.toLowerCase() }] : [])],
        });
        return {
          ...u,
          totalLinksCount: tempCount + permCount,
          errorCount,
        };
      })
    );

    res.json({
      success: true,
      users: formattedUsers,
      page,
      limit,
      totalUsers,
      totalPages,
      hasMore: page < totalPages,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin User Full Profile (User details + Orders + Error Logs + Admin Chat Thread)
app.get('/api/admin/users/:id/profile', authenticateToken, adminOnly, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid user ID format.' });
    }
    const user = await User.findById(req.params.id).select('-passwordHash').lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const [tempOrders, permOrders, userErrors, existingChat] = await Promise.all([
      PurchasedWeb.find({ author: user._id }).sort({ date: -1 }).lean(),
      PermanentPurchasedWeb.find({ author: user._id }).sort({ date: -1 }).lean(),
      ErrorLog.find({
        $or: [{ user: user._id }, ...(user.email ? [{ email: user.email.toLowerCase() }] : [])],
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      Chat.findOne({ user: user._id, chatMode: 'admin' }).lean(),
    ]);

    const combinedOrders = [
      ...tempOrders.map((o) => ({ ...o, dbType: 'Temporary' })),
      ...permOrders.map((o) => ({ ...o, dbType: 'Permanent' })),
    ].sort((a, b) => new Date(b.date || b.createdAt || 0) - new Date(a.date || a.createdAt || 0));

    res.json({
      success: true,
      user: {
        ...user,
        totalLinksCount: combinedOrders.length,
        errorCount: userErrors.length,
      },
      orders: combinedOrders,
      errors: userErrors,
      chat: existingChat || null,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin User Role Toggle
app.post('/api/admin/users/:id/toggle-admin', authenticateToken, adminOnly, async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id);
    if (!targetUser) return res.status(404).json({ success: false, message: 'User not found' });

    targetUser.role = targetUser.role === 'admin' ? 'user' : 'admin';
    targetUser.isAdmin = targetUser.role === 'admin';
    await targetUser.save();

    res.json({ success: true, message: `User role updated to ${targetUser.role}`, user: targetUser });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Delete User Account
app.delete('/api/admin/users/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    await User.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'User account deleted successfully' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Create Template
app.post('/api/admin/templates', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { webName, webUrl, description, priceForTemporary, priceForPermanent, imageNeeded, priority, tags, imageUrl } = req.body;

    if (!webName || !webUrl) {
      return res.status(400).json({ success: false, message: 'Web Name and Web URL are required.' });
    }

    const newTemplate = new WebSample({
      webName: webName.trim(),
      webUrl: webUrl.trim(),
      description: description ? description.trim() : 'Interactive wishing template',
      priceForTemporary: typeof priceForTemporary === 'number' ? priceForTemporary : Number(priceForTemporary) || 0,
      priceForPermanent: typeof priceForPermanent === 'number' ? priceForPermanent : Number(priceForPermanent) || 399,
      imageNeeded: typeof imageNeeded === 'number' ? imageNeeded : 5,
      priority: Number(priority) || 10,
      tags: Array.isArray(tags) ? tags : ['birthday', 'all'],
      imageUrl: { url: imageUrl || 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=800' },
      isLive: true,
    });

    await newTemplate.save();
    res.json({ success: true, message: 'New template added successfully!', template: newTemplate });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Helper to find template by ObjectId or String ID
const findTemplateSafely = async (id) => {
  if (mongoose.Types.ObjectId.isValid(id)) {
    const found = await WebSample.findById(id);
    if (found) return found;
  }
  return await WebSample.findOne({ webName: new RegExp(id, 'i') });
};

// Edit Template (PUT)
app.put('/api/admin/templates/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { webName, webUrl, description, priceForTemporary, priceForPermanent, imageNeeded, priority, tags, imageUrl } = req.body;

    const template = await findTemplateSafely(req.params.id);
    if (!template) return res.status(404).json({ success: false, message: 'Template not found' });

    if (webName) template.webName = webName.trim();
    if (webUrl) template.webUrl = webUrl.trim();
    if (description !== undefined) template.description = description.trim();
    if (priceForTemporary !== undefined) template.priceForTemporary = Number(priceForTemporary);
    if (priceForPermanent !== undefined) template.priceForPermanent = Number(priceForPermanent);
    if (imageNeeded !== undefined) template.imageNeeded = Number(imageNeeded);
    if (priority !== undefined) template.priority = Number(priority);
    if (Array.isArray(tags)) template.tags = tags;
    if (imageUrl) template.imageUrl = { url: imageUrl.trim() };

    await template.save();
    res.json({ success: true, message: 'Template updated successfully!', template });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Edit Template (POST fallback for legacy forms)
app.post('/api/admin/templates/:id/edit', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { webName, webUrl, description, priceForTemporary, priceForPermanent, imageNeeded, priority, tags, imageUrl } = req.body;

    const template = await findTemplateSafely(req.params.id);
    if (!template) return res.status(404).json({ success: false, message: 'Template not found' });

    if (webName) template.webName = webName.trim();
    if (webUrl) template.webUrl = webUrl.trim();
    if (description !== undefined) template.description = description.trim();
    if (priceForTemporary !== undefined) template.priceForTemporary = Number(priceForTemporary);
    if (priceForPermanent !== undefined) template.priceForPermanent = Number(priceForPermanent);
    if (imageNeeded !== undefined) template.imageNeeded = Number(imageNeeded);
    if (priority !== undefined) template.priority = Number(priority);
    if (Array.isArray(tags)) template.tags = tags;
    if (imageUrl) template.imageUrl = { url: imageUrl.trim() };

    await template.save();
    res.json({ success: true, message: 'Template updated successfully!', template });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/templates/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    await WebSample.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Template deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

function buildOrderLookupFilter(rawId) {
  const cleanId = String(rawId || '').trim();
  const conditions = [
    { purchaseId: cleanId },
    { id: cleanId },
    { wishingSlug: cleanId },
  ];
  if (mongoose.Types.ObjectId.isValid(cleanId)) {
    conditions.unshift({ _id: new mongoose.Types.ObjectId(cleanId) });
  }
  return { $or: conditions };
}

async function handleAdminApproveOrder(req, res) {
  try {
    const rawId = req.params.id;
    const filter = buildOrderLookupFilter(rawId);
    const action = String(req.body?.action || req.query?.action || '').trim().toLowerCase();

    let order = await PurchasedWeb.findOne(filter);
    if (order) {
      const targetLiveState =
        action === 'accept' ? true : action === 'disable' ? false : !order.isLive;

      const updatedOrder = await PurchasedWeb.findOneAndUpdate(
        filter,
        { $set: { isLive: targetLiveState, adminInteracted: true, adminInterected: true } },
        { new: true }
      );

      if (targetLiveState && order.author) {
        await User.updateOne(
          { _id: order.author, 'webCollection.purchasedId': order._id },
          { $set: { 'webCollection.$.permanentLink': String(order.webUrl || '') } }
        ).catch(() => {});
      }

      if (targetLiveState && order.webName) {
        await WebSample.findOneAndUpdate(
          { webName: order.webName },
          { $inc: { soldOut: 1 } }
        ).catch(() => {});
      }

      return res.json({
        success: true,
        message: targetLiveState
          ? '✓ Request accepted! Wishing link is now live.'
          : 'Wish link has been disabled.',
        isLive: updatedOrder.isLive,
        adminInteracted: updatedOrder.adminInteracted,
      });
    }

    let permOrder = await PermanentPurchasedWeb.findOne(filter);
    if (permOrder) {
      const targetLiveState =
        action === 'accept' ? true : action === 'disable' ? false : !permOrder.isLive;

      const updatedPermOrder = await PermanentPurchasedWeb.findOneAndUpdate(
        filter,
        { $set: { isLive: targetLiveState, adminInteracted: true, adminInterected: true } },
        { new: true }
      );

      if (targetLiveState && permOrder.author) {
        await User.updateOne(
          { _id: permOrder.author, 'webCollection.purchasedId': permOrder._id },
          { $set: { 'webCollection.$.permanentLink': String(permOrder.webUrl || '') } }
        ).catch(() => {});
      }

      if (targetLiveState && permOrder.webName) {
        await WebSample.findOneAndUpdate(
          { webName: permOrder.webName },
          { $inc: { soldOut: 1 } }
        ).catch(() => {});
      }

      return res.json({
        success: true,
        message: targetLiveState
          ? '✓ Permanent request accepted! Wishing link is now live.'
          : 'Permanent wish link has been disabled.',
        isLive: updatedPermOrder.isLive,
        adminInteracted: updatedPermOrder.adminInteracted,
      });
    }

    res.status(404).json({ success: false, message: 'Order request not found.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
}

app.post('/api/admin/orders/:id/approve', authenticateToken, adminOnly, handleAdminApproveOrder);
app.post('/api/admin/orders/:id/accept', authenticateToken, adminOnly, (req, res) => {
  req.body = req.body || {};
  req.body.action = 'accept';
  return handleAdminApproveOrder(req, res);
});
app.get('/api/admin/orders/:id/accept', authenticateToken, adminOnly, (req, res) => {
  req.query = req.query || {};
  req.query.action = 'accept';
  return handleAdminApproveOrder(req, res);
});
app.get('/requests/accept/:id', authenticateToken, adminOnly, (req, res) => {
  req.query = req.query || {};
  req.query.action = 'accept';
  return handleAdminApproveOrder(req, res);
});

app.delete('/api/admin/orders/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    const reason = String(req.query.reason || req.body?.reason || '').trim().toLowerCase();
    const isFakePayment = reason === 'fake-payment' || reason === 'fake_payment';

    const filter = mongoose.Types.ObjectId.isValid(req.params.id)
      ? { $or: [{ purchaseId: req.params.id }, { _id: req.params.id }] }
      : { purchaseId: req.params.id };

    let toDelete = await PurchasedWeb.findOne(filter);
    if (!toDelete) {
      toDelete = await PermanentPurchasedWeb.findOne(filter);
    }

    if (!toDelete) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    if (isFakePayment && toDelete.author) {
      const fakePaymentNote = 'Fake payment proof submitted. Request was rejected by admin.';
      await User.updateOne(
        { _id: toDelete.author },
        {
          $push: {
            webCollection: {
              purchasedId: toDelete._id,
              webName: toDelete.webName || 'Wish Link Webpage',
              receiver: toDelete.receiver || '',
              price: toDelete.price || 0,
              dateOfBuy: toDelete.date || new Date(),
              isFakePaymentProof: true,
              adminFakePaymentNote: fakePaymentNote,
              adminActionAt: new Date(),
              permanentLink: '',
            },
          },
        }
      );
    }

    await PurchasedWeb.findOneAndDelete(filter);
    await PermanentPurchasedWeb.findOneAndDelete(filter);

    res.json({
      success: true,
      message: isFakePayment ? 'Order rejected & marked as Fake Payment Proof.' : 'Order deleted successfully.',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- CHATBOT & LIVE ADMIN SUPPORT ROUTES ---------------- //

// Get User Chat History (Separate Bot vs Admin Room)
app.get('/api/chat/history', optionalAuth, async (req, res) => {
  try {
    const sessionId = req.headers['x-session-id'] || req.query.sessionId || '';
    const requestedMode = req.query.chatMode === 'admin' ? 'admin' : 'bot';
    let userChat = null;

    if (req.user) {
      userChat = await Chat.findOne({ user: req.user.id, chatMode: requestedMode });
      // Fallback: Link guest session chat if user logged in
      if (!userChat && sessionId) {
        userChat = await Chat.findOne({ sessionId, chatMode: requestedMode });
        if (userChat && !userChat.user) {
          userChat.user = req.user.id;
          await userChat.save();
        }
      }
    } else if (sessionId) {
      userChat = await Chat.findOne({ sessionId, chatMode: requestedMode });
    }

    if (!userChat) {
      return res.json({ success: true, messages: [], chatMode: requestedMode });
    }

    res.json({
      success: true,
      messages: userChat.messages || [],
      chatMode: userChat.chatMode || requestedMode,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, messages: [] });
  }
});

// Send Chat Message (Completely Separated Bot vs Admin Mode)
app.post('/api/chat', optionalAuth, async (req, res) => {
  try {
    const { message, conversationHistory, chatMode = 'bot', sessionId: reqSessionId } = req.body;
    if (!message || !message.trim()) {
      return res.status(400).json({ success: false, message: 'Message cannot be empty.' });
    }

    const sessionId = reqSessionId || req.headers['x-session-id'] || `session_${Date.now()}`;
    const mode = chatMode === 'admin' ? 'admin' : 'bot';
    let userChat = null;

    if (req.user) {
      userChat = await Chat.findOne({ user: req.user.id, chatMode: mode });
      if (!userChat && sessionId) {
        userChat = await Chat.findOne({ sessionId, chatMode: mode });
        if (userChat) {
          userChat.user = req.user.id;
        }
      }
      if (!userChat) {
        userChat = new Chat({ user: req.user.id, sessionId, chatMode: mode, messages: [] });
      }
    } else {
      userChat = await Chat.findOne({ sessionId, chatMode: mode });
      if (!userChat) {
        userChat = new Chat({ sessionId, chatMode: mode, messages: [] });
      }
    }

    userChat.chatMode = mode;
    const cleanUserText = message.trim();
    userChat.messages.push({
      sender: req.user ? req.user.id : undefined,
      senderRole: 'user',
      text: cleanUserText,
      status: mode === 'admin' ? 'delivered' : 'read',
    });

    if (mode === 'admin') {
      userChat.lastMessage = `[User]: ${cleanUserText}`;
      userChat.lastMessageAt = new Date();
      userChat.unreadByAdmin = true;
      await userChat.save();

      // Trigger Admin Live Notification
      const userNameStr = req.user ? (req.user.username || req.user.email) : 'Guest Visitor';
      notifyAdmin({
        type: 'LIVE_CHAT_MESSAGE',
        title: 'New Live Support Message',
        message: `${userNameStr}: "${cleanUserText}"`,
        details: { chatId: userChat._id, userId: req.user ? req.user.id : null },
      });

      return res.json({
        success: true,
        reply: 'Your message has been sent to VishLink Admin Support. Replies typically arrive within 5–10 minutes, so feel free to check back or revisit.',
        chatMode: 'admin',
        messages: userChat.messages,
      });
    }

    // AI Bot Mode (Gemini)
    const aiReply = await generateReply(cleanUserText, conversationHistory || []);
    userChat.messages.push({
      senderRole: 'bot',
      text: aiReply,
      status: 'read',
    });
    userChat.lastMessage = aiReply;
    userChat.lastMessageAt = new Date();
    await userChat.save();

    res.json({
      success: true,
      reply: aiReply,
      chatMode: 'bot',
      messages: userChat.messages,
    });
  } catch (err) {
    console.error('Chat error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Get All Customer Chat Threads (Supports filtering by mode)
app.get('/api/admin/chats', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { mode } = req.query;
    let query = { 'messages.0': { $exists: true } };

    if (mode === 'admin') {
      query = {
        'messages.0': { $exists: true },
        $or: [{ chatMode: 'admin' }, { chatMode: { $exists: false } }],
      };
    } else if (mode === 'bot') {
      query = { 'messages.0': { $exists: true }, chatMode: 'bot' };
    }

    const rawChats = await Chat.find(query)
      .populate('user', 'username email avatarUrl role')
      .sort({ lastMessageAt: -1 })
      .lean();

    const chats = rawChats.map((c) => ({
      _id: String(c._id),
      user: c.user || {
        _id: c.sessionId || 'guest',
        username: c.sessionId ? `Guest (${c.sessionId.slice(-6)})` : 'Anonymous Guest',
        email: 'Guest User',
        avatarUrl: '',
      },
      messages: c.messages || [],
      lastMessage: c.lastMessage || '',
      lastMessageAt: c.lastMessageAt || c.updatedAt || new Date(),
      unreadByAdmin: Boolean(c.unreadByAdmin),
      chatMode: c.chatMode || 'admin',
    }));

    res.json({ success: true, chats });
  } catch (err) {
    console.error('Admin fetch chats error:', err);
    res.status(500).json({ success: false, message: err.message, chats: [] });
  }
});

// Admin: Send Reply to User Chat Thread
app.post('/api/admin/chats/:chatId/reply', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { chatId } = req.params;
    const { replyText } = req.body;

    if (!replyText || !replyText.trim()) {
      return res.status(400).json({ success: false, message: 'Reply text is required.' });
    }

    const chatDoc = await Chat.findById(chatId);
    if (!chatDoc) {
      return res.status(404).json({ success: false, message: 'Chat thread not found.' });
    }

    const cleanReply = replyText.trim();
    chatDoc.messages.push({
      sender: req.user.id,
      senderRole: 'admin',
      text: cleanReply,
      status: 'read',
    });

    // Mark previous user messages as read
    chatDoc.messages.forEach((m) => {
      if (m.senderRole === 'user') m.status = 'read';
    });

    chatDoc.lastMessage = `[Admin]: ${cleanReply}`;
    chatDoc.lastMessageAt = new Date();
    chatDoc.unreadByAdmin = false;
    chatDoc.chatMode = 'admin'; // Always ensure thread is in admin mode once admin replies
    await chatDoc.save();

    await chatDoc.populate('user', 'username email avatarUrl role');

    const formattedChat = {
      _id: String(chatDoc._id),
      user: chatDoc.user || {
        _id: chatDoc.sessionId || 'guest',
        username: chatDoc.sessionId ? `Guest (${chatDoc.sessionId.slice(-6)})` : 'Anonymous Guest',
        email: 'Guest User',
        avatarUrl: '',
      },
      messages: chatDoc.messages || [],
      lastMessage: chatDoc.lastMessage || '',
      lastMessageAt: chatDoc.lastMessageAt || new Date(),
      unreadByAdmin: false,
      chatMode: chatDoc.chatMode || 'admin',
    };

    res.json({ success: true, message: 'Reply sent successfully!', chat: formattedChat });
  } catch (err) {
    console.error('Admin send reply error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Start / Open chat thread with specific user
app.post('/api/admin/chats/start', authenticateToken, adminOnly, async (req, res) => {
  try {
    const { userId, initialMessage } = req.body;
    if (!userId) {
      return res.status(400).json({ success: false, message: 'User ID is required.' });
    }

    let chatDoc = await Chat.findOne({ user: userId, chatMode: 'admin' });
    if (!chatDoc) {
      chatDoc = new Chat({
        user: userId,
        chatMode: 'admin',
        messages: [],
        lastMessage: 'Chat opened by Admin',
        lastMessageAt: new Date(),
        unreadByAdmin: false,
      });
    }

    if (initialMessage && initialMessage.trim()) {
      const cleanText = initialMessage.trim();
      chatDoc.messages.push({
        sender: req.user.id,
        senderRole: 'admin',
        text: cleanText,
        status: 'read',
      });
      chatDoc.lastMessage = `[Admin]: ${cleanText}`;
      chatDoc.lastMessageAt = new Date();
    }

    await chatDoc.save();
    await chatDoc.populate('user', 'username email avatarUrl role');

    const formattedChat = {
      _id: String(chatDoc._id),
      user: chatDoc.user || {
        _id: String(userId),
        username: 'User',
        email: '',
      },
      messages: chatDoc.messages || [],
      lastMessage: chatDoc.lastMessage || '',
      lastMessageAt: chatDoc.lastMessageAt || new Date(),
      unreadByAdmin: false,
      chatMode: 'admin',
    };

    res.json({ success: true, chat: formattedChat });
  } catch (err) {
    console.error('Admin start chat error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Delete Chat Thread
app.delete('/api/admin/chats/:chatId', authenticateToken, adminOnly, async (req, res) => {
  try {
    await Chat.findByIdAndDelete(req.params.chatId);
    res.json({ success: true, message: 'Chat thread deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- FEEDBACK & SUGGESTIONS ROUTE ---------------- //

const feedbackSchema = new mongoose.Schema({
  feedbackmsg: { type: String, default: '' },
  suggestion: { type: String, default: '' },
  comment: { type: String, default: '' },
  message: { type: String, default: '' },
  text: { type: String, default: '' },
  content: { type: String, default: '' },
  email: { type: String, default: '' },
  userName: { type: String, default: '' },
  name: { type: String, default: '' },
  rating: { type: Number, default: 5 },
  createdAt: { type: Date, default: Date.now },
  date: { type: Date, default: Date.now },
});
const Feedback = mongoose.model('feedback', feedbackSchema, 'feedbacks');

app.post('/api/feedback', async (req, res) => {
  try {
    const { name, userName, email, rating, suggestion, feedbackmsg, comment, message } = req.body;
    const bodyText = (feedbackmsg || suggestion || comment || message || '').trim();
    if (!bodyText) {
      return res.status(400).json({ success: false, message: 'Feedback message is required.' });
    }

    const cleanName = (name || userName || '').trim() || 'Anonymous User';

    const newFeedback = new Feedback({
      feedbackmsg: bodyText,
      suggestion: bodyText,
      comment: bodyText,
      userName: cleanName,
      name: cleanName,
      email: email?.trim() || '',
      rating: Number(rating) || 5,
    });

    await newFeedback.save();
    res.json({ success: true, message: 'Thank you for your feedback!' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/admin/feedback', authenticateToken, adminOnly, async (req, res) => {
  try {
    let rawFeedbacks = [];
    try {
      rawFeedbacks = await Feedback.find().sort({ date: -1, createdAt: -1 }).limit(100).lean();
    } catch (dbErr) {
      console.error('Feedback DB query error:', dbErr.message);
    }

    const feedbacks = rawFeedbacks.map((f) => {
      const realMessage = f.feedbackmsg || f.suggestion || f.comment || f.message || f.text || f.content || '';
      const realName = f.userName || f.name || (f.email ? f.email.split('@')[0] : 'Anonymous User');

      return {
        _id: String(f._id || Math.random()),
        name: realName,
        email: f.email || 'No email provided',
        rating: Number(f.rating) || 5,
        suggestion: realMessage || 'User feedback submitted',
        feedbackmsg: realMessage,
        createdAt: f.date || f.createdAt || new Date(),
      };
    });

    res.json({ success: true, feedbacks });
  } catch (err) {
    console.error('Admin feedback fetch error:', err);
    res.status(500).json({ success: false, message: err.message, feedbacks: [] });
  }
});

app.delete('/api/admin/feedback/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    await Feedback.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Feedback deleted successfully.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- USER ERROR LOGGING & ADMIN ERROR TRACKER ROUTES ---------------- //

// Log Client/User Error to MongoDB
app.post('/api/errors/log', optionalAuth, async (req, res) => {
  try {
    const {
      errorMessage,
      errorType = 'Frontend Error',
      source = 'frontend',
      statusCode = 0,
      endpoint = '',
      method = '',
      pageUrl = '',
      errorStack = '',
      details = {},
      email = '',
      username = '',
      userId = null,
    } = req.body || {};

    if (!errorMessage || !String(errorMessage).trim()) {
      return res.status(400).json({ success: false, message: 'errorMessage is required.' });
    }

    const saved = await saveErrorLog({
      userId: req.user?.id || userId || null,
      email: req.user?.email || email || '',
      username: req.user?.username || username || '',
      errorMessage,
      errorType,
      source,
      statusCode,
      endpoint,
      method,
      pageUrl,
      errorStack,
      userAgent: req.headers['user-agent'] || '',
      details,
    });

    res.json({ success: true, errorLog: saved });
  } catch (err) {
    console.error('Log error endpoint failed:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Fetch All Error Logs (Searchable + Filterable + Paginated)
app.get('/api/admin/errors', authenticateToken, adminOnly, async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit) || 50));
    const search = req.query.search ? String(req.query.search).trim() : '';
    const status = req.query.status ? String(req.query.status).trim() : 'all';
    const type = req.query.type ? String(req.query.type).trim() : 'all';

    const filter = {};
    if (status === 'unresolved') filter.resolved = false;
    else if (status === 'resolved') filter.resolved = true;

    if (type && type !== 'all') {
      filter.errorType = type;
    }

    if (search) {
      filter.$or = [
        { email: { $regex: search, $options: 'i' } },
        { username: { $regex: search, $options: 'i' } },
        { errorMessage: { $regex: search, $options: 'i' } },
        { errorType: { $regex: search, $options: 'i' } },
        { endpoint: { $regex: search, $options: 'i' } },
      ];
    }

    const [totalErrors, unresolvedCount, errors] = await Promise.all([
      ErrorLog.countDocuments(filter),
      ErrorLog.countDocuments({ resolved: false }),
      ErrorLog.find(filter)
        .populate('user', 'username email avatarUrl role')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const totalPages = Math.ceil(totalErrors / limit) || 1;

    res.json({
      success: true,
      errors,
      totalErrors,
      unresolvedCount,
      page,
      totalPages,
      hasMore: page < totalPages,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message, errors: [] });
  }
});

// Admin: Toggle or Mark Error Log as Resolved
app.put('/api/admin/errors/:id/resolve', authenticateToken, adminOnly, async (req, res) => {
  try {
    const doc = await ErrorLog.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Error log not found.' });

    const nextResolved = typeof req.body?.resolved === 'boolean' ? req.body.resolved : !doc.resolved;
    doc.resolved = nextResolved;
    doc.resolvedAt = nextResolved ? new Date() : null;
    await doc.save();

    res.json({ success: true, errorLog: doc });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Delete Single Error Log
app.delete('/api/admin/errors/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    await ErrorLog.findByIdAndDelete(req.params.id);
    res.json({ success: true, message: 'Error log deleted.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Admin: Bulk Delete Error Logs (resolved or all)
app.delete('/api/admin/errors', authenticateToken, adminOnly, async (req, res) => {
  try {
    const scope = String(req.query.scope || 'resolved').toLowerCase();
    const filter = scope === 'all' ? {} : { resolved: true };
    const result = await ErrorLog.deleteMany(filter);
    res.json({ success: true, deletedCount: result.deletedCount || 0 });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Express Global Error Handler
app.use((err, req, res, next) => {
  console.error('Unhandled Express Error:', err);
  if (res.headersSent) return next(err);

  const status = err.status || err.statusCode || 500;
  saveErrorLog({
    userId: req.user?.id || null,
    email: req.user?.email || req.body?.email || '',
    username: req.user?.username || req.body?.username || '',
    errorMessage: err.message || 'Internal Server Error',
    errorType: 'Server Error',
    source: 'backend',
    statusCode: status,
    endpoint: req.originalUrl || req.url || '',
    method: req.method,
    pageUrl: req.headers['referer'] || '',
    errorStack: err.stack || '',
    userAgent: req.headers['user-agent'] || '',
  }).catch(() => {});

  res.status(status).json({
    success: false,
    message: err.message || 'An unexpected server error occurred.',
  });
});

// Serve static assets from dist directory if available
const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
}

// Wildcard SPA route handler: redirect non-API GET requests to dist/index.html or home to avoid white screens
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ success: false, message: 'API route not found' });
  }
  const distIndexPath = path.join(__dirname, 'dist', 'index.html');
  if (fs.existsSync(distIndexPath)) {
    res.sendFile(distIndexPath);
  } else {
    res.redirect('/');
  }
});

app.listen(PORT, () => {
  console.log(`VishLink Backend server listening on http://localhost:${PORT}`);
});
