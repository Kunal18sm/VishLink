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
const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ||
  '406817513870-g70h24bmi8216l6i1kpibd7nodgd9lhh.apps.googleusercontent.com';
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
        (reqUrl.startsWith('/api/chat') && (status === 401 || status === 403)) ||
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
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawUsername = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const rawPassword = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!rawEmail || !rawUsername || !rawPassword) {
      return res.status(400).json({ success: false, message: 'Please provide email, username and password.' });
    }

    if (rawPassword.length < 4) {
      return res.status(400).json({ success: false, message: 'Password must be at least 4 characters long.' });
    }

    const existing = await User.findOne({ email: rawEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: existing.googleId && !existing.passwordHash
          ? 'This email is already registered with Google. Please click "Continue with Google" to log in.'
          : 'User with this email already exists. Please log in instead.',
      });
    }

    const passwordHash = await bcrypt.hash(rawPassword, 10);
    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdmin = adminEmails.includes(rawEmail);
    const role = isAdmin ? 'admin' : 'user';

    const newUser = new User({
      email: rawEmail,
      username: rawUsername,
      passwordHash,
      role,
      isAdmin,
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

    const token = jwt.sign(
      { id: newUser._id, email: newUser.email, username: newUser.username, role: newUser.role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Account created successfully!',
      token,
      user: {
        id: newUser._id,
        _id: newUser._id,
        email: newUser.email,
        username: newUser.username,
        avatarUrl: newUser.avatarUrl,
        role: newUser.role,
        isAdmin: newUser.isAdmin,
      },
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email already exists. Please log in.',
      });
    }
    res.status(500).json({ success: false, message: err.message });
  }
});

// Login (Email or Username)
app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, username, emailOrUsername, password } = req.body || {};
    const loginInput = String(emailOrUsername || email || username || '').trim();
    const rawPassword = typeof password === 'string' ? password : '';

    if (!loginInput || !rawPassword) {
      return res.status(400).json({ success: false, message: 'Email/Username and password are required.' });
    }

    const escapedLogin = loginInput.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const user = await User.findOne({
      $or: [
        { email: loginInput.toLowerCase() },
        { username: { $regex: `^${escapedLogin}$`, $options: 'i' } },
      ],
    });

    if (!user) {
      return res.status(400).json({ success: false, message: 'No account found with this email or username.' });
    }

    if (!user.passwordHash) {
      return res.status(400).json({
        success: false,
        message: 'This account uses Google Sign-In. Please click "Continue with Google" to log in.',
      });
    }

    const isMatch = await bcrypt.compare(rawPassword, user.passwordHash);
    if (!isMatch) {
      return res.status(400).json({ success: false, message: 'Incorrect password. Please try again.' });
    }

    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdminUser =
      user.role === 'admin' || user.isAdmin === true || adminEmails.includes(user.email.toLowerCase());
    if (isAdminUser && (user.role !== 'admin' || user.isAdmin !== true)) {
      user.role = 'admin';
      user.isAdmin = true;
      await user.save().catch(() => {});
    }

    const resolvedRole = isAdminUser ? 'admin' : 'user';
    const token = jwt.sign(
      { id: user._id, email: user.email, username: user.username, role: resolvedRole },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Logged in successfully!',
      token,
      user: {
        id: user._id,
        _id: user._id,
        email: user.email,
        username: user.username,
        avatarUrl: user.avatarUrl,
        role: resolvedRole,
        isAdmin: isAdminUser,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Google Sign In
app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, googleUser } = req.body || {};
    let email = '';
    let username = '';
    let googleId = '';
    let avatarUrl = '';

    if (credential && typeof credential === 'string') {
      if (googleClient && GOOGLE_CLIENT_ID) {
        try {
          const ticket = await googleClient.verifyIdToken({
            idToken: credential,
            audience: GOOGLE_CLIENT_ID,
          });
          const payload = ticket.getPayload();
          email = String(payload?.email || '').trim().toLowerCase();
          username = String(payload?.name || email.split('@')[0] || 'Google User').trim();
          googleId = String(payload?.sub || '');
          avatarUrl = String(payload?.picture || '');
        } catch (verifyErr) {
          console.warn('googleClient verifyIdToken fallback:', verifyErr.message);
        }
      }

      if (!email && credential.includes('.')) {
        try {
          const parts = credential.split('.');
          if (parts.length >= 2) {
            const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
            const payload = JSON.parse(payloadJson);
            email = String(payload?.email || '').trim().toLowerCase();
            username = String(payload?.name || email.split('@')[0] || 'Google User').trim();
            googleId = String(payload?.sub || '');
            avatarUrl = String(payload?.picture || '');
          }
        } catch (e) {
          console.error('Credential decode error:', e.message);
        }
      }
    } else if (googleUser && typeof googleUser === 'object') {
      email = String(googleUser.email || '').trim().toLowerCase();
      username = String(googleUser.name || googleUser.username || email.split('@')[0] || 'Google User').trim();
      googleId = String(googleUser.id || googleUser.sub || 'google_' + Date.now());
      avatarUrl = String(googleUser.picture || googleUser.avatarUrl || '');
    } else {
      return res.status(400).json({ success: false, message: 'Invalid Google authentication payload.' });
    }

    if (!email) {
      return res.status(400).json({ success: false, message: 'Google account email not found.' });
    }

    const adminEmails = ['kunal.81789vishu@gmail.com', 'yash.97184@ybl'];
    const isAdminEmail = adminEmails.includes(email);

    let user = await User.findOne({ email });
    if (!user) {
      try {
        user = new User({
          email,
          username: username || email.split('@')[0] || 'Google User',
          googleId,
          avatarUrl,
          role: isAdminEmail ? 'admin' : 'user',
          isAdmin: isAdminEmail,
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
      } catch (createErr) {
        // Handle concurrent duplicate Google sign-in clicks cleanly (E11000)
        if (createErr && createErr.code === 11000) {
          user = await User.findOne({ email });
        } else {
          throw createErr;
        }
      }
    }

    if (!user) {
      return res.status(500).json({ success: false, message: 'Could not create or retrieve user account.' });
    }

    let needsSave = false;
    if (avatarUrl && !user.avatarUrl) {
      user.avatarUrl = avatarUrl;
      needsSave = true;
    }
    if (googleId && !user.googleId) {
      user.googleId = googleId;
      needsSave = true;
    }
    if (isAdminEmail && (user.role !== 'admin' || user.isAdmin !== true)) {
      user.role = 'admin';
      user.isAdmin = true;
      needsSave = true;
    }
    if (needsSave) {
      await user.save().catch((saveErr) => {
        console.warn('Google user profile sync warning:', saveErr.message);
      });
    }

    const isAdminUser = user.role === 'admin' || user.isAdmin === true || isAdminEmail;
    const resolvedRole = isAdminUser ? 'admin' : 'user';
    const token = jwt.sign(
      { id: user._id, email: user.email, username: user.username, role: resolvedRole },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      success: true,
      message: 'Google Login successful!',
      token,
      user: {
        id: user._id,
        _id: user._id,
        email: user.email,
        username: user.username,
        avatarUrl: user.avatarUrl,
        role: resolvedRole,
        isAdmin: isAdminUser,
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
        {
          $or: [{ purchaseId: orderId }, { _id: mongoose.Types.ObjectId.isValid(orderId) ? orderId : null }],
          isFakePaymentProof: { $ne: true },
          isRejected: { $ne: true },
        },
        { $set: { ...updatePayload, isDisabled: false, linkStatus: 'live' } }
      );
      await PermanentPurchasedWeb.findOneAndUpdate(
        {
          $or: [{ purchaseId: orderId }, { _id: mongoose.Types.ObjectId.isValid(orderId) ? orderId : null }],
          isFakePaymentProof: { $ne: true },
          isRejected: { $ne: true },
        },
        { $set: { ...updatePayload, isDisabled: false, linkStatus: 'live' } }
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
        isFakePaymentProof: false,
        isRejected: false,
        isDisabled: false,
        linkStatus: isLiveStatus ? 'live' : 'pending',
        originalPurchaseId: purchaseId,
        originalWebUrl: generatedWishingUrl,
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
      const isFake = isOrderRejectedDoc(o);
      const isDisabled = Boolean(o.isDisabled) || isFake;
      const isLive = Boolean(o.isLive) && !isExpired && !isFake && !isDisabled;
      const displayPurchaseId = o.originalPurchaseId || String(o.purchaseId || '').replace(/^REJECTED__/, '') || String(o._id);

      return {
        _id: String(o._id || ''),
        id: displayPurchaseId,
        purchaseId: displayPurchaseId,
        wishingSlug: displayPurchaseId,
        wishingUrl: isFake || isDisabled ? '' : (isDisabledWebUrl(o.webUrl) ? '' : (o.webUrl || '')),
        originalWebUrl: o.originalWebUrl || (isDisabledWebUrl(o.webUrl) ? '' : (o.webUrl || '')),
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
        status: isFake
          ? 'Fake Payment Rejected'
          : isDisabled
          ? 'Link Disabled'
          : isExpired
          ? 'Expired'
          : isLive
          ? 'Active & Ready'
          : 'Processing',
        isLive,
        isExpired,
        isFakePaymentProof: isFake,
        isRejected: Boolean(o.isRejected) || isFake,
        isDisabled,
        linkStatus: isFake ? 'rejected' : isDisabled ? 'disabled' : isLive ? 'live' : 'pending',
        adminFakePaymentNote: o.adminFakePaymentNote || (isFake ? DEFAULT_FAKE_PAYMENT_NOTE : ''),
        musicTrack: o.musicTrack || 'Happy Birthday Remix',
        isTemporary: o.isTemporary !== false,
      };
    };

    const dbOrdersList = [...tempOrders, ...permOrders].map(formatOrderDoc);

    const dbPurchaseIds = new Set();
    dbOrdersList.forEach((o) => {
      if (o._id) dbPurchaseIds.add(o._id);
      if (o.purchaseId) dbPurchaseIds.add(o.purchaseId);
    });
    [...tempOrders, ...permOrders].forEach((o) => {
      if (o._id) dbPurchaseIds.add(String(o._id));
      if (o.purchaseId) dbPurchaseIds.add(String(o.purchaseId));
      if (o.originalPurchaseId) dbPurchaseIds.add(String(o.originalPurchaseId));
    });

    const webColl = Array.isArray(currentUser?.webCollection) ? currentUser.webCollection : [];
    const legacyWebCollOrders = webColl
      .filter((item) => {
        const pId = String(item.purchasedId || item._id || '');
        return pId && !dbPurchaseIds.has(pId);
      })
      .map((item) => {
        const isFake = Boolean(item.isFakePaymentProof) || Boolean(item.isRejected);
        const isDisabled = Boolean(item.isDisabled) || isFake;
        const isLive = Boolean(item.permanentLink) && !isFake && !isDisabled;
        return {
          _id: String(item.purchasedId || item._id || ''),
          id: item.purchasedId ? String(item.purchasedId) : String(item._id),
          purchaseId: item.purchasedId ? String(item.purchasedId) : String(item._id),
          wishingSlug: item.purchasedId ? String(item.purchasedId) : String(item._id),
          wishingUrl: isFake || isDisabled ? '' : (item.permanentLink || ''),
          templateName: item.webName || 'Wish Link Webpage',
          webName: item.webName || 'Wish Link Webpage',
          senderName: '',
          receiverName: item.receiver || '',
          specialMessage: '',
          uploadedImages: [],
          totalPrice: Number(item.price) || 0,
          rawDate: new Date(item.dateOfBuy || item.adminActionAt || Date.now()).getTime(),
          purchaseDate: new Date(item.dateOfBuy || item.adminActionAt || Date.now()).toLocaleDateString(),
          status: isFake ? 'Fake Payment Rejected' : isDisabled ? 'Link Disabled' : item.permanentLink ? 'Active & Live' : 'Order Recorded',
          isLive,
          isFakePaymentProof: isFake,
          isRejected: Boolean(item.isRejected) || isFake,
          isDisabled,
          linkStatus: isFake ? 'rejected' : isDisabled ? 'disabled' : isLive ? 'live' : 'pending',
          adminFakePaymentNote: item.adminFakePaymentNote || (isFake ? DEFAULT_FAKE_PAYMENT_NOTE : ''),
          isTemporary: true,
        };
      });

    const allHistoryCombined = [...dbOrdersList, ...legacyWebCollOrders].sort((a, b) => b.rawDate - a.rawDate);

    // Active links MUST strictly be currently live, non-expired, non-disabled, and non-rejected links!
    const activeLinksOnly = allHistoryCombined.filter(
      (o) => Boolean(o.isLive) && !o.isFakePaymentProof && !o.isRejected && !o.isDisabled && !o.isExpired && Boolean(o.wishingUrl)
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

    if (isOrderRejectedDoc(order) && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'This wish link has been disabled by admin due to fake payment proof and cannot be edited.',
      });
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

    const cleanQuery = String(query).trim();
    const escapedQuery = cleanQuery.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const searchFilter = {
      $or: [
        { purchaseId: cleanQuery },
        { purchaseId: `REJECTED__${cleanQuery}` },
        { originalPurchaseId: cleanQuery },
        { webUrl: { $regex: escapedQuery, $options: 'i' } },
        { originalWebUrl: { $regex: escapedQuery, $options: 'i' } },
      ],
    };

    let order = await PurchasedWeb.findOne(searchFilter).lean();

    if (!order) {
      order = await PermanentPurchasedWeb.findOne(searchFilter).lean();
    }

    if (!order) {
      return res.status(404).json({ success: false, message: 'No wish link or order found matching query.' });
    }

    const isFake = isOrderRejectedDoc(order);
    const isDisabled = Boolean(order.isDisabled) || isFake;
    const isLive = Boolean(order.isLive) && !isFake && !isDisabled;
    const displayId = order.originalPurchaseId || String(order.purchaseId || '').replace(/^REJECTED__/, '') || String(order._id);

    res.json({
      success: true,
      order: {
        id: displayId,
        wishingSlug: displayId,
        wishingUrl: isFake || isDisabled ? '' : (isDisabledWebUrl(order.webUrl) ? '' : order.webUrl),
        templateName: order.webName || 'Wishing Template',
        webName: order.webName || 'Wishing Template',
        senderName: order.sender,
        receiverName: order.receiver,
        specialMessage: order.specialMsg ? order.specialMsg[0] : '',
        uploadedImages: (order.images || []).map((img) => img.url),
        themeColor: order.themeColor,
        totalPrice: order.price,
        purchaseDate: new Date(order.date).toLocaleDateString(),
        status: isFake ? 'Fake Payment Rejected' : isDisabled ? 'Link Disabled' : isLive ? 'Active & Ready' : 'Processing',
        isLive,
        isFakePaymentProof: isFake,
        isRejected: Boolean(order.isRejected) || isFake,
        isDisabled,
        adminFakePaymentNote: order.adminFakePaymentNote || (isFake ? DEFAULT_FAKE_PAYMENT_NOTE : ''),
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

    const rejectedOrdersCount = allOrders.filter((o) => isOrderRejectedDoc(o)).length;
    const pendingOrdersCount = allOrders.filter(
      (o) => !isOrderRejectedDoc(o) && (o.isLive === false || o.isLive === 'false' || (o.price > 0 && o.isLive !== true))
    ).length;

    res.json({
      success: true,
      stats: {
        totalOrders: allOrders.length,
        tempOrdersCount: tempOrders.length,
        permOrdersCount: permOrders.length,
        pendingOrdersCount,
        rejectedOrdersCount,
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

const DEFAULT_FAKE_PAYMENT_NOTE = 'Fake payment proof submitted. Request was rejected by admin.';

function isDisabledWebUrl(url) {
  return typeof url === 'string' && url.trim().toLowerCase().startsWith('disabled://');
}

function isOrderRejectedDoc(o) {
  if (!o) return false;
  return Boolean(
    o.isFakePaymentProof ||
    o.isRejected ||
    o.linkStatus === 'rejected' ||
    String(o.purchaseId || '').startsWith('REJECTED__') ||
    isDisabledWebUrl(o.webUrl)
  );
}

function getOriginalPurchaseId(o) {
  const existingOrig = String(o?.originalPurchaseId || '').trim();
  if (existingOrig) return existingOrig.replace(/^REJECTED__/, '');
  return String(o?.purchaseId || o?._id || '').trim().replace(/^REJECTED__/, '');
}

function getOriginalWebUrl(o) {
  const existingOrig = String(o?.originalWebUrl || '').trim();
  if (existingOrig && !isDisabledWebUrl(existingOrig)) return existingOrig;
  const currentUrl = String(o?.webUrl || '').trim();
  if (currentUrl && !isDisabledWebUrl(currentUrl)) return currentUrl;
  return '';
}

function buildOrderLookupFilter(rawId) {
  const cleanId = String(rawId || '').trim();
  const baseId = cleanId.replace(/^REJECTED__/, '');
  const conditions = [
    { purchaseId: cleanId },
    { purchaseId: baseId },
    { purchaseId: `REJECTED__${baseId}` },
    { originalPurchaseId: cleanId },
    { originalPurchaseId: baseId },
    { id: cleanId },
    { wishingSlug: cleanId },
  ];
  if (mongoose.Types.ObjectId.isValid(cleanId)) {
    conditions.unshift({ _id: new mongoose.Types.ObjectId(cleanId) });
  }
  return { $or: conditions };
}

async function disableOrderDocWithoutDelete(Model, doc, note = DEFAULT_FAKE_PAYMENT_NOTE, now = new Date()) {
  const origPurchaseId = getOriginalPurchaseId(doc);
  const origWebUrl = getOriginalWebUrl(doc);
  const disabledPurchaseId = `REJECTED__${origPurchaseId}`;
  const disabledWebUrl = `disabled://rejected/${origPurchaseId}`;

  const updateFields = {
    isLive: false,
    isFakePaymentProof: true,
    isRejected: true,
    isDisabled: true,
    linkStatus: 'rejected',
    purchaseId: disabledPurchaseId,
    webUrl: disabledWebUrl,
    originalPurchaseId: origPurchaseId,
    originalWebUrl: origWebUrl,
    adminFakePaymentNote: note,
    adminInteracted: true,
    adminInterected: true,
    adminActionAt: doc.adminActionAt || now,
    rejectedAt: doc.rejectedAt || now,
  };

  return Model.findOneAndUpdate({ _id: doc._id }, { $set: updateFields }, { new: true });
}

async function syncRejectedUserWebCollection(authorId, orderDoc, note = DEFAULT_FAKE_PAYMENT_NOTE, now = new Date()) {
  if (!authorId || !mongoose.Types.ObjectId.isValid(authorId)) return 0;

  const user = await User.findById(authorId);
  if (!user) return 0;

  const targetIdStr = String(orderDoc._id || '');
  const origWebUrl = getOriginalWebUrl(orderDoc);
  const webColl = Array.isArray(user.webCollection) ? user.webCollection : [];
  let matchedCount = 0;

  for (const item of webColl) {
    if (String(item.purchasedId || '') === targetIdStr) {
      if (!item.originalPermanentLink && (item.permanentLink || origWebUrl)) {
        item.originalPermanentLink = item.permanentLink || origWebUrl;
      }
      item.permanentLink = '';
      item.isFakePaymentProof = true;
      item.isRejected = true;
      item.isDisabled = true;
      item.adminFakePaymentNote = note;
      item.adminActionAt = item.adminActionAt || now;
      matchedCount += 1;
    }
  }

  if (matchedCount === 0) {
    webColl.push({
      purchasedId: orderDoc._id,
      webName: orderDoc.webName || 'Wish Link Webpage',
      receiver: orderDoc.receiver || '',
      price: orderDoc.price || 0,
      dateOfBuy: orderDoc.date || now,
      isFakePaymentProof: true,
      isRejected: true,
      isDisabled: true,
      originalPermanentLink: origWebUrl,
      adminFakePaymentNote: note,
      adminActionAt: now,
      permanentLink: '',
    });
    matchedCount = 1;
  }

  user.webCollection = webColl;
  user.markModified('webCollection');
  await user.save();
  return matchedCount;
}

async function rejectOrderAsFakePayment(rawId, customNote) {
  const note = String(customNote || '').trim() || DEFAULT_FAKE_PAYMENT_NOTE;
  const now = new Date();
  const filter = buildOrderLookupFilter(rawId);

  const [tempMatches, permMatches] = await Promise.all([
    PurchasedWeb.find(filter),
    PermanentPurchasedWeb.find(filter),
  ]);

  if (!tempMatches.length && !permMatches.length) {
    return null;
  }

  const updatedOrders = [];
  const handledAuthors = new Set();

  for (const doc of tempMatches) {
    const updated = await disableOrderDocWithoutDelete(PurchasedWeb, doc, note, now);
    if (updated) updatedOrders.push(updated);
    if (doc.author) {
      const key = `${doc.author}:${doc._id}`;
      if (!handledAuthors.has(key)) {
        handledAuthors.add(key);
        await syncRejectedUserWebCollection(doc.author, doc, note, now);
      }
    }
  }

  for (const doc of permMatches) {
    const updated = await disableOrderDocWithoutDelete(PermanentPurchasedWeb, doc, note, now);
    if (updated) updatedOrders.push(updated);
    if (doc.author) {
      const key = `${doc.author}:${doc._id}`;
      if (!handledAuthors.has(key)) {
        handledAuthors.add(key);
        await syncRejectedUserWebCollection(doc.author, doc, note, now);
      }
    }
  }

  return updatedOrders;
}

export async function disableExistingRejectedOrders() {
  const now = new Date();
  let userEntriesDisabled = 0;
  let tempOrdersDisabled = 0;
  let permOrdersDisabled = 0;

  const flaggedPurchasedIds = new Set();

  // 1. Scan all users' webCollection for existing fake-payment/rejected records
  const usersWithFake = await User.find({
    $or: [
      { 'webCollection.isFakePaymentProof': true },
      { 'webCollection.isRejected': true },
    ],
  });

  for (const user of usersWithFake) {
    const webColl = Array.isArray(user.webCollection) ? user.webCollection : [];
    const userFakeIds = new Set();

    for (const item of webColl) {
      if (item.isFakePaymentProof || item.isRejected) {
        const pid = String(item.purchasedId || '').trim();
        if (pid) {
          userFakeIds.add(pid);
          flaggedPurchasedIds.add(pid);
        }
      }
    }

    let userChanged = false;
    for (const item of webColl) {
      const pid = String(item.purchasedId || '').trim();
      const shouldDisable = item.isFakePaymentProof || item.isRejected || (pid && userFakeIds.has(pid));
      if (!shouldDisable) continue;

      const needsUpdate =
        item.permanentLink !== '' ||
        !item.isFakePaymentProof ||
        !item.isRejected ||
        !item.isDisabled;

      if (needsUpdate) {
        if (!item.originalPermanentLink && item.permanentLink) {
          item.originalPermanentLink = item.permanentLink;
        }
        item.permanentLink = '';
        item.isFakePaymentProof = true;
        item.isRejected = true;
        item.isDisabled = true;
        if (!item.adminFakePaymentNote) item.adminFakePaymentNote = DEFAULT_FAKE_PAYMENT_NOTE;
        if (!item.adminActionAt) item.adminActionAt = now;
        userChanged = true;
        userEntriesDisabled += 1;
      }
    }

    if (userChanged) {
      user.webCollection = webColl;
      user.markModified('webCollection');
      await user.save();
    }
  }

  // 2. Disable any matching orders still present in PurchasedWeb / PermanentPurchasedWeb
  const rejectedDbFilter = {
    $or: [
      { isFakePaymentProof: true },
      { isRejected: true },
      { linkStatus: 'rejected' },
      { purchaseId: /^REJECTED__/ },
    ],
  };

  const [existingTempFlagged, existingPermFlagged] = await Promise.all([
    PurchasedWeb.find(rejectedDbFilter),
    PermanentPurchasedWeb.find(rejectedDbFilter),
  ]);

  const toDisableTemp = new Map();
  const toDisablePerm = new Map();

  for (const d of existingTempFlagged) toDisableTemp.set(String(d._id), d);
  for (const d of existingPermFlagged) toDisablePerm.set(String(d._id), d);

  if (flaggedPurchasedIds.size > 0) {
    const validObjIds = [];
    const stringIds = [];
    for (const idStr of flaggedPurchasedIds) {
      stringIds.push(idStr);
      if (mongoose.Types.ObjectId.isValid(idStr)) {
        validObjIds.push(new mongoose.Types.ObjectId(idStr));
      }
    }

    const matchByUserHistory = {
      $or: [
        ...(validObjIds.length ? [{ _id: { $in: validObjIds } }] : []),
        { purchaseId: { $in: stringIds } },
        { originalPurchaseId: { $in: stringIds } },
      ],
    };

    const [tempByHistory, permByHistory] = await Promise.all([
      PurchasedWeb.find(matchByUserHistory),
      PermanentPurchasedWeb.find(matchByUserHistory),
    ]);

    for (const d of tempByHistory) toDisableTemp.set(String(d._id), d);
    for (const d of permByHistory) toDisablePerm.set(String(d._id), d);
  }

  const needsOrderDisable = (d) =>
    d.isLive !== false ||
    !d.isFakePaymentProof ||
    !d.isRejected ||
    !d.isDisabled ||
    d.linkStatus !== 'rejected' ||
    !String(d.purchaseId || '').startsWith('REJECTED__') ||
    !isDisabledWebUrl(d.webUrl);

  for (const doc of toDisableTemp.values()) {
    if (needsOrderDisable(doc)) {
      await disableOrderDocWithoutDelete(PurchasedWeb, doc, doc.adminFakePaymentNote || DEFAULT_FAKE_PAYMENT_NOTE, now);
      tempOrdersDisabled += 1;
    }
    if (doc.author) {
      await syncRejectedUserWebCollection(doc.author, doc, doc.adminFakePaymentNote || DEFAULT_FAKE_PAYMENT_NOTE, now);
    }
  }

  for (const doc of toDisablePerm.values()) {
    if (needsOrderDisable(doc)) {
      await disableOrderDocWithoutDelete(PermanentPurchasedWeb, doc, doc.adminFakePaymentNote || DEFAULT_FAKE_PAYMENT_NOTE, now);
      permOrdersDisabled += 1;
    }
    if (doc.author) {
      await syncRejectedUserWebCollection(doc.author, doc, doc.adminFakePaymentNote || DEFAULT_FAKE_PAYMENT_NOTE, now);
    }
  }

  return {
    flaggedFromUserHistory: flaggedPurchasedIds.size,
    userEntriesDisabled,
    tempOrdersDisabled,
    permOrdersDisabled,
    totalOrdersDisabled: tempOrdersDisabled + permOrdersDisabled,
  };
}

// Drop legacy unique index `user_1` on `chats` collection so users can have both `bot` and `admin` threads without E11000
async function dropLegacyChatUserUniqueIndex() {
  try {
    const indexes = await Chat.collection.indexes();
    const legacyUniqueUserIdx = indexes.find(
      (idx) => idx.name === 'user_1' && idx.unique === true
    );
    if (legacyUniqueUserIdx) {
      await Chat.collection.dropIndex('user_1');
      console.log('Dropped legacy unique index user_1 on chats collection.');
    }
  } catch (err) {
    if (err && err.codeName !== 'IndexNotFound' && err.codeName !== 'NamespaceNotFound') {
      console.warn('Chat index migration notice:', err.message);
    }
  }
}

// Run one-time safe idempotent sweep on startup once MongoDB connects
let initialRejectedSweepStarted = false;
function scheduleInitialRejectedSweep() {
  if (initialRejectedSweepStarted) return;
  if (mongoose.connection.readyState === 1 && permanentConn.readyState === 1) {
    initialRejectedSweepStarted = true;
    dropLegacyChatUserUniqueIndex().catch(() => {});
    disableExistingRejectedOrders()
      .then((summary) => {
        console.log('🔒 Existing rejected/fake links sync complete:', summary);
      })
      .catch((err) => {
        console.warn('⚠️ Existing rejected/fake links sync warning:', err.message);
      });
  }
}
mongoose.connection.on('connected', scheduleInitialRejectedSweep);
permanentConn.on('connected', scheduleInitialRejectedSweep);

// Admin endpoint to manually disable all existing fake/rejected links without deleting data
app.post('/api/admin/orders/disable-existing-rejected', authenticateToken, adminOnly, async (req, res) => {
  try {
    const summary = await disableExistingRejectedOrders();
    res.json({
      success: true,
      message: `Disabled ${summary.totalOrdersDisabled} order(s) and updated ${summary.userEntriesDisabled} user history record(s). No data was deleted.`,
      summary,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

async function handleAdminApproveOrder(req, res) {
  try {
    const rawId = req.params.id;
    const filter = buildOrderLookupFilter(rawId);
    const action = String(req.body?.action || req.query?.action || '').trim().toLowerCase();

    const applyApproveToModel = async (Model, order, labelPrefix) => {
      const targetLiveState =
        action === 'accept' ? true : action === 'disable' ? false : !order.isLive;

      const restoredPurchaseId = getOriginalPurchaseId(order);
      const restoredWebUrl = getOriginalWebUrl(order);

      const updateFields = {
        isLive: targetLiveState,
        adminInteracted: true,
        adminInterected: true,
        adminActionAt: new Date(),
      };

      if (targetLiveState) {
        updateFields.isFakePaymentProof = false;
        updateFields.isRejected = false;
        updateFields.isDisabled = false;
        updateFields.linkStatus = 'live';
        updateFields.adminFakePaymentNote = '';
        updateFields.rejectedAt = null;
        if (restoredPurchaseId) updateFields.purchaseId = restoredPurchaseId;
        if (restoredWebUrl) updateFields.webUrl = restoredWebUrl;
      } else {
        updateFields.isDisabled = true;
        if (!isOrderRejectedDoc(order)) {
          updateFields.linkStatus = 'disabled';
        }
      }

      const updatedOrder = await Model.findOneAndUpdate(
        { _id: order._id },
        { $set: updateFields },
        { new: true }
      );

      if (order.author) {
        if (targetLiveState) {
          await User.updateOne(
            { _id: order.author, 'webCollection.purchasedId': order._id },
            {
              $set: {
                'webCollection.$.permanentLink': String(restoredWebUrl || updatedOrder.webUrl || ''),
                'webCollection.$.isFakePaymentProof': false,
                'webCollection.$.isRejected': false,
                'webCollection.$.isDisabled': false,
                'webCollection.$.adminFakePaymentNote': '',
              },
            }
          ).catch(() => {});
        } else {
          await User.updateOne(
            { _id: order.author, 'webCollection.purchasedId': order._id },
            {
              $set: {
                'webCollection.$.permanentLink': '',
                'webCollection.$.isDisabled': true,
              },
            }
          ).catch(() => {});
        }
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
          ? `✓ ${labelPrefix}Request accepted! Wishing link is now live.`
          : `${labelPrefix}Wish link has been disabled.`,
        isLive: updatedOrder.isLive,
        adminInteracted: updatedOrder.adminInteracted,
        order: updatedOrder,
      });
    };

    const order = await PurchasedWeb.findOne(filter);
    if (order) {
      return await applyApproveToModel(PurchasedWeb, order, '');
    }

    const permOrder = await PermanentPurchasedWeb.findOne(filter);
    if (permOrder) {
      return await applyApproveToModel(PermanentPurchasedWeb, permOrder, 'Permanent ');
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

// Explicit Reject endpoint: NEVER deletes data, only disables the link and marks fake payment proof
app.post('/api/admin/orders/:id/reject', authenticateToken, adminOnly, async (req, res) => {
  try {
    const note = req.body?.note || req.body?.reason || DEFAULT_FAKE_PAYMENT_NOTE;
    const updatedOrders = await rejectOrderAsFakePayment(req.params.id, note);
    if (!updatedOrders || updatedOrders.length === 0) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    res.json({
      success: true,
      message: 'Order rejected & link disabled (data preserved safely).',
      orders: updatedOrders,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/orders/:id', authenticateToken, adminOnly, async (req, res) => {
  try {
    const reason = String(req.query.reason || req.body?.reason || '').trim().toLowerCase();
    const isFakePayment = reason === 'fake-payment' || reason === 'fake_payment' || reason === 'reject';

    // CRITICAL: When rejecting for fake payment, NEVER delete the order data — only disable the link!
    if (isFakePayment) {
      const updatedOrders = await rejectOrderAsFakePayment(req.params.id, DEFAULT_FAKE_PAYMENT_NOTE);
      if (!updatedOrders || updatedOrders.length === 0) {
        return res.status(404).json({ success: false, message: 'Order not found.' });
      }
      return res.json({
        success: true,
        message: 'Order rejected & link disabled as Fake Payment Proof (all data preserved).',
        orders: updatedOrders,
      });
    }

    const filter = buildOrderLookupFilter(req.params.id);

    let toDelete = await PurchasedWeb.findOne(filter);
    if (!toDelete) {
      toDelete = await PermanentPurchasedWeb.findOne(filter);
    }

    if (!toDelete) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }

    await PurchasedWeb.findOneAndDelete({ _id: toDelete._id });
    await PermanentPurchasedWeb.findOneAndDelete({ _id: toDelete._id });

    res.json({
      success: true,
      message: 'Order deleted successfully.',
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ---------------- CHATBOT & LIVE ADMIN SUPPORT ROUTES ---------------- //

// Get User Chat History (Login required - separate Bot vs Admin room)
app.get('/api/chat/history', optionalAuth, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        code: 'LOGIN_REQUIRED',
        message: 'Please log in to view your chat history and message VishLink Support.',
        messages: [],
      });
    }

    const sessionId = req.headers['x-session-id'] || req.query.sessionId || '';
    const requestedMode = req.query.chatMode === 'admin' ? 'admin' : 'bot';

    let userChat = await Chat.findOne({ user: req.user.id, chatMode: requestedMode });
    // Link any older guest session chat matching this sessionId when user logs in
    if (!userChat && sessionId) {
      const legacyChat = await Chat.findOne({ sessionId, chatMode: requestedMode, user: null });
      if (legacyChat) {
        legacyChat.user = req.user.id;
        await legacyChat.save().catch(() => {});
        userChat = legacyChat;
      }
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

// Send Chat Message (Login required - completely separated Bot vs Admin mode)
app.post('/api/chat', optionalAuth, async (req, res) => {
  try {
    if (!req.user || !req.user.id) {
      return res.status(401).json({
        success: false,
        code: 'LOGIN_REQUIRED',
        message: 'Please log in first to chat with VishLink Admin Support or AI Assistant.',
      });
    }

    const { message, conversationHistory, chatMode = 'bot', sessionId: reqSessionId } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: 'Message cannot be empty.' });
    }

    const sessionId = reqSessionId || req.headers['x-session-id'] || '';
    const mode = chatMode === 'admin' ? 'admin' : 'bot';

    let userChat = await Chat.findOne({ user: req.user.id, chatMode: mode });
    if (!userChat && sessionId) {
      userChat = await Chat.findOne({ sessionId, chatMode: mode, user: null });
      if (userChat) {
        userChat.user = req.user.id;
      }
    }
    if (!userChat) {
      userChat = new Chat({ user: req.user.id, sessionId, chatMode: mode, messages: [] });
    }

    userChat.chatMode = mode;
    const cleanUserText = String(message).trim();
    userChat.messages.push({
      sender: req.user.id,
      senderRole: 'user',
      text: cleanUserText,
      status: mode === 'admin' ? 'delivered' : 'read',
    });

    const saveChatSafely = async (chatDoc) => {
      try {
        await chatDoc.save();
        return chatDoc;
      } catch (saveErr) {
        if (saveErr && saveErr.code === 11000) {
          await dropLegacyChatUserUniqueIndex();
          try {
            await chatDoc.save();
            return chatDoc;
          } catch {
            const existing = await Chat.findOne({ user: req.user.id, chatMode: mode });
            if (existing) {
              existing.messages.push(...chatDoc.messages.slice(-2));
              existing.lastMessage = chatDoc.lastMessage;
              existing.lastMessageAt = chatDoc.lastMessageAt;
              existing.unreadByAdmin = chatDoc.unreadByAdmin;
              await existing.save();
              return existing;
            }
          }
        }
        throw saveErr;
      }
    };

    if (mode === 'admin') {
      userChat.lastMessage = `[User]: ${cleanUserText}`;
      userChat.lastMessageAt = new Date();
      userChat.unreadByAdmin = true;
      userChat = await saveChatSafely(userChat);

      // Trigger Admin Live Notification
      const userNameStr = req.user.username || req.user.email || 'User';
      notifyAdmin({
        type: 'LIVE_CHAT_MESSAGE',
        title: 'New Live Support Message',
        message: `${userNameStr}: "${cleanUserText}"`,
        details: { chatId: userChat._id, userId: req.user.id },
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
    userChat = await saveChatSafely(userChat);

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

// Serve static assets from dist directory if available (never cache index.html / sw.js)
const distPath = path.join(__dirname, 'dist');
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  }));
}

// Wildcard SPA route handler: redirect non-API GET requests to dist/index.html or home to avoid white screens
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) {
    return res.status(404).json({ success: false, message: 'API route not found' });
  }
  const distIndexPath = path.join(__dirname, 'dist', 'index.html');
  if (fs.existsSync(distIndexPath)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.sendFile(distIndexPath);
  } else {
    res.redirect('/');
  }
});

app.listen(PORT, () => {
  console.log(`VishLink Backend server listening on http://localhost:${PORT}`);
});
