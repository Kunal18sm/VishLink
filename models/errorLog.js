import mongoose from 'mongoose';

const errorLogSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
      index: true,
    },
    email: {
      type: String,
      default: 'Guest / Not Logged In',
      trim: true,
      lowercase: true,
      index: true,
    },
    username: {
      type: String,
      default: 'Guest Visitor',
      trim: true,
    },
    errorMessage: {
      type: String,
      required: true,
      trim: true,
    },
    errorType: {
      type: String,
      default: 'General Error',
      trim: true,
      index: true,
    },
    source: {
      type: String,
      enum: ['frontend', 'backend'],
      default: 'frontend',
    },
    statusCode: {
      type: Number,
      default: 0,
    },
    endpoint: {
      type: String,
      default: '',
      trim: true,
    },
    method: {
      type: String,
      default: '',
      trim: true,
    },
    pageUrl: {
      type: String,
      default: '',
      trim: true,
    },
    errorStack: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
    },
    details: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    resolved: {
      type: Boolean,
      default: false,
      index: true,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

errorLogSchema.index({ createdAt: -1 });
errorLogSchema.index({ email: 1, createdAt: -1 });

export const ErrorLog = mongoose.models.ErrorLog || mongoose.model('ErrorLog', errorLogSchema);
