import crypto from "crypto";
import WalletFunding from "../models/WalletFunding.js";
import Balance from "../models/Balance.js";
import User from "../models/UserDb.js";
import { sendWalletFundedEmail } from "../services/emailService.js";
import { forwardDepositToInlomax } from "../services/payvesselTransferService.js";

const ALLOWED_IPS = ["3.255.23.38", "162.246.254.36"];
const SECRET      = process.env.PAVSSEL_SECRETKEY || process.env.PAYVSSEL_SECRETKEY || "";

export const payvesselWebhook = async (req, res) => {
  try {
    // STEP 1: Parse raw payload
    const payloadRaw = Buffer.isBuffer(req.body)
      ? req.body
      : Buffer.from(JSON.stringify(req.body));
    const payload = JSON.parse(payloadRaw.toString());

    // STEP 2: Signature + IP
    const payvessel_signature = req.header("HTTP_PAYVESSEL_HTTP_SIGNATURE");
    const clientIp = (
      req.headers["x-forwarded-for"] ||
      req.connection.remoteAddress ||
      req.ip
    ).split(",")[0].trim().replace(/^::ffff:/, "");

    // STEP 3: Validate HMAC
    const generatedHash = crypto
      .createHmac("sha512", SECRET)
      .update(payloadRaw)
      .digest("hex");

    if (payvessel_signature && payvessel_signature !== generatedHash) {
      console.warn("[WEBHOOK] Invalid HMAC signature from IP:", clientIp);
      return res.status(400).json({ message: "Invalid signature" });
    }

    // STEP 4: Validate IP
    if (!ALLOWED_IPS.includes(clientIp)) {
      console.warn("[WEBHOOK] Unauthorized IP:", clientIp);
      return res.status(400).json({ message: "Unauthorized IP" });
    }

    // STEP 5: Validate payload structure
    if (
      !payload?.order?.amount ||
      !payload?.order?.settlement_amount ||
      !payload?.transaction?.reference ||
      !payload?.customer?.email
    ) {
      return res.status(400).json({ message: "Invalid payload" });
    }

    const amount      = Number(payload.order.amount);
    let settleAmount  = Number(payload.order.settlement_amount);
    let fee           = Number(payload.order.fee || 0);
    const reference   = payload.transaction.reference;
    const description = payload.order.description || "";
    const email       = payload.customer.email;

    // STEP 6: Find user
    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ message: "User not found" });

    // STEP 7: Idempotency — prevent duplicate crediting
    const existing = await WalletFunding.findOne({ transaction_reference: reference });
    if (existing) return res.status(200).json({ message: "Transaction already processed" });

    // STEP 8: Apply fee rules
    if (amount > 3000) {
      fee         += 50;
      settleAmount -= 50;
    } else {
      fee         += 25;
      settleAmount -= 25;
    }

    // STEP 9: Credit wallet
    const updatedBalance = await Balance.findOneAndUpdate(
      { user: user._id },
      { $inc: { balance: settleAmount } },
      { upsert: true, new: true }
    );

    // STEP 10: Save funding record
    await WalletFunding.create({
      user: user._id,
      fund_amount: amount,
      settle_amount: settleAmount,
      fees: fee,
      transaction_reference: reference,
      description,
      status: true,
      header: "Account Fund",
    });

    console.log(
      `[WEBHOOK] Wallet funded: ${email} +₦${settleAmount} (ref: ${reference}) | new balance: ₦${updatedBalance.balance}`
    );

    // STEP 11: Send wallet funded email (non-blocking — never delay the webhook response)
    sendWalletFundedEmail({
      to:          email,
      firstName:   user.firstName,
      amount,
      settleAmount,
      fees:        fee,
      reference,
      newBalance:  updatedBalance.balance,
    }).catch(err => console.error("[EMAIL] Wallet funded email failed:", err.message));

    // STEP 12: Forward the settled amount to the Inlomax funding account
    // (non-blocking — never delay the webhook response). Idempotency is
    // keyed off `reference` (this deposit's transaction_reference) inside
    // forwardDepositToInlomax, so a duplicate/retried webhook for the same
    // deposit can never trigger a second outbound transfer. Failures are
    // logged and alert an admin email — they do NOT retry automatically
    // and do NOT affect the user-facing wallet credit above, which has
    // already succeeded by this point.
    forwardDepositToInlomax({
      sourceReference: reference,
      userEmail: email,
      amount: settleAmount,
    }).catch(err => console.error("[INLOMAX TOPUP] Unhandled error:", err.message));

    return res.status(200).json({ message: "success", balance: updatedBalance.balance });

  } catch (error) {
    console.error("[WEBHOOK] Error:", error);
    if (error.code === 11000) {
      return res.status(200).json({ message: "Transaction already processed" });
    }
    return res.status(500).json({ message: "Internal Server Error" });
  }
};
