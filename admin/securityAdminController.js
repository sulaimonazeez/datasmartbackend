// admin/securityAdminController.js
//
// Admin-only: configure fraud-detection thresholds and review the
// security event feed / raw login activity log. Mirrors
// admin/referralAdminController.js's structure.

import * as securityService from "../services/securityService.js";

// ── GET /admin/security/settings ───────────────────────────────
export const getSettings = async (req, res) => {
  try {
    const settings = await securityService.getSettings();
    res.status(200).json(settings);
  } catch (err) {
    res.status(500).json({ message: "Failed to load security settings" });
  }
};

// ── PUT /admin/security/settings ───────────────────────────────
// Body: any subset of { enabled, newDeviceLoginAlertEnabled,
// failedLoginThreshold, failedLoginWindowMinutes,
// largeTransactionAmount, rapidTransactionCount, rapidTransactionWindowMinutes }
export const updateSettings = async (req, res) => {
  try {
    const settings = await securityService.updateSettings(req.body);
    res.status(200).json(settings);
  } catch (err) {
    res.status(500).json({ message: "Failed to update security settings" });
  }
};

// ── GET /admin/security/alerts ─────────────────────────────────
export const getAlerts = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 50);
    const result = await securityService.listAlerts({
      page,
      limit,
      type: req.query.type,
      userId: req.query.userId,
    });
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ message: "Failed to load security alerts" });
  }
};

// ── POST /admin/security/alerts/:id/review ─────────────────────
export const reviewAlert = async (req, res) => {
  try {
    const alert = await securityService.markAlertReviewed(req.params.id);
    res.status(200).json({ success: true, alert });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// ── GET /admin/security/login-activity ─────────────────────────
export const getLoginActivity = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, parseInt(req.query.limit) || 50);
    const result = await securityService.listLoginActivity({
      page,
      limit,
      email: req.query.email,
      userId: req.query.userId,
    });
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ message: "Failed to load login activity" });
  }
};
