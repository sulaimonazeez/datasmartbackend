// PayStar: PayVessel virtual account for resellers.
// Transfers into it are reported by PayVessel's webhook and credit the reseller wallet.
import ResellerAccount from "../models/ResellerAccount.js";
import { createStaticVirtualAccount, DEFAULT_BANK_CODE } from "./payvesselVirtualAccount.js";

export async function createResellerVirtualAccount(resellerId, email, name, phoneNumber) {
  try {
    const result = await createStaticVirtualAccount({ email, name, phoneNumber });
    if (result.failed) {
      console.error("[VA CREATE ERROR]", result.httpStatus || "", JSON.stringify(result.detail)?.slice(0, 500));
      return null;
    }
    const acct = result.data.banks[0];
    await ResellerAccount.updateOne(
      { _id: resellerId },
      {
        $set: {
          virtualAccount: {
            accountNumber: String(acct.accountNumber),
            accountName:   acct.accountName || name,
            bankName:      acct.bankName || "",
            bankCode:      acct.bankCode || DEFAULT_BANK_CODE,
            reference:     acct.trackingReference || "",
            createdAt:     new Date(),
          },
        },
      }
    );
    console.log(`[VA] Created virtual account for reseller ${resellerId}`);
    return acct;
  } catch (err) {
    console.error("[VA CREATE ERROR]", err.message);
    return null;
  }
}

// Called by admin to retry VA creation if it failed on registration
export async function retryVirtualAccount(resellerId) {
  const reseller = await ResellerAccount.findById(resellerId);
  if (!reseller) throw new Error("Reseller not found");
  if (reseller.virtualAccount?.accountNumber) throw new Error("Virtual account already exists");
  return createResellerVirtualAccount(resellerId, reseller.email, reseller.ownerName, reseller.phone);
}
