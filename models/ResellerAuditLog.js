// ═══════════════════════════════════════════════════════════
// PayStar — ResellerAuditLog Model
// Every API request from resellers is logged here.
// Used for security review, dispute resolution, fraud detection.
// ═══════════════════════════════════════════════════════════

import mongoose from "mongoose";
import { registerModel } from "../admin/adminRegistry.js";

const resellerAuditLogSchema = new mongoose.Schema(
  {
    reseller: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ResellerAccount",
      required: true,
      index: true,
    },

    // HTTP method + path (e.g. "POST /reseller/v1/data")
    action: {
      type: String,
      required: true,
    },

    // IP address of the requester
    ipAddress: {
      type: String,
      default: "unknown",
    },

    // HTTP status code returned
    statusCode: {
      type: Number,
    },

    // Outcome tag for quick filtering
    outcome: {
      type: String,
      enum: ["success", "failed", "unauthorized", "rate_limited", "invalid_signature"],
      default: "success",
    },

    // Sanitised request body (strip sensitive fields before saving)
    requestSummary: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Reference to a ResellerTransaction if one was created
    transaction: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ResellerTransaction",
      default: null,
    },

    // Idempotency key used (if any)
    idempotencyKey: {
      type: String,
      default: null,
    },

    // Timestamp for TTL index — auto-delete after 90 days
    loggedAt: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    // No timestamps: true because loggedAt serves that purpose
    // and we want a TTL index on it
    versionKey: false,
  }
);

// Auto-delete audit logs older than 90 days (7,776,000 seconds)
resellerAuditLogSchema.index(
  { loggedAt: 1 },
  { expireAfterSeconds: 7_776_000 }
);

// Fast lookup by reseller + time
resellerAuditLogSchema.index({ reseller: 1, loggedAt: -1 });

const ResellerAuditLog = mongoose.model(
  "ResellerAuditLog",
  resellerAuditLogSchema
);
registerModel("ResellerAuditLog", ResellerAuditLog);

export default ResellerAuditLog;
