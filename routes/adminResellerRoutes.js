// ═══════════════════════════════════════════════════════════
// PayStar — Admin Reseller Routes
// Mount in your existing adminRoute.js (see instructions below)
// Protected by existing JWT + isAdmin middleware.
// ═══════════════════════════════════════════════════════════
//
// HOW TO ADD TO adminRoute.js:
//
//   import {
//     listResellers, getResellerById, updateResellerStatus,
//     getResellerTransactions, getResellerAuditLogs, adjustResellerWallet
//   } from "../controllers/adminResellerController.js";
//
//   adminRoute.get("/admin/resellers",               verifyToken, isAdmin, listResellers);
//   adminRoute.get("/admin/resellers/:id",           verifyToken, isAdmin, getResellerById);
//   adminRoute.put("/admin/resellers/:id/status",    verifyToken, isAdmin, updateResellerStatus);
//   adminRoute.get("/admin/resellers/:id/transactions", verifyToken, isAdmin, getResellerTransactions);
//   adminRoute.get("/admin/resellers/:id/audit-logs",   verifyToken, isAdmin, getResellerAuditLogs);
//   adminRoute.post("/admin/resellers/:id/wallet/adjust", verifyToken, isAdmin, adjustResellerWallet);
//
// ─────────────────────────────────────────────────────────────
// OR simply import this file as a standalone router and mount it:
//
//   import adminResellerRoutes from "./routes/adminResellerRoutes.js";
//   app.use("/", adminResellerRoutes);   // in server.js
// ─────────────────────────────────────────────────────────────

import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import { isAdmin } from "../middleware/roleMiddleware.js";
import {
  listResellers,
  getResellerById,
  updateResellerStatus,
  getResellerTransactions,
  getResellerAuditLogs,
  adjustResellerWallet,
} from "../controllers/adminResellerController.js";

const router = express.Router();

// All routes: JWT + admin role required
router.get("/admin/resellers",                    verifyToken, isAdmin, listResellers);
router.get("/admin/resellers/:id",                verifyToken, isAdmin, getResellerById);
router.put("/admin/resellers/:id/status",         verifyToken, isAdmin, updateResellerStatus);
router.get("/admin/resellers/:id/transactions",   verifyToken, isAdmin, getResellerTransactions);
router.get("/admin/resellers/:id/audit-logs",     verifyToken, isAdmin, getResellerAuditLogs);
router.post("/admin/resellers/:id/wallet/adjust", verifyToken, isAdmin, adjustResellerWallet);

export default router;
