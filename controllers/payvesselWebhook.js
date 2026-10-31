import { publishBalance } from "../services/realtime/index.js";
import WalletFunding from "../models/WalletFunding.js";
import Balance from "../models/Balance.js";
import User from "../models/UserDb.js";
import { sendWalletFunded } from "../services/email/EmailService.js";
import { forwardDepositToInlomax } from "../services/payvesselTransferService.js";
import { inspectPayvesselWebhook } from "../utils/payvesselWebhook.js";
import TenantSignup from "../models/TenantSignup.js";

export const payvesselWebhook = async (req, res) => {
  try {
    // STEP 1: Verify the delivery is genuinely from Payvessel.
    //
    // The signature is computed over the RAW bytes captured in server.js
    // (see utils/payvesselWebhook.js). Until PAYVESSEL_WEBHOOK_ENFORCE=true
    // is set, a failed check is logged and alerted on but still processed,
    // so switching this on cannot drop a live customer deposit. The IP
    // allowlist is a secondary signal only — X-Forwarded-For is
    // client-supplied, so it is never the thing standing between an
    // attacker and a wallet credit.
    const check = inspectPayvesselWebhook(req, { label: "WEBHOOK" });

    if (!check.accepted) {
      console.warn(
        `[WEBHOOK] Rejected unverified deposit webhook (${check.reason}) from IP ${check.clientIp}`
      );
      return res.status(400).json({ message: "Invalid signature" });
    }

    if (!check.verified) {
      console.error(
        `[WEBHOOK] ⚠️ UNVERIFIED deposit webhook processed in shadow mode (${check.reason}) from IP ${check.clientIp} — ` +
          "set PAYVESSEL_WEBHOOK_ENFORCE=true once genuine deliveries log verified=true."
      );
    }

    // STEP 2: Parse the raw payload (only after the signature check, so a
    // forged body is never even deserialized in enforcing mode)
    const payload = JSON.parse(check.rawBody.toString());

    if (!check.verified && !check.ipAllowed) {
      console.warn("[WEBHOOK] Unverified webhook also came from a non-Payvessel IP:", check.clientIp);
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

    // Setup-fee checkout payments are confirmed by the tenant-signup flow, never credited as wallet deposits
    if (await TenantSignup.exists({ $or: [{ reference }, { providerRef: reference }] })) {
      return res.status(200).json({ message: "Setup fee payment, handled elsewhere" });
    }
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
      fee         += 20;
      settleAmount -= 20;
    } else {
      fee         += 10;
      settleAmount -= 10;
    }

    // STEP 9: Write the funding ledger row FIRST. Its unique index on
    // transaction_reference is the real idempotency gate: if a Payvessel
    // retry arrives (they retry for 24h) while the first delivery is
    // still in flight, or after a crash between these two writes, the
    // duplicate insert throws E11000 and no second credit happens.
    // Crediting first, as this did previously, left a window where a
    // retry saw no ledger row and double-credited the wallet.
    // Mirrors the ordering already used by resellerWebhookController.js.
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

    // STEP 10: Credit wallet
    const updatedBalance = await Balance.findOneAndUpdate(
      { user: user._id },
      { $inc: { balance: settleAmount } },
      { upsert: true, new: true }
    );

    // Realtime UI signal only — fire-and-forget, never blocks or fails
    // this webhook. Balance is already committed above; this just tells
    // any open dashboard tab to refresh sooner than the next poll.
    publishBalance(user._id, updatedBalance.balance);

    console.log(
      `[WEBHOOK] Wallet funded: ${email} +₦${settleAmount} (ref: ${reference}) | new balance: ₦${updatedBalance.balance}`
    );

    // STEP 11: Send wallet funded email (non-blocking — never delay the webhook response)
    sendWalletFunded({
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
