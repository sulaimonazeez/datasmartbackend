// Customer virtual account. Two paths:
//  - with a NIN: PalmPay account (KYC done up front)
//  - without:    9Payment Service Bank instant account (30,000 NGN daily receive limit)
import { createStaticVirtualAccount } from "./payvesselVirtualAccount.js";

export const createAccount = async (email, name, phoneNumber, nin) =>
  createStaticVirtualAccount({
    email, name, phoneNumber,
    nin: nin || undefined,
    bankCode: nin ? "999991" : undefined,
  });
