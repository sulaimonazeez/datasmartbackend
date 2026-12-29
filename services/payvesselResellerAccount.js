// ═══════════════════════════════════════════════════════════
// DataSmart — Payvessel Virtual Account Service (Reseller)
// Creates a dedicated virtual bank account for each reseller.
// When the reseller transfers money to this account, Payvessel
// calls our webhook and we credit their wallet automatically.
// ═══════════════════════════════════════════════════════════
import axios         from "axios";
import ResellerAccount from "../models/ResellerAccount.js";

const API_KEY    = () => process.env.PAYVSSEL_APIKEY    || process.env.PAYVESSEL_API_KEY;
const SECRET_KEY = () => process.env.PAYVSSEL_SECRETKEY || process.env.PAYVESSEL_SECRET_KEY;
const BIZ_ID     = () => process.env.BUSSINESS_ID       || process.env.PAYVESSEL_BUSINESS_ID;

export async function createResellerVirtualAccount(resellerId, email, name, phoneNumber) {
  try {
    const headers = {
      "api-key":    API_KEY(),
      "api-secret": `Bearer ${SECRET_KEY()}`,
      "Content-Type": "application/json",
    };

    const body = {
      email,
      name,
      phoneNumber,
      bankcode:     ["999991"],  // Providus Bank
      account_type: "STATIC",
      businessid:   BIZ_ID(),
    };

    const { data } = await axios.post(
      "https://api.payvessel.com/pms/api/external/request/customerReservedAccount/",
      body,
      { headers, timeout: 15_000 }
    );

    console.log(`[VA] Created virtual account for reseller ${resellerId}:`, data?.requestBody?.accountNumber);

    // Extract account details from Payvessel response
    const acct = data?.requestBody;
    if (!acct) {
      console.warn("[VA] No accountNumber in response:", JSON.stringify(data));
      return null;
    }

    // Persist to the reseller record
    await ResellerAccount.updateOne(
      { _id: resellerId },
      {
        virtualAccount: {
          accountNumber: acct.accountNumber  || acct.account_number || "",
          accountName:   acct.accountName    || acct.account_name   || name,
          bankName:      acct.bankName       || acct.bank_name      || "Providus Bank",
          bankCode:      acct.bankCode       || "999991",
          reference:     acct.orderRef       || acct.reference      || "",
          createdAt:     new Date(),
        },
      }
    );

    return acct;
  } catch (err) {
    console.error("[VA CREATE ERROR]", err.response?.data || err.message);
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
